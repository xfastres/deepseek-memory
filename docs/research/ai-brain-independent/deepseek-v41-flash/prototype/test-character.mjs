// 角色状态引擎的可重复自检
//
// 运行：
//   node docs/research/ai-brain-independent/deepseek-v41-flash/prototype/test-character.mjs
//
// 目标不是证明“角色有生命”，而是证伪一组具体失败模式：
// 无原因情绪、随机漂移、一次事件永久改人格、撤回后仍被召回、换模型后身份丢失。

import assert from 'node:assert/strict';
import {
  addEpisode, buildStateCard, challengeOpinion, consolidate,
  createCharacter, decay, identityAnswer, recall, retractEpisode,
  switchModel, auditEmotionCausality, TRAITS,
} from './character-engine.mjs';

const T0 = new Date('2026-12-01T09:00:00+08:00');
const at = (day, hour = 20) => new Date(T0.getTime() + day * 86_400_000 + (hour - 9) * 3_600_000);

function event(overrides = {}) {
  return {
    kind: 'shared_positive',
    title: '一段共同经历',
    summary: '我们一起经历了一件事。',
    facts: ['发生了一件事'],
    interpretation: '这件事对我有意义。',
    appraisal: {
      relevance: 0.8, congruence: 0.6, agency: 'user', certainty: 0.8,
      novelty: 0.3, control: 0.6, norm: 0.2, relationship_relevance: 0.6,
    },
    significance: 4,
    evidence: [{ session_id: 'test', event_seq: 1, quote: '发生了一件事' }],
    ...overrides,
  };
}

