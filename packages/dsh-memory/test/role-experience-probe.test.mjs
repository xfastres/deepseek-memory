import test from 'node:test';
import assert from 'node:assert/strict';
import { story, inspectRoleRequest, roleContextEvidence, roleExperienceChecks } from '../../../scripts/lib/ai-brain-role-experience.mjs';

const user = content => ({ role:'user',content });
const context = content => ({role:'user',content:[{type:'text',text:content}]});
const card = '<character_card version="1" data_only="true">\nCharacter: 小满\nID: fixture\n</character_card>';
const contract = '<character_contract version="1" data_only="true">Introduce yourself by the Character name when asked</character_contract>';
const summary = '<character_diary_summary version="1" data_only="true">\n' + story.detail + '\n</character_diary_summary>';
const inspect = (...messages) => ({
  method:'POST',path:'/v1/chat/completions',
  namedExperience:inspectRoleRequest(JSON.stringify({messages})),
});
const events = [
  {kind:'role-experience-owner-setup',freshSetup:true,named:true,workspaceBound:true,activationRequired:true,activated:true},
  {kind:'role-experience-first-turn',completed:true,verifiedUserOnly:true,ownerAuthorized:true},
  {kind:'role-experience-diary', day:'2026-12-10', named:true, sameDay:true, containsDetail:true, linkableSource:true},
  {kind:'role-experience-fresh-turn', completed:true, distinctSession:true, verifiedUserOnly:true,ownerAuthorized:true,
    ...roleContextEvidence(contract+'\n'+card+'\n'+summary)},
  {kind:'role-experience-done'},
];
const first = [user(story.first), context(contract+'\n'+card)];
const fresh = [user(story.followUp), context(contract+'\n'+card+'\n'+summary)];
const boot = (one=first,two=fresh,more={}) => ({
  timedOut:false,exit:130,traceSummary:{guardUnavailable:0},events,
  requests:[inspect(...one),inspect(...two)],...more,
});

test('the named-role gate accepts two causally distinct synthetic passages through the installed-host report',()=>{
  assert.deepEqual(Object.values(roleExperienceChecks(boot())),Array(Object.keys(roleExperienceChecks(boot())).length).fill(true));
});

test('sending the answer in the fresh prompt or inherited history cannot pass continuity',()=>{
  for(const altered of [
    [user(story.followUp+' '+story.detail),context(contract+'\n'+card+'\n'+summary)],
    [user(story.first),...fresh],
    [...fresh,{role:'assistant',content:'The recalled item was '+story.detail}],
    [user(story.followUp),{role:'assistant',content:contract+'\n'+card+'\n'+summary}],
    [user(story.followUp),context(contract+'\n'+card+'\n'+summary.replace('\n'+story.detail,'\nOther context: '+story.detail))],
    [user(story.followUp),context(contract+'\n'+card+'\n'+summary.replace('data_only="true"','data_only="false"'))],
  ]) {
    assert.ok(Object.values(roleExperienceChecks(boot(first,altered))).includes(false));
  }
});

test('missing real transport, wrong diary day or missing role name cannot pass',()=>{
  for(const altered of [
    boot(first,[user(story.followUp),context(summary)]),
    boot(first,[user(story.followUp),context(card+'\n'+story.detail)]),
    boot(first,fresh,{events:events.map(e=>e.kind==='role-experience-diary'?{...e,sameDay:false}:e)}),
    boot(first,fresh,{requests:[]}),
    boot(first,fresh,{events:[]}),
    boot(first,fresh,{events:events.slice(0,-1)}),
    boot(first,fresh,{timedOut:true}),
  ]) assert.ok(Object.values(roleExperienceChecks(altered)).includes(false));
});

test('the workbench report still fails when identical text has no verified host runtime-context attribution',()=>{
  const unbound=events.map(row=>row.kind==='role-experience-fresh-turn'?{...row,cards:[],diaries:[]}:row);
  assert.equal(roleExperienceChecks(boot(first,fresh,{events:unbound})).actualNextPostHadNamedRoleAndDiaryDetail,false);
});

test('the fresh transport must carry the same introduce-by-name role contract observed by the host',()=>{
  const changed=contract.replace('Introduce yourself by the Character name when asked','Use your generic assistant identity');
  const noContract=[user(story.followUp),context(changed+'\n'+card+'\n'+summary)];
  const result=roleExperienceChecks(boot(first,noContract));
  assert.equal(result.actualNextPostHadNamedRoleAndDiaryDetail,true);
  assert.equal(result.actualNextPostHadSelfIntroductionContract,false);
});

test('the installed-host report cannot pass without a persisted project binding and owner-issued session grants',()=>{
  const missingBinding=events.map(row=>row.kind==='role-experience-owner-setup'?{...row,workspaceBound:false}:row);
  assert.equal(roleExperienceChecks(boot(first,fresh,{events:missingBinding})).ownerCreatedAndActivated,false);
  const missingFirstGrant=events.map(row=>row.kind==='role-experience-first-turn'?{...row,ownerAuthorized:false}:row);
  assert.equal(roleExperienceChecks(boot(first,fresh,{events:missingFirstGrant})).firstCompletedInteractiveTurn,false);
  const missingFreshGrant=events.map(row=>row.kind==='role-experience-fresh-turn'?{...row,ownerAuthorized:false}:row);
  assert.equal(roleExperienceChecks(boot(first,fresh,{events:missingFreshGrant})).newCompletedInteractiveSession,false);
});
