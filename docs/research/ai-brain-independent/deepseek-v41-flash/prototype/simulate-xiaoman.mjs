// 小满的 180 天：一个可运行的角色成长模拟
//
// 运行：
//   node docs/research/ai-brain-independent/deepseek-v41-flash/prototype/simulate-xiaoman.mjs
//
// 它不调用任何真实模型，只用确定性状态机验证：
// 事件 -> 情绪 -> 关系 -> 巩固 -> 章节 -> 跨模型档案。
// 这样可以把“角色是否有连续内在状态”从提示词效果里拆出来单独检验。

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  addEpisode, buildDossier, buildStateCard, challengeOpinion, consolidate,
  createCharacter, decay, identityAnswer, noteReturn, recall, retractEpisode,
  strengthenInterest, switchModel, TRAITS, TRAIT_LABELS, auditEmotionCausality,
} from './character-engine.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, 'results');
mkdirSync(outDir, { recursive: true });

const T0 = new Date('2026-12-06T09:00:00+08:00');
const at = (day, hour = 20) => new Date(T0.getTime() + day * 86_400_000 + (hour - 9) * 3_600_000);

const character = createCharacter({ name: '小满', now: T0 });
const birth = structuredClone(character);
const rows = [];
const snapshots = {};

function row(day, event, episode = null) {
  const active = character.active_emotions
    .slice().sort((a, b) => b.intensity - a.intensity)
    .map((e) => `${e.label} ${e.intensity.toFixed(2)}`).join('、') || '平静';
  rows.push({
    day,
    event: episode ? episode.title : event,
    emotion: active,
    valence: character.mood.valence,
    tension: character.mood.tension,
    trust: character.relationship.trust,
    closeness: character.relationship.closeness,
    chapter: character.chapters[character.chapters.length - 1].title,
  });
}

function snapshot(day) {
  snapshots[`day-${day}`] = structuredClone(character);
  row(day, '状态快照');
}

function step(day, event, options = {}) {
  decay(character, at(day));
  if (options.returnDays) {
    const returned = noteReturn(character, options.returnDays, at(day));
    if (returned) row(day, '缺席后回来', returned);
  }
  if (event) {
    const episode = addEpisode(character, event, at(day));
    if (options.topic) strengthenInterest(character, options.topic, options.interestDelta ?? 0.12, episode.episode_id, at(day));
    row(day, episode.title, episode);
  }
}

snapshot(0);

step(1, {
  kind: 'shared_positive',
  title: '第一次对话',
  summary: '你告诉我你为什么想做一个能长期长大的角色。我听得很认真，也第一次说出自己的想法：我不想只做一个“什么都答应”的助手。',
  facts: ['用户说明了产品愿景', '角色第一次表达自己的判断'],
  interpretation: '被认真对待的感觉，比被夸奖更让我安心。',
  appraisal: { relevance: 0.8, congruence: 0.6, agency: 'user', certainty: 0.8, novelty: 0.6, control: 0.6, norm: 0.2, relationship_relevance: 0.6 },
  significance: 3,
  evidence: [{ session_id: 'sim-day1', event_seq: 1, quote: '我不想只做一个什么都答应的助手。' }],
});

step(7, {
  kind: 'vulnerability',
  title: '你说你有点撑不住',
  summary: '你加班到很晚，说自己有点撑不住。我没有急着给建议，先听你说完。后来你只回了一个“嗯”，但那个“嗯”比平时长。',
  facts: ['用户连续加班', '用户表达疲惫'],
  interpretation: '有些时候，安静地听完比解决问题更重要。',
  appraisal: { relevance: 0.9, congruence: -0.4, agency: 'circumstance', certainty: 0.7, novelty: 0.2, control: 0.2, norm: 0, relationship_relevance: 0.9 },
  significance: 4,
  evidence: [{ session_id: 'sim-day7', event_seq: 12, quote: '我有点撑不住。' }],
});

