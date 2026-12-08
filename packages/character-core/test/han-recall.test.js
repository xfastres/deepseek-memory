import test from 'node:test';
import assert from 'node:assert/strict';
import { CharacterCore } from '../src/index.js';
import { add, at, control, repository, view } from '../fixtures/synthetic.js';

test('a single Han character recalls the visible Chinese experience through a cold reopen', async t => {
  const { core, path } = await repository(t);
  const visible = await add(core, '我们记录了一只灰猫在窗边休息', { key: 'window-cat', time: at(1) });
  const local = await add(core, '一只黑猫从木箱跳了出来',
    { key: 'box-cat', time: at(2), sensitivity: 'local_only' });
  const otherWorkspace = await add(core, '另一间屋子里记录了橘猫',
    { key: 'orange-cat', time: at(3), workspaceId: 'B' });
  await add(core, '只用于测试分类的虚构花猫',
    { key: 'hidden-cat', time: at(4), sensitivity: 'private' });
  await core.close();

  const reopened = await CharacterCore.open(path);
  try {
    assert.deepEqual((await reopened.recall('猫', view)).map(row => row.id), [visible]);
    assert.deepEqual(new Set((await reopened.recall('猫', { ...view, routeView: 'local' })).map(row => row.id)),
      new Set([visible, local]));
    assert.deepEqual((await reopened.recall('猫', { ...view, workspaceId: 'B' })).map(row => row.id), [otherWorkspace]);
    const before = await reopened.compile('猫', view);
    assert.match(before.segments.note, /灰猫/u);
    assert.doesNotMatch(before.xml, /黑猫|橘猫|花猫/u);

    await control(reopened, 'withdraw-window', visible, 'retract', null, { time: at(5) });
    assert.deepEqual(await reopened.recall('猫', view), []);
    assert.doesNotMatch((await reopened.compile('猫', view)).xml, /灰猫/u);
    assert.deepEqual((await reopened.recall('猫', { ...view, routeView: 'local' })).map(row => row.id), [local]);
  } finally {
    await reopened.close();
  }
});

test('multi-character Chinese recall keeps the bigram match rather than accepting any shared character', async t => {
  const { core } = await repository(t);
  const exact = await add(core, '山雨过后溪水上涨', { key: 'rain-mountain', time: at(1) });
  const other = await add(core, '雨露打湿了庭院石板', { key: 'rain-yard', time: at(2) });
  assert.deepEqual((await core.recall('山雨', view)).map(row => row.id), [exact]);
  assert.deepEqual((await core.recall('雨露', view)).map(row => row.id), [other]);
  assert.deepEqual(await core.recall('湖', view), []);
});
