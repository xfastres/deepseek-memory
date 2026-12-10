import test from 'node:test';
import assert from 'node:assert/strict';
import { repository, turn, episode, candidate, control, at } from '../fixtures/synthetic.js';

const meta = { provider: 'synthetic-native-result', model: 'offline-contract-test',
  prompt_version: 'continuity@1', calibration_version: null };
const owner = (core, input, n) => core.appendOwnerEvent(input,
  { ...episode(input, input.messages[0].text), source_kind: 'user_stated' }, 'dsh-turn-' + n + '-1-continuity');
const note = (input, id, kind, topic, summary, extra = {}) => candidate(input, 'continuity_note',
  { episode_id: id, kind, topic, summary, attribution: 'user', status: 'active', ...extra }, { source_kind: 'inferred' });
const local = { workspaceId: 'A', routeView: 'local', now: at(240) };
const remote = { ...local, routeView: 'remote' };

test('native semantic notes survive cross-session and long time gaps without keywords; privacy and withdrawal remain authoritative', async t => {
  const { core } = await repository(t);
  const first = turn('We agreed on the blue layout.', { time: at(1), session: 'native-first' });
  const a = await owner(core, first, 1);
  const one = await core.ingestHostModelEvaluation(first, a, [
    note(first, a, 'decision', 'Layout', 'Use blue layout')
  ], meta);
  const second = turn('Should we test the map next?', { time: at(2), session: 'native-second', assistant: 'I suggest testing it next.' });
  const b = await owner(core, second, 2);
  const two = await core.ingestHostModelEvaluation(second, b, [
    note(second, b, 'open_question', 'Map', 'Whether to test the map next', { attribution: 'both' })
  ], meta);
  const context = await core.compile('New unrelated greeting', local);
  assert.match(context.xml, /Use blue layout/u);
  assert.match(context.xml, /Whether to test the map next/u);
  assert.ok(context.compiled_event_ids.includes(one.event_ids[0]));
  assert.ok(context.compiled_event_ids.includes(two.event_ids[0]));
  assert.doesNotMatch((await core.compile('', remote)).xml, /Model interpretation|Whether to test the map next/u);
  assert.doesNotMatch((await core.compile('', { ...local, workspaceId: 'B' })).xml, /Use blue layout|Whether to test/u);
  const third = turn('We finished the map test.', { time: at(3), session: 'native-third' });
  const d = await owner(core, third, 3);
  const resolved = await core.ingestHostModelEvaluation(third, d, [
    note(third, d, 'open_question', 'Map', 'Map test finished', { status: 'resolved', supersedes: two.event_ids[0] })
  ], meta);
  const updated = await core.compile('', local);
  assert.match(updated.xml, /Map test finished/u);
  assert.doesNotMatch(updated.xml, /Whether to test the map next/u);
  assert.ok(updated.compiled_event_ids.includes(resolved.event_ids[0]));
  await control(core, 'withdraw-map', b, 'retract', null, { time: at(4) });
  const after = await core.compile('', local);
  assert.doesNotMatch(after.xml, /Whether to test the map next|Map test finished/u);
  assert.match(after.xml, /Use blue layout/u);
});

test('continuity intake refuses model claims without matching speaker evidence, invented predecessors and direct owner promotion', async t => {
  const { core } = await repository(t);
  const input = turn('I shared a synthetic design.', { time: at(1), session: 'native-validation' });
  const id = await owner(core, input, 1);
  await assert.rejects(core.ingestHostModelEvaluation(input, id, [
    note(input, id, 'user_state', 'Mood', 'User is upset', { attribution: 'assistant' })
  ], meta), /unsupported continuity attribution/u);
  await assert.rejects(core.ingestHostModelEvaluation(input, id, [
    note(input, id, 'open_question', 'Map', 'Finished', { status: 'resolved' })
  ], meta), /unsupported continuity attribution/u);
  await assert.rejects(core.appendOwnerEvent(input, note(input, id, 'topic', 'Map', 'Shared topic'), 'direct-note'),
    /continuity note requires trusted host model intake/u);
});

