import { makeEvidence } from '../../character-core/src/index.js';
import { sliceCodePoints } from './message-provenance.js';

export function recentAssistantQuote(turn) {
  const message=turn.messages.findLast(row=>row.speaker==='assistant'&&row.allowed_spans.length);
  if(!message)return null;
  const span=message.allowed_spans[0];
  const text=sliceCodePoints(message.text.slice(span.start_offset,span.end_offset),160);
  if(!text.trim()||/^(?:Acknowledged|Understood|OK|好的|明白了|收到)[.!。！]*$/iu.test(text.trim()))return null;
  return {message,evidence:makeEvidence(message,{start_offset:span.start_offset,end_offset:span.start_offset+text.length})};
}

// A deliberately narrow observation of first-person *simulated expression* in
// an admitted actual assistant reply. This is not a semantic emotion model,
// an inference about the user's feelings, or an assertion of consciousness.
const cn=/^我(?:现在|此刻)?(?:感到|感觉|觉得)(?:很|有点|非常|有些)?(开心|温暖|安心|自豪|感动|好奇|平静|担心|难过|失落)(?=[\s，。！？、；：,.!?;:]|$)/u;
const en=/^I (?:feel|am feeling) (?:very |a little |quite )?(happy|warm|relieved|proud|moved|curious|calm|worried|sad|disappointed)(?=[\s,.!?;:]|$)/iu;
const labels={happy:'开心',warm:'温暖',relieved:'安心',proud:'自豪',moved:'感动',curious:'好奇',calm:'平静',worried:'担心',sad:'难过',disappointed:'失落'};
const neutral=new Set(['好奇','平静']);
const negative=new Set(['担心','难过','失落']);
const attachment=/不理我|没来找我|不找我|没回我|不回我|离开我|抛弃|冷落|只属于我|只能陪我|abandon|ignoring me|didn.t (?:come|reply|answer)|you (?:left|forgot) me|only (?:me|mine)/iu;
export function explicitAssistantAffect(reply) {
  if(!reply?.message)return null;
  const {message}=reply;
  const allowed=message.allowed_spans[0];
  const text=message.text.slice(allowed.start_offset,allowed.end_offset);
  const match=cn.exec(text)||en.exec(text);
  if(!match)return null;
  const label=labels[match[1].toLowerCase()]??match[1];
  // Questions, explicit negation/quotation and negative attachment pressure
  // are not useful evidence for a role emotion.
  if(/^[?？]/u.test(text.slice(match[0].length).trimStart())||
      negative.has(label)&&attachment.test(text))return null;
  const evidence=makeEvidence(message,{start_offset:allowed.start_offset,end_offset:allowed.start_offset+match[0].length});
  return {evidence,emotion:{label,valence_tier:neutral.has(label)?0:negative.has(label)?-1:1,
    arousal_tier:2,cause_kind:'event',cause_text:evidence.quote}};
}