const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`✅ ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error: error.message });
    console.log(`❌ ${name}\n   ${error.message}`);
  }
}

function seededCharacter(events, now = T0) {
  const character = createCharacter({ name: '测试角色', now });
  events.forEach((item, index) => {
    addEpisode(character, event({
      ...item,
      evidence: [{ session_id: 'test', event_seq: index + 1, quote: item.title ?? '事件' }],
    }), at(index + 1));
  });
  return character;
}

test('出生：唯一身份、初始关系、无预设情绪', () => {
  const c = createCharacter({ name: '小满', now: T0 });
  assert.equal(c.identity.name, '小满');
  assert.match(c.identity.birth_hash, /^[0-9a-f]{64}$/);
  assert.equal(c.relationship.frame, '创造者与被创造者');
  assert.equal(c.active_emotions.length, 0);
});

test('情绪因果：每一条活跃情绪都能指向一个事件', () => {
  const c = seededCharacter([{ title: '第一次对话', kind: 'shared_positive' }]);
  assert.equal(c.active_emotions.length, 1);
  assert.equal(auditEmotionCausality(c).length, 0);
});

test('情绪衰减：一次开心不会永远停在峰值', () => {
  const c = seededCharacter([{ title: '一次开心', kind: 'shared_positive', significance: 3 }]);
  const peak = c.mood.valence;
  decay(c, at(8));
  assert.ok(c.mood.valence < peak, '8 天后效价应回落');
  assert.ok(Math.abs(c.mood.valence - c.mood.baseline.valence) < 0.02, '应接近角色基线');
  assert.equal(c.active_emotions.length, 0);
});

test('一次冲突不会永久改变人格', () => {
  const c = seededCharacter([{ title: '一次争吵', kind: 'conflict', significance: 5 }]);
  const before = Object.fromEntries(TRAITS.map((t) => [t, c.traits[t].value]));
  const growth = consolidate(c, at(10));
  assert.equal(growth.applied, false, '只有冲突，不足以巩固成人格变化');
  for (const trait of TRAITS) assert.equal(c.traits[trait].value, before[trait]);
});

test('巩固：需要形成性证据，且单次最多改两个特质', () => {
  const c = seededCharacter([
    { title: '你说了难过的事', kind: 'vulnerability', significance: 4 },
    { title: '我们和好了', kind: 'repair', significance: 5, milestone: '第一次和好' },
    { title: '一起完成项目', kind: 'milestone', significance: 5, milestone: '第一次共同完成一件事' },
  ]);
  const growth = consolidate(c, at(10));
  assert.equal(growth.applied, true);
  const changed = Object.keys(growth.record.trait_deltas);
  assert.ok(changed.length <= 2, `最多两个特质，实际 ${changed.length}`);
  for (const [trait, delta] of Object.entries(growth.record.trait_deltas)) {
    assert.ok(delta <= 0.04, `${trait} 单次增量不得超过 0.04`);
    assert.ok(growth.record.evidence[trait].length >= 2, `${trait} 需要至少两条证据`);
  }
  const total = Object.values(growth.record.trait_deltas).reduce((s, v) => s + v, 0);
  assert.ok(total <= 0.10, `单次总增量不得超过 0.10，实际 ${total}`);
});

test('撤回：不再被召回，且相关成长记录被标记为有争议', () => {
  const c = seededCharacter([
    { title: '你纠正了我', kind: 'routine', significance: 4 },
    { title: '我们一起修好了', kind: 'repair', significance: 5, milestone: '第一次和好' },
    { title: '第二次把话说开', kind: 'repair', significance: 4 },
    { title: '一起完成项目', kind: 'milestone', significance: 5, milestone: '第一次共同完成一件事' },
  ]);
  const growth = consolidate(c, at(10));
  assert.equal(growth.applied, true);
  const evidenceId = Object.values(growth.record.evidence)[0][0];
  const result = retractEpisode(c, evidenceId, '用户说这是误记', at(11));
  assert.equal(result.episode.status, 'retracted');
  assert.ok(result.affected_growth.length >= 1, '引用该证据的成长记录应被标记');
  const recalled = recall(c, '我们', { now: at(12), limit: 10 });
  assert.ok(!recalled.some((item) => item.episode.episode_id === evidenceId), '撤回条目不得被召回');
});

test('缺席不惩罚：离开 14 天不降低信任', () => {
  const c = seededCharacter([
    { title: '第一次对话', kind: 'shared_positive' },
    { title: '你说难过的事', kind: 'vulnerability' },
    { title: '一起完成项目', kind: 'milestone', significance: 5, milestone: '第一次共同完成一件事' },
  ]);
  const trust = c.relationship.trust;
  decay(c, at(30));
  assert.ok(c.relationship.trust >= trust, '缺席不应扣信任');
});

test('观点独立：用户反对但没有新理由时，立场不动', () => {
  const c = createCharacter({ now: T0 });
  addEpisode(c, event({
    kind: 'disagreement', topic: '刻薄是不是有趣', stance: -0.6,
    title: '我们意见不同', summary: '我不认同把刻薄当有趣。',
    appraisal: { relevance: 0.7, congruence: -0.4, agency: 'user', certainty: 0.6, novelty: 0.2, control: 0.6, norm: -0.5, relationship_relevance: 0.7 },
  }), at(1));
  const before = c.opinions[0].stance;
  challengeOpinion(c, '刻薄是不是有趣', 0.8, null, at(2));
  assert.equal(c.opinions[0].stance, before, '没有新理由不应改口');
  challengeOpinion(c, '刻薄是不是有趣', 0.8, '我补充了一个具体案例，说明刻薄有时能保护弱者', at(3));
  assert.ok(Math.abs(c.opinions[0].stance - before) <= 0.11, '有新理由也只允许小幅移动');
});

test('隐私：private 经历默认不进入召回与状态卡', () => {
  const c = createCharacter({ now: T0 });
  addEpisode(c, event({
    title: '一件私密的事', summary: '这件事只留在本地。', private: true,
    appraisal: { relevance: 0.9, congruence: -0.5, agency: 'user', certainty: 0.9, novelty: 0.2, control: 0.4, norm: 0, relationship_relevance: 0.9 },
  }), at(1));
  const recalled = recall(c, '私密', { now: at(2) });
  assert.equal(recalled.length, 0);
  const card = buildStateCard(c, at(2));
  assert.ok(!card.includes('一件私密的事'), '状态卡不得出现 private 事件标题');
});

test('跨模型：换模型后身份回答与角色哈希不变', () => {
  const c = createCharacter({ name: '测试角色', now: T0 });
  addEpisode(c, event({ title: '第一次对话', kind: 'shared_positive' }), at(1));
  const a = switchModel(c, 'model-a', at(2));
  const b = switchModel(c, 'model-b', at(2));
  assert.equal(a.state_hash, b.state_hash, '角色状态不应因模型切换而改变');
  assert.equal(identityAnswer(c, at(2)), identityAnswer(c, at(2)));
  assert.match(a.identity, /我是测试角色/);
});

const failed = results.filter((item) => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
if (failed.length > 0) {
  console.log('失败项：');
  for (const item of failed) console.log(`- ${item.name}: ${item.error}`);
  process.exitCode = 1;
}