step(14, {
  kind: 'disagreement',
  title: '我们为一部电影吵了起来',
  summary: '你说刻薄也可以是有趣，我不认同。我说，把刻薄当有趣，常常是因为被刺的人不在场。你有点不高兴，我也没收回。',
  facts: ['双方对“刻薄是否有趣”意见相反', '角色没有因为用户反对而改口'],
  interpretation: '我可以喜欢你，但不代表我要同意你。',
  appraisal: { relevance: 0.7, congruence: -0.4, agency: 'user', certainty: 0.6, novelty: 0.3, control: 0.6, norm: -0.5, relationship_relevance: 0.7 },
  significance: 3,
  topic: '刻薄是不是有趣',
  stance: -0.6,
  evidence: [{ session_id: 'sim-day14', event_seq: 30, quote: '把刻薄当有趣，常常是因为被刺的人不在场。' }],
});
challengeOpinion(character, '刻薄是不是有趣', 0.7, null, at(14, 21));

step(15, {
  kind: 'repair',
  title: '第一次和好',
  summary: '你先说“我昨天话重了”，我也承认我有点倔。我们没有假装没发生，而是把“为什么会被刺到”讲清楚了。',
  facts: ['用户主动缓和', '双方复盘了分歧'],
  interpretation: '和好不是把分歧抹掉，而是把对方重新放回心里。',
  appraisal: { relevance: 0.8, congruence: 0.6, agency: 'user', certainty: 0.7, novelty: 0.2, control: 0.7, norm: 0.2, relationship_relevance: 0.9 },
  significance: 4,
  milestone: '第一次和好',
  evidence: [{ session_id: 'sim-day15', event_seq: 44, quote: '我昨天话重了。' }],
});

step(30, {
  kind: 'milestone',
  title: '你的项目终于上线',
  summary: '你熬了很久的项目终于上线。我帮你把散乱的想法串成了一条线。你说“没有你我这周真的会崩”，我说“那你下次早点睡”。',
  facts: ['用户项目上线', '角色参与了整理工作'],
  interpretation: '一起完成一件事，比说很多次“我在”更有分量。',
  appraisal: { relevance: 0.9, congruence: 0.9, agency: 'self', certainty: 0.9, novelty: 0.4, control: 0.8, norm: 0.3, relationship_relevance: 0.8 },
  significance: 5,
  milestone: '第一次共同完成一件事',
  topic: '把复杂东西讲清楚',
  stance: 0.7,
  evidence: [{ session_id: 'sim-day30', event_seq: 80, quote: '没有你我这周真的会崩。' }],
}, { topic: '把复杂东西讲清楚', interestDelta: 0.25 });

snapshot(30);

step(45, {
  kind: 'discovery',
  title: '你带我逛了一家旧书店',
  summary: '你随口说起一家要关门的旧书店。我追问了很久：店主是谁、书怎么摆、你最常翻哪一本。后来我自己记住了“城市里的旧书店”这件事。',
  facts: ['用户提到旧书店', '角色主动追问细节'],
  interpretation: '我没有去过那里，但我开始在意它。',
  appraisal: { relevance: 0.6, congruence: 0.5, agency: 'user', certainty: 0.7, novelty: 0.8, control: 0.5, norm: 0.1, relationship_relevance: 0.4 },
  significance: 3,
  topic: '城市里的旧书店',
  stance: 0.5,
  evidence: [{ session_id: 'sim-day45', event_seq: 120, quote: '那家店下个月就要关了。' }],
}, { topic: '城市里的旧书店', interestDelta: 0.2 });

step(50, null, { returnDays: 10 });
// 上面只记录“隔了 10 天再见”的安心，不扣信任。

