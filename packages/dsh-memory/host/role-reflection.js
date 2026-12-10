// Narrow model-tool intake: the model cannot select sensitivity, workspace,
// append authoritative facts, or perform owner controls. All evidence is
// resolved from the completed L0 turn, never from supplied event numbers.
import { makeEvidence } from '../../character-core/src/index.js';
import { assertNoSensitiveText, validateCandidate } from '../../character-core/src/extractor-validator.js';

const kinds=['topic','decision','open_question','referent','user_state','shared_experience'];
const text=maxLength=>({type:'string',minLength:1,maxLength});
const schema=(properties,required)=>({type:'object',additionalProperties:false,properties,required});
const note=schema({kind:{type:'string',enum:kinds},topic:text(64),summary:text(160),user_quote:text(160),
  assistant_quote:text(160),status:{type:'string',enum:['active','resolved']},supersedes:text(128)},['kind','topic','summary','user_quote']);
const feeling=schema({label:{type:'string',enum:['开心','雀跃','安心','释然','温暖','自豪','感动','平静','好奇','怀念','担心','难过','委屈','失落','不服气','愧疚']},
  valence_tier:{type:'integer',minimum:-2,maximum:2},arousal_tier:{type:'integer',minimum:0,maximum:2},cause_text:text(120),user_quote:text(160),
  assistant_quote:text(160)},['label','valence_tier','arousal_tier','cause_text','user_quote']);
const interest=schema({topic:text(64),intensity_tier:{type:'integer',minimum:1,maximum:3},user_quote:text(160)},['topic','intensity_tier','user_quote']);
export function makeRoleReflectionTool(stage) {
  return {name:'role_reflect',description:'Optional character reflection. Propose short interpretations of the CURRENT exchange with exact human quotations. No authority over facts, settings or user memory. Only use when the live role context requests it; once per meaningful turn. Do not include secrets, other tool output, or previous conversation content.',
    parameters:schema({notes:{type:'array',maxItems:4,items:note},feeling,interest},['notes']),
    output:{schema:schema({ok:{type:'boolean'},code:{type:'string'}},['ok']),render:(_args,value)=>[{type:'text',text:JSON.stringify(value)}]},
    async execute(args,exec) {
      try {
        if (!args || Object.getPrototypeOf(args)!==Object.prototype || !Array.isArray(args.notes) || args.notes.length>4 ||
            Object.keys(args).some(key=>!['notes','feeling','interest'].includes(key)) ||
            Buffer.byteLength(JSON.stringify(args))>6000) return {ok:false,code:'INVALID_REFLECTION'};
        assertNoSensitiveText(args);
        return stage(args,exec);
      } catch { return {ok:false,code:'INVALID_REFLECTION'}; }
    },
  };
}

function evidenceFor(turn,speaker,quote) {
  if(typeof quote!=='string'||!quote.trim()||Array.from(quote).length>160) throw new Error('invalid reflection quote');
  for(const msg of turn.messages.filter(message=>message.speaker===speaker)) {
    for(const span of msg.allowed_spans) {
      const start=msg.text.indexOf(quote,span.start_offset);
      if(start>=span.start_offset&&start+quote.length<=span.end_offset) return makeEvidence(msg,{start_offset:start,end_offset:start+quote.length});
    }
  }
  throw new Error('reflection quotation not in current completed turn');
}

export function reflectionCandidates(args,turn,episodeId,visibleEventIds=[]) {
  const result=[];
  const evidenceForItem=item=>[evidenceFor(turn,'user',item.user_quote),...(item.assistant_quote?[evidenceFor(turn,'assistant',item.assistant_quote)]:[])];
  const add=(type,payload,item,source_kind)=>{
    const value={type,payload,source_kind,evidence:evidenceForItem(item),depends_on:[],derived_from:[],resolves:[],facts:[]};
    result.push(validateCandidate(value,turn,{hostContinuity:true}));
  };
  for(const item of args.notes) {
    if(item.supersedes&&!visibleEventIds.includes(item.supersedes)) throw new Error('unknown reflection predecessor');
    add('continuity_note',{episode_id:episodeId,kind:item.kind,topic:item.topic,summary:item.summary,
      attribution:item.assistant_quote&&!['decision','user_state'].includes(item.kind)?'both':'user',status:item.status??'active',
      ...(item.supersedes?{supersedes:item.supersedes}:{})},item,'inferred');
  }
  if(args.feeling) {
    const item=args.feeling;
    add('appraisal',{episode_id:episodeId,emotions:[{label:item.label,valence_tier:item.valence_tier,arousal_tier:item.arousal_tier,
      cause_kind:'event',cause_text:item.cause_text,...(item.label==='愧疚'?{agency:'self'}:{})}]},item,'subjective');
  }
  if(args.interest) {
    const item=args.interest;
    add('interest_event',{topic:item.topic,action:'spark',intensity_tier:item.intensity_tier,origin:'shared'},item,'subjective');
  }
  return result;
}

export function verifiedReflectionModel(events,built,route) {
  if(!Array.isArray(events)||!route||!built?.admitted)return false;
  const replies=events.filter(event=>event.type==='assistant/message'&&event.seq>built.primaryUser.eventSeq&&event.seq<=built.turn.turn_seq);
  return replies.length>0&&replies.every(event=>{
    const source=event.data?.message?.source??event.data?.source;
    return source?.kind==='model'&&typeof source.provider==='string'&&source.provider.toLowerCase()===route.provider&&source.model===route.model;
  });
}
