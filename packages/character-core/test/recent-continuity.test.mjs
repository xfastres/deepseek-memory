import test from 'node:test';
import assert from 'node:assert/strict';
import { recentContinuity } from '../src/recent-continuity.mjs';
import { add, at, control, repository, view } from '../fixtures/synthetic.js';
const now = '2026-12-10T12:00:00Z';
const row = (event_id, occurred_at, source_kind = 'user_stated') => ({event_id, occurred_at, source_kind});
const rows = [row('older','2026-12-08T11:59:59Z'),row('a','2026-12-10T09:00:00Z'),row('b','2026-12-10T10:00:00Z'),row('c','2026-12-10T11:00:00Z'),row('future','2026-12-10T12:01:00Z'),row('guess','2026-12-10T11:30:00Z','inferred')];
for (const query of ['刚才那个方案我觉得不行。','还记得上次吗？你叫什么名字？','我回来了。','I am back','Remember last time?']) {
  test(query,()=>assert.deepEqual(recentContinuity(rows,query,now).map(x=>x.event_id),['c','b']));
}
test('new topic and ordinary queries do not activate recency',()=>{for(const q of ['我们聊聊我的游戏项目吧','PHP','今天刚才发生了什么？',''])assert.deepEqual(recentContinuity(rows,q,now),[])});
test('expired, future and inferred rows excluded',()=>assert.deepEqual(recentContinuity([rows[0],rows[4],rows[5]],'上次呢',now),[]));
test('stable ordering on equal timestamps',()=>assert.deepEqual(recentContinuity([row('z',now),row('a',now)],'我回来了',now).map(x=>x.event_id),['a','z']));

test('compiler includes a recent non-lexical candidate using the same visibility and withdrawal rules', async t => {
  const { core } = await repository(t);
  const record = (name, options) => add(core, name, options, {}, {source_kind:'user_stated'});
  const visible = await record('窗边的蓝色风铃', {key:'blue-chime',time:at(195)});
  const local = await record('local-only lantern', {key:'local-lantern',time:at(196),sensitivity:'local_only'});
  await record('private sketch', {key:'private-sketch',time:at(197),sensitivity:'private'});
  await record('other workspace', {key:'other-workspace',time:at(198),workspaceId:'B'});
  await record('expired discussion', {key:'expired-discussion',time:at(100)});
  const result = await core.compile('我回来了',view);
  assert.match(result.segments.note,/窗边的蓝色风铃/u);
  assert.ok(result.compiled_event_ids.includes(visible));
  assert.doesNotMatch(result.xml,/local-only lantern|private sketch|other workspace|expired discussion/u);
  const localResult = await core.compile('我回来了',{...view,routeView:'local'});
  assert.ok(localResult.compiled_event_ids.includes(local));
  assert.doesNotMatch((await core.compile('我们聊聊我的游戏项目吧',view)).xml,/窗边的蓝色风铃/u);
  await control(core,'withdraw-chime',visible,'retract',null,{time:at(199)});
  const withdrawn=await core.compile('我回来了',view);
  assert.doesNotMatch(withdrawn.xml,/窗边的蓝色风铃/u);
  assert.ok(!withdrawn.compiled_event_ids.includes(visible));
});
