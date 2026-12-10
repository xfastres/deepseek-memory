import test from 'node:test';
import assert from 'node:assert/strict';
import {recentAssistantQuote,explicitAssistantAffect} from '../host/role-conversation.js';
import {repository,turn,episode,candidate,control,at,view} from '../../character-core/fixtures/synthetic.js';
test('explicit affect is derived only from first-person admitted role expression',()=>{
  for(const [reply,label] of [['我感到开心。','开心'],['I feel curious.','好奇'],['我感到担心。','担心']]){
    const result=explicitAssistantAffect(recentAssistantQuote(turn('We talked about a book',{assistant:reply})));
    assert.equal(result.emotion.label,label);
  }
  for(const reply of ['你感到开心。','我没有感到开心。','我感到开心？','我感到难过，因为你不找我了。','Acknowledged.']){
    assert.equal(explicitAssistantAffect(recentAssistantQuote(turn('We talked about a book',{assistant:reply}))),null);
  }
});
test('local exchange is source-bound, available on explicit continuation and removed with the original episode',async t=>{
  const {core}=await repository(t);
  const input=turn('今天我们讨论蓝色风铃',{assistant:'我感到开心。下一步是换一根蓝绳。',time:at(190)});
  const anchor=await core.appendOwnerEvent(input,{...episode(input,'今天我们讨论蓝色风铃',{tags:['风铃']}),source_kind:'user_stated'},'exchange-anchor');
  const reply=recentAssistantQuote(input);
  const affect=explicitAssistantAffect(reply);
  const {makeEvidence}=await import('../../character-core/src/index.js');
  const human=makeEvidence(input.messages[0]);
  const exchange={type:'conversation_exchange',payload:{episode_id:anchor,user_excerpt:human.quote,assistant_excerpt:reply.evidence.quote},
    source_kind:'observed',evidence:[human,reply.evidence],depends_on:[anchor],derived_from:[],resolves:[],facts:[]};
  await assert.rejects(core.appendOwnerEvent(input,exchange,'exchange-remote'),/nonlocal conversation exchange/);
  const localId=await core.appendOwnerEvent({...input,sensitivity:'local_only'},exchange,'exchange-local');
  await core.appendOwnerEvent(input,candidate(input,'appraisal',{episode_id:anchor,emotions:[affect.emotion]},
    {evidence:[human,affect.evidence],depends_on:[anchor]}),'expressed-affect');
  const local={...view,routeView:'local'};
  const fresh=await core.compile('刚才那个方案',local);
  assert.match(fresh.xml,/换一根蓝绳/u);assert.ok(fresh.compiled_event_ids.includes(localId));
  assert.doesNotMatch((await core.compile('刚才那个方案',view)).xml,/换一根蓝绳/u);
  assert.doesNotMatch((await core.compile('我们聊游戏',local)).xml,/换一根蓝绳/u);
  assert.doesNotMatch((await core.compile('刚才那个方案',{...local,workspaceId:'B'})).xml,/蓝色风铃|蓝绳/u);
  await control(core,'withdraw-exchange',anchor,'retract',null,{time:at(199)});
  assert.doesNotMatch((await core.compile('刚才那个方案',local)).xml,/蓝色风铃|蓝绳/u);
});