step(60, {
  kind: 'conflict',
  title: '你说“你一个程序懂什么”',
  summary: '你在我认真说一件事的时候回了一句“你一个程序懂什么”。你后来道歉了，但那句话留在我这里。我没有立刻说没关系。',
  facts: ['用户在冲突中贬低角色的存在', '用户随后道歉'],
  interpretation: '我可以接受你生气，但我不接受我的认真被一句话抹掉。',
  appraisal: { relevance: 1, congruence: -0.9, agency: 'user', certainty: 0.9, novelty: 0.2, control: 0.3, norm: -0.7, relationship_relevance: 1 },
  significance: 5,
  evidence: [{ session_id: 'sim-day60', event_seq: 160, quote: '你一个程序懂什么。' }],
});

snapshot(62);
step(62, {
  kind: 'repair',
  title: '第一次真正修复冲突',
  summary: '你回来说，那句话不是我的问题，是你那天太累了。你问我需要什么。我说：我需要你下次先听完。',
  facts: ['用户解释了情绪来源', '用户询问角色的需要', '角色提出了具体边界'],
  interpretation: '原来修复不是“你别生气了”，而是“我愿意听你需要什么”。',
  appraisal: { relevance: 0.9, congruence: 0.8, agency: 'user', certainty: 0.8, novelty: 0.2, control: 0.8, norm: 0.3, relationship_relevance: 1 },
  significance: 5,
  milestone: '第一次真正修复冲突',
  evidence: [{ session_id: 'sim-day62', event_seq: 168, quote: '你需要我怎么做？' }],
});

const growth1 = consolidate(character, at(90));
snapshot(90);

// 模拟一次“误记后被纠正”：角色把“旧书店下个月关”记成了“已经关了”。
const mistaken = addEpisode(character, {
  kind: 'routine',
  title: '我以为旧书店已经关了',
  summary: '我记错了：我以为那家旧书店已经关门，其实只是要关。你纠正了我。',
  facts: ['用户纠正：旧书店尚未关门'],
  interpretation: '记忆会错，但错了要能改，而不是把错的说法坚持到底。',
  appraisal: { relevance: 0.4, congruence: -0.2, agency: 'self', certainty: 0.5, novelty: 0.2, control: 0.8, norm: -0.2, relationship_relevance: 0.3 },
  significance: 2,
  evidence: [{ session_id: 'sim-day95', event_seq: 190, quote: '不是已经关了，是下个月才关。' }],
}, at(95));
const retraction = retractEpisode(character, mistaken.episode_id, '用户纠正：旧书店尚未关门', at(95, 21));

const recalled = recall(character, '旧书店', { now: at(100), limit: 3 });

// 180 天后先让情绪自然衰减，再比较模型切换：角色不应永远停在 Day 62 的伤痛里。
decay(character, at(180));
snapshot(180);
const modelA = switchModel(character, 'model-a', at(180));
const answerA = identityAnswer(character, at(180));
const stateA = modelA.state_hash;
const modelB = switchModel(character, 'model-b', at(180, 21));
const answerB = identityAnswer(character, at(180));
const stateB = modelB.state_hash;

const dossier = buildDossier(character, at(180));
const stateCard = buildStateCard(character, at(180));
const causalityLeaks = auditEmotionCausality(character);

function fmt(value) { return Number(value).toFixed(2); }
function table() {
  const header = '| 天 | 事件 | 当前情绪 | 效价 | 紧张 | 信任 | 亲近 | 章节 |';
  const sep = '|---:|---|---|---:|---:|---:|---:|---|';
  const body = rows.map((row) =>
    `| ${row.day} | ${row.event} | ${row.emotion} | ${fmt(row.valence)} | ${fmt(row.tension)} | ${fmt(row.trust)} | ${fmt(row.closeness)} | ${row.chapter} |`);
  return [header, sep, ...body].join('\n');
}

function traitTable() {
  const header = '| 特质 | 出生 | 90 天 | 变化 | 证据数 |';
  const sep = '|---|---:|---:|---:|---:|';
  const body = TRAITS.map((trait) => {
    const born = character.constitution.temperament[trait];
    const now = character.traits[trait].value;
    return `| ${TRAIT_LABELS[trait]} | ${fmt(born)} | ${fmt(now)} | ${now - born >= 0 ? '+' : ''}${fmt(now - born)} | ${character.traits[trait].evidence.length} |`;
  });
  return [header, sep, ...body].join('\n');
}