test('continuity revisions cannot branch from a superseded note or resolve an already resolved question', async t => {
  const { core } = await repository(t);
  const first = turn('Should we test the map?', { time: at(1), session: 'revision-first' });
  const a = await owner(core, first, 1);
  const one = await core.ingestHostModelEvaluation(first, a, [
    note(first, a, 'open_question', 'Map', 'Whether to test the map')
  ], meta);
  const second = turn('The map test is finished.', { time: at(2), session: 'revision-second' });
  const b = await owner(core, second, 2);
  const two = await core.ingestHostModelEvaluation(second, b, [
    note(second, b, 'open_question', 'Map', 'Map test finished', {status:'resolved', supersedes:one.event_ids[0]})
  ], meta);
  const third = turn('We reviewed the results.', { time: at(3), session: 'revision-third' });
  const c = await owner(core, third, 3);
  await assert.rejects(core.ingestHostModelEvaluation(third, c, [
    note(third, c, 'open_question', 'Map', 'Map question is open', {supersedes:one.event_ids[0]})
  ], meta), /continuity predecessor already superseded/u);
  // A rejected batch must never gain a journal entry.
  assert.doesNotMatch((await core.compile('', local)).xml, /Map question is open/u);
  const repaired = await core.ingestHostModelEvaluation(third, c, [
    note(third, c, 'topic', 'Map results', 'Reviewed the results')
  ], meta);
  assert.equal(repaired.status, 'done');
  const fourth = turn('We discussed the same result.', { time: at(4), session: 'revision-fourth' });
  const d = await owner(core, fourth, 4);
  await assert.rejects(core.ingestHostModelEvaluation(fourth, d, [
    note(fourth, d, 'open_question', 'Map', 'Map question resolved again', {status:'resolved', supersedes:two.event_ids[0]})
  ], meta), /continuity question already resolved/u);
});

test('new cloud reflections need explicit permission and never promote old local sources', async t => {
  const { core } = await repository(t);
  const first = turn('We chose the cedar design.', {time:at(1),session:'cloud-first'});
  const id = await owner(core,first,1);
  const newNote = note(first,id,'decision','Design','Cedar chosen for prototype');
  await assert.rejects(core.ingestHostModelEvaluation(first,id,[newNote],meta,{
    reflection:{visibility:'cloud',eventIds:[],memoryIds:[]},
  }),/authorization unavailable/u);
  const result = await core.ingestHostModelEvaluation(first,id,[newNote],meta,{
    reflection:{visibility:'cloud',eventIds:[],memoryIds:[]},authorize:()=>true,
  });
  assert.equal(result.status,'done');
  const enabled={...remote,roleReflection:true};
  assert.match((await core.compile('',enabled)).xml,/Cedar chosen for prototype/u);
  assert.doesNotMatch((await core.compile('',remote)).xml,/Cedar chosen for prototype/u);
  const second=turn('We also discussed a violet design.',{time:at(2),session:'local-source'});
  const secondId=await owner(core,second,2);
  const localResult=await core.ingestHostModelEvaluation(second,secondId,[note(second,secondId,'topic','Design','Violet local idea')],meta);
  assert.doesNotMatch((await core.compile('',enabled)).xml,/Violet local idea/u);
  const third=turn('We reviewed the next option.',{time:at(3),session:'cloud-third'});
  const thirdId=await owner(core,third,3);
  await assert.rejects(core.ingestHostModelEvaluation(third,thirdId,[note(third,thirdId,'topic','Review','Next option')],meta,{
    reflection:{visibility:'cloud',eventIds:localResult.event_ids,memoryIds:[]},authorize:()=>true,
  }),/reflection source unavailable/u);
  await assert.rejects(core.ingestHostModelEvaluation(third,thirdId,[note(third,thirdId,'topic','Review','Next option')],meta,{
    reflection:{visibility:'cloud',eventIds:[],memoryIds:[]},authorize:()=>false,
  }),/authorization unavailable/u);
  await control(core,'withdraw-cloud-source',id,'retract',null,{time:at(4)});
  assert.doesNotMatch((await core.compile('',enabled)).xml,/Cedar chosen for prototype/u);
});