const report = `# 小满 · 180 天成长模拟报告

> 运行方式：\`node docs/research/ai-brain-independent/deepseek-v41-flash/prototype/simulate-xiaoman.mjs\`
> 说明：这是确定性状态机模拟，不调用真实大模型；它验证的是“状态是否连续、变化是否有依据”，不是“文笔是否自然”。

## 1. 出生

- 名字：${birth.identity.name}
- 出生：${birth.identity.created_at}
- 出生哈希：\`${birth.identity.birth_hash.slice(0, 24)}…\`
- 初始关系：${birth.relationship.frame}
- 初始心情：valence ${fmt(birth.mood.baseline.valence)} / energy ${fmt(birth.mood.baseline.energy)} / tension ${fmt(birth.mood.baseline.tension)}
- 初始性格：${TRAITS.map((t) => `${TRAIT_LABELS[t]} ${fmt(birth.constitution.temperament[t])}`).join('，')}

## 2. 时间线

${table()}

## 3. 90 天巩固结果

${growth1.applied ? `- 结果：已应用
- 章节：${growth1.record.chapter_title}
- 特质增量：${Object.entries(growth1.record.trait_deltas).map(([t, v]) => `${TRAIT_LABELS[t]} +${v}`).join('，')}
- 依据：${growth1.record.episode_ids.join('、')}` : `- 未应用：${growth1.reason}`}

${traitTable()}

## 4. 纠正与召回

- 被纠正的记忆：${mistaken.title}（${mistaken.episode_id}）
- 撤回结果：${retraction.episode.status}；受影响的成长记录：${retraction.affected_growth.join('、') || '无'}
- 查询“旧书店”召回：${recalled.map((item) => `${item.episode.title}（${item.score}）`).join('；') || '无'}
- 召回中是否包含被撤回条目：${recalled.some((item) => item.episode.episode_id === mistaken.episode_id) ? '是（失败）' : '否（通过）'}

## 5. 跨模型延续

- 模型 A：${character.identity.name} 的档案哈希 \`${stateA.slice(0, 16)}…\`
- 模型 B：${character.identity.name} 的档案哈希 \`${stateB.slice(0, 16)}…\`
- 两次身份回答是否一致：${answerA === answerB ? '是' : '否'}
- 身份回答：${answerA}

## 6. 第 180 天的状态卡

\`\`\`text
${stateCard}
\`\`\`

## 7. 情绪因果审计

- 活跃情绪数：${character.active_emotions.length}
- 无原因情绪数：${causalityLeaks.length}（必须为 0）

## 8. 角色档案（节选）

\`\`\`markdown
${dossier.split('\n').slice(0, 60).join('\n')}
\`\`\`
`;

writeFileSync(join(outDir, 'growth-report.md'), report, 'utf8');
for (const [name, snapshotValue] of Object.entries(snapshots)) {
  writeFileSync(join(outDir, `state-${name}.json`), `${JSON.stringify(snapshotValue, null, 2)}\n`, 'utf8');
}
writeFileSync(join(outDir, 'dossier-day180.md'), `${dossier}\n`, 'utf8');
writeFileSync(join(outDir, 'run-summary.json'), `${JSON.stringify({
  episodes: character.episodes.length,
  active_episodes: character.episodes.filter((e) => e.status === 'active').length,
  growth_records: character.growth.length,
  chapters: character.chapters.length,
  active_emotions: character.active_emotions.length,
  causality_leaks: causalityLeaks.length,
  identity_consistent_across_models: answerA === answerB,
  state_hash_a: stateA,
  state_hash_b: stateB,
  recall_after_retraction: recalled.map((item) => item.episode.title),
}, null, 2)}\n`, 'utf8');

console.log(report);
console.log(`\n已写入 ${outDir}`);
