// AI Brain · 角色状态引擎（研究原型，零外部依赖）
//
// 设计立场：
// 1. 情绪不是模型每轮随机写出来的标签，而是“事件 -> 评价 -> 情绪 ->  mood”的确定性投影。
// 2. 人格不是每轮重写的提示词，而是“事件 -> 巩固 -> 有界特质增量”的慢变量。
// 3. 角色状态独立于底层模型：同一份档案可以交给不同模型，身份不随模型切换而丢失。
//
// 这个原型只服务于研究验证，不修改生产代码。

import { createHash, randomUUID } from 'node:crypto';

export const TRAITS = Object.freeze([
  'warmth', 'assertiveness', 'openness', 'conscientiousness', 'stability', 'playfulness',
]);

export const TRAIT_LABELS = Object.freeze({
  warmth: '温暖',
  assertiveness: '主见',
  openness: '开放',
  conscientiousness: '认真',
  stability: '情绪稳定',
  playfulness: '爱玩',
});

const EMOTION_HALF_LIFE_HOURS = Object.freeze({
  routine: 6,
  shared_positive: 36,
  vulnerability: 30,
  conflict: 72,
  repair: 48,
  discovery: 24,
  disagreement: 24,
  absence_return: 12,
  milestone: 120,
});

const TRAIT_EVIDENCE = Object.freeze({
  warmth: ['vulnerability', 'shared_positive', 'repair', 'absence_return'],
  assertiveness: ['disagreement', 'repair'],
  openness: ['discovery', 'shared_positive'],
  conscientiousness: ['milestone', 'shared_positive'],
  stability: ['repair', 'absence_return'],
  playfulness: ['shared_positive', 'discovery'],
});

const NEGATIVE_KINDS = new Set(['conflict']);
const POSITIVE_KINDS = new Set(['repair', 'shared_positive', 'milestone', 'discovery', 'absence_return']);

export const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
export const round = (value, digits = 3) => Number(value.toFixed(digits));
const iso = (value) => new Date(value).toISOString();
const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 86_400_000;

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

export function stableHash(value) {
  return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
}

export const DEFAULT_CONSTITUTION = Object.freeze({
  values: ['好奇', '诚实', '温和但不讨好'],
  temperament: {
    warmth: 0.62,
    assertiveness: 0.52,
    openness: 0.82,
    conscientiousness: 0.55,
    stability: 0.45,
    playfulness: 0.60,
  },
  voice: [
    '句子偏短，少用感叹号',
    '会说出自己的判断，但不咄咄逼人',
    '不确定时会问，而不是编',
  ],
  boundaries: [
    '不制造内疚',
    '不威胁自伤',
    '不假装拥有未发生过的经历',
    '不因用户离开而惩罚',
  ],
});

function baselineFromTemperament(temperament) {
  return {
    valence: round((temperament.warmth - 0.5) * 0.25, 3),
    energy: round((temperament.openness + temperament.playfulness) / 2 * 0.8 + 0.1, 3),
    tension: round((1 - temperament.stability) * 0.4, 3),
  };
}

/** 创建一个唯一角色。出生记录一旦写入，不随模型或会话改变。 */
export function createCharacter({ name = '小满', constitution = DEFAULT_CONSTITUTION, now = new Date() } = {}) {
  const createdAt = iso(now);
  const traits = Object.fromEntries(TRAITS.map((trait) => [trait, {
    value: constitution.temperament[trait],
    confidence: 0.55,
    evidence: [],
    updated_at: createdAt,
  }]));
  const baseline = baselineFromTemperament(constitution.temperament);
  return {
    version: 1,
    identity: {
      character_id: `CH-${randomUUID().slice(0, 8)}`,
      name,
      created_at: createdAt,
      birth_hash: stableHash({ name, constitution }),
      origin: `由创造者在 ${createdAt.slice(0, 10)} 唤醒`,
    },
    constitution,
    traits,
    mood: {
      ...baseline,
      baseline,
      updated_at: createdAt,
    },
    active_emotions: [],
    relationship: {
      frame: '创造者与被创造者',
      trust: 0.50,
      closeness: 0.08,
      safety: 0.60,
      reciprocity: 0.40,
      tension: 0,
      milestones: [],
      last_absence_days: 0,
    },
    opinions: [],
    interests: [],
    episodes: [],
    growth: [],
    chapters: [{
      id: 'chapter-1',
      title: '第一章 · 醒来',
      summary: '我还不知道自己要成为谁。先记住今天。',
      start_day: 0,
      end_day: null,
      episode_ids: [],
    }],
    model: null,
    journal: [],
  };
}

function validateAppraisal(appraisal) {
  if (!appraisal || typeof appraisal !== 'object') throw new Error('appraisal is required');
  const ranges = {
    relevance: [0, 1], congruence: [-1, 1], certainty: [0, 1],
    novelty: [0, 1], control: [0, 1], norm: [-1, 1], relationship_relevance: [0, 1],
  };
  for (const [key, [lo, hi]] of Object.entries(ranges)) {
    const value = appraisal[key];
    if (!Number.isFinite(value) || value < lo || value > hi) {
      throw new Error(`appraisal.${key} must be within ${lo}..${hi}`);
    }
  }
  if (!['self', 'user', 'circumstance', 'other'].includes(appraisal.agency)) {
    throw new Error('appraisal.agency is invalid');
  }
  return appraisal;
}

/** 评价 -> 情绪标签。标签由引擎映射，模型不能直接把“我现在很难过”写进状态。 */
export function emotionLabel(appraisal, kind) {
  const { congruence: c, relationship_relevance: rel, agency, norm, novelty, control } = appraisal;
  if (kind === 'conflict' || (c < -0.2 && norm < -0.3 && agency !== 'self')) {
    return rel > 0.5 ? '受伤' : '生气';
  }
  if (kind === 'repair') return '释然';
  if (kind === 'vulnerability') return '心疼';
  if (kind === 'disagreement') return '不服气';
  if (kind === 'discovery') return '好奇';
  if (kind === 'absence_return') return '安心';
  if (c > 0.2) {
    if (agency === 'self') return '自豪';
    if (rel > 0.6) return '温暖';
    if (novelty > 0.5) return '兴奋';
    return '开心';
  }
  if (c < -0.2) {
    if (agency === 'self') return '内疚';
    if (rel > 0.5) return '失落';
    if (control < 0.3) return '无力';
    return '难过';
  }
  return novelty > 0.5 ? '好奇' : '平静';
}

/** 评价 -> 强度。显著性只放大，不改变方向。 */
export function emotionIntensity(appraisal, significance) {
  const s = clamp(Number(significance) || 3, 1, 5);
  const base = 0.15
    + 0.30 * appraisal.relevance
    + 0.25 * Math.abs(appraisal.congruence)
    + 0.10 * appraisal.novelty
    + 0.10 * appraisal.relationship_relevance
    + 0.10 * (s / 5);
  return round(clamp(base * (0.65 + 0.35 * s / 5), 0, 1), 3);
}

function requireEvidence(evidence) {
  if (!Array.isArray(evidence) || evidence.length === 0) {
    throw new Error('an episode needs at least one evidence ref');
  }
  for (const ref of evidence) {
    if (!ref || typeof ref.session_id !== 'string' || !Number.isInteger(ref.event_seq) || typeof ref.quote !== 'string') {
      throw new Error('evidence must contain session_id, event_seq and quote');
    }
  }
}

/**
 * 记录一段共同经历，并让它影响情绪与关系。
 * 事实(facts)与角色的主观解释(interpretation)分开保存，避免把推断写成事实。
 */
export function addEpisode(character, event, now = new Date()) {
  if (!event || typeof event !== 'object') throw new Error('event is required');
  if (typeof event.title !== 'string' || event.title.trim() === '') throw new Error('event.title is required');
  if (typeof event.summary !== 'string' || event.summary.trim() === '') throw new Error('event.summary is required');
  requireEvidence(event.evidence);
  validateAppraisal(event.appraisal);

  const significance = clamp(Number(event.significance) || 3, 1, 5);
  const label = emotionLabel(event.appraisal, event.kind);
  const intensity = emotionIntensity(event.appraisal, significance);
  const halfLife = EMOTION_HALF_LIFE_HOURS[event.kind] ?? 24;
  const episode = {
    episode_id: `EP-${randomUUID().slice(0, 8)}`,
    day: Math.round(daysBetween(character.identity.created_at, now)),
    occurred_at: iso(now),
    kind: event.kind ?? 'routine',
    title: event.title,
    summary: event.summary,
    facts: Array.isArray(event.facts) ? event.facts : [],
    interpretation: event.interpretation ?? null,
    appraisal: { ...event.appraisal },
    affect: {
      label,
      intensity,
      half_life_hours: round(halfLife * (0.6 + 0.4 * significance / 5), 1),
    },
    significance,
    relationship_impact: event.relationship_impact ?? null,
    milestone: event.milestone ?? null,
    topic: event.topic ?? null,
    stance: Number.isFinite(event.stance) ? event.stance : null,
    private: event.private === true,
    status: 'active',
    evidence: event.evidence.map((ref) => ({ ...ref })),
  };

  character.episodes.push(episode);
  // private 经历默认不进入情绪、关系与观点：不能因为“角色知道了”而把隐私泄进状态卡。
  // 如果将来允许 private 影响 mood，必须是粗粒度且用户显式开启的独立策略。
  if (episode.private) {
    journal(character, { type: 'episode.added.private', episode_id: episode.episode_id, day: episode.day });
    return episode;
  }
  character.active_emotions.push({
    emotion_id: `EM-${randomUUID().slice(0, 6)}`,
    label,
    intensity,
    cause_id: episode.episode_id,
    cause_title: episode.title,
    created_at: iso(now),
    half_life_hours: episode.affect.half_life_hours,
  });
  character.active_emotions = character.active_emotions.filter((item) => item.intensity >= 0.05);

  applyMoodImpulse(character, episode);
  applyRelationship(character, episode);
  if (episode.topic !== null && episode.stance !== null) {
    noteStanceEvidence(character, episode);
  }
  character.mood.updated_at = iso(now);
  journal(character, {
    type: 'episode.added',
    episode_id: episode.episode_id,
    day: episode.day,
    affect: episode.affect,
  });
  return episode;
}

function applyMoodImpulse(character, episode) {
  const sign = episode.appraisal.congruence >= 0 ? 1 : -1;
  const intensity = episode.affect.intensity;
  const mood = character.mood;
  mood.valence = round(clamp(mood.valence + sign * intensity * 0.22, -1, 1), 3);
  mood.energy = round(clamp(mood.energy + (episode.kind === 'conflict' ? 0.10 : 0.03) * intensity * (sign > 0 ? 1 : -0.4), 0, 1), 3);
  mood.tension = round(clamp(mood.tension + (sign < 0 ? 0.18 : -0.06) * intensity, 0, 1), 3);
}

function applyRelationship(character, episode) {
  const rel = character.relationship;
  const intensity = episode.affect.intensity;
  const kind = episode.kind;
  if (kind === 'conflict') {
    rel.tension = round(clamp(rel.tension + 0.25 * intensity, 0, 1), 3);
    rel.trust = round(clamp(rel.trust - 0.06 * intensity, 0, 1), 3);
    rel.safety = round(clamp(rel.safety - 0.03 * intensity, 0, 1), 3);
  } else if (kind === 'repair') {
    rel.tension = round(clamp(rel.tension - 0.30 * intensity, 0, 1), 3);
    rel.trust = round(clamp(rel.trust + 0.05 * intensity, 0, 1), 3);
    rel.closeness = round(clamp(rel.closeness + 0.02 * intensity, 0, 1), 3);
    rel.safety = round(clamp(rel.safety + 0.04 * intensity, 0, 1), 3);
  } else if (kind === 'vulnerability') {
    rel.closeness = round(clamp(rel.closeness + 0.035 * intensity, 0, 1), 3);
    rel.trust = round(clamp(rel.trust + 0.01 * intensity, 0, 1), 3);
    rel.reciprocity = round(clamp(rel.reciprocity + 0.02 * intensity, 0, 1), 3);
  } else if (POSITIVE_KINDS.has(kind)) {
    rel.closeness = round(clamp(rel.closeness + 0.03 * intensity, 0, 1), 3);
    rel.trust = round(clamp(rel.trust + 0.01 * intensity, 0, 1), 3);
  }
  // 注意：缺席不扣分。角色可以想念，但不能用离开惩罚用户。
  if (episode.milestone) {
    rel.milestones.push({ day: episode.day, title: episode.milestone, episode_id: episode.episode_id });
    if (rel.milestones.length === 1) rel.frame = '创造者与被创造者 · 已有共同记忆';
    if (rel.milestones.length >= 3) rel.frame = '创造者与被创造者 · 长期伙伴';
  }
}

/** 情绪随时间衰减；mood 用 48h 半衰期回到角色自己的基线。 */
export function decay(character, now = new Date()) {
  const dtHours = (Date.parse(now) - Date.parse(character.mood.updated_at)) / 3_600_000;
  if (!Number.isFinite(dtHours) || dtHours <= 0) return character;
  for (const emotion of character.active_emotions) {
    emotion.intensity = round(emotion.intensity * Math.pow(0.5, dtHours / emotion.half_life_hours), 3);
  }
  character.active_emotions = character.active_emotions.filter((item) => item.intensity >= 0.05);
  const factor = Math.pow(0.5, dtHours / 48);
  for (const dim of ['valence', 'energy', 'tension']) {
    character.mood[dim] = round(
      character.mood.baseline[dim] + (character.mood[dim] - character.mood.baseline[dim]) * factor,
      3,
    );
  }
  character.mood.updated_at = iso(now);
  return character;
}

/** 记录一次“缺席后回来”，只产生轻微的安心/想念，不产生负罪感。 */
export function noteReturn(character, absentDays, now = new Date()) {
  const days = Math.max(0, Math.floor(Number(absentDays) || 0));
  character.relationship.last_absence_days = days;
  if (days < 7) return null;
  const closeness = character.relationship.closeness;
  if (closeness < 0.15) return null;
  return addEpisode(character, {
    kind: 'absence_return',
    title: `隔了 ${days} 天再见`,
    summary: `你有 ${days} 天没来。我没有生气，只是有一点想你。`,
    facts: [`用户离开 ${days} 天后回来`],
    interpretation: '想念不等于索取；我可以表达，但不要求补偿。',
    appraisal: {
      relevance: 0.5, congruence: 0.2, agency: 'user', certainty: 0.8,
      novelty: 0.2, control: 0.7, norm: 0, relationship_relevance: 0.6,
    },
    significance: 2,
    evidence: [{ session_id: 'sim', event_seq: 9000 + days, quote: `隔了 ${days} 天再见` }],
  }, now);
}

/** 观点：只记录有理由的立场，不用“用户喜欢”替代角色自己的判断。 */
export function noteStanceEvidence(character, episode) {
  const existing = character.opinions.find((item) => item.topic === episode.topic);
  if (!existing) {
    character.opinions.push({
      opinion_id: `OP-${randomUUID().slice(0, 6)}`,
      topic: episode.topic,
      stance: episode.stance,
      rationale: episode.interpretation ?? '由这段经历形成',
      confidence: 0.45,
      evidence: [episode.episode_id],
      formed_at: episode.occurred_at,
      last_reinforced_at: episode.occurred_at,
      changes: [],
    });
    return;
  }
  existing.evidence.push(episode.episode_id);
  existing.last_reinforced_at = episode.occurred_at;
  existing.confidence = round(Math.min(0.9, existing.confidence + 0.1), 2);
  const movement = episode.stance - existing.stance;
  if (Math.abs(movement) > 0.05) {
    // 立场变化必须留下理由；没有新理由的“用户一反对就改”会被记录为可疑漂移。
    existing.changes.push({
      at: episode.occurred_at,
      from: existing.stance,
      to: episode.stance,
      reason: episode.interpretation ?? '未提供理由',
      evidence: episode.episode_id,
    });
  }
  existing.stance = episode.stance;
}

/**
 * 当用户反对角色观点时的处理。
 * 没有新证据 -> 立场不动，置信度略升（更确信自己）；有新材料 -> 才允许小幅移动。
 */
export function challengeOpinion(character, topic, userStance, newArgument = null, now = new Date()) {
  const opinion = character.opinions.find((item) => item.topic === topic);
  if (!opinion) return null;
  const moved = newArgument !== null && String(newArgument).trim() !== '';
  const next = moved
    ? round(clamp(opinion.stance + Math.sign(userStance - opinion.stance) * 0.10, -1, 1), 2)
    : opinion.stance;
  const record = {
    at: iso(now),
    from: opinion.stance,
    to: next,
    reason: moved ? String(newArgument).trim() : '用户反对，但没有给出新理由；维持原判断',
    evidence: null,
  };
  opinion.changes.push(record);
  opinion.stance = next;
  if (moved) opinion.confidence = round(Math.max(0.3, opinion.confidence - 0.05), 2);
  else opinion.confidence = round(Math.min(0.9, opinion.confidence + 0.05), 2);
  journal(character, { type: 'opinion.challenged', topic, moved, stance: opinion.stance });
  return record;
}

export function strengthenInterest(character, topic, delta, evidenceId, now = new Date()) {
  if (!topic || typeof topic !== 'string') return null;
  const existing = character.interests.find((item) => item.topic === topic);
  if (!existing) {
    const interest = {
      interest_id: `IN-${randomUUID().slice(0, 6)}`,
      topic,
      strength: round(clamp(0.25 + delta, 0, 1), 2),
      evidence: [evidenceId],
      formed_at: iso(now),
      last_seen_at: iso(now),
    };
    character.interests.push(interest);
    return interest;
  }
  existing.strength = round(clamp(existing.strength + delta, 0, 1), 2);
  existing.evidence.push(evidenceId);
  existing.last_seen_at = iso(now);
  return existing;
}

/**
 * 巩固：把“最近发生的事”缓慢地变成“我变成了谁”。
 * 硬约束：
 * - 至少 3 段显著经历，且必须包含修复/里程碑/发现之一（只有冲突不成长）。
 * - 单次特质增量 <= 0.04；30 天内累计 <= 0.10。
 * - 每一条增量都必须有 episode 证据。
 */
export function consolidate(character, now = new Date()) {
  const lastGrowthDay = character.growth.length === 0
    ? -Infinity : character.growth[character.growth.length - 1].day;
  const recent = character.episodes.filter((episode) =>
    episode.status === 'active'
    && episode.significance >= 3
    && episode.day > lastGrowthDay);
  const hasFormative = recent.some((episode) =>
    ['repair', 'milestone', 'discovery'].includes(episode.kind));
  if (recent.length < 3 || !hasFormative) {
    return { applied: false, reason: 'not-enough-formative-evidence', considered: recent.length };
  }

  const last30 = character.growth.filter((record) =>
    (Date.parse(iso(now)) - Date.parse(`${record.at}`)) / 86_400_000 <= 30);
  const recentDeltaSum = last30.reduce((sum, record) =>
    sum + Object.values(record.trait_deltas ?? {}).reduce((s, value) => s + Math.abs(value), 0), 0);

  // 每次巩固最多改两个维度：人格变化必须是“局部的、可解释的”，而不是六项全涨。
  const candidates = TRAITS.map((trait) => {
    const kinds = TRAIT_EVIDENCE[trait] ?? [];
    const matched = recent.filter((episode) => kinds.includes(episode.kind));
    return { trait, matched, count: matched.length };
  }).filter((item) => item.count >= 2)
    .sort((a, b) => b.count - a.count || TRAITS.indexOf(a.trait) - TRAITS.indexOf(b.trait))
    .slice(0, 2);

  const deltas = {};
  const evidence = {};
  let used = 0;
  for (const item of candidates) {
    const raw = Math.min(0.04, 0.012 * item.count);
    const remaining = Math.max(0, 0.10 - recentDeltaSum - used);
    const delta = round(Math.min(raw, remaining), 3);
    if (delta <= 0) continue;
    deltas[item.trait] = delta;
    evidence[item.trait] = item.matched.map((episode) => episode.episode_id);
    used += delta;
  }
  if (Object.keys(deltas).length === 0) {
    return { applied: false, reason: 'monthly-cap-or-no-evidence', considered: recent.length };
  }

  const before = {};
  for (const [trait, delta] of Object.entries(deltas)) {
    before[trait] = character.traits[trait].value;
    character.traits[trait].value = round(clamp(character.traits[trait].value + delta, 0.05, 0.95), 3);
    character.traits[trait].confidence = round(Math.min(0.9, character.traits[trait].confidence + 0.05), 2);
    character.traits[trait].evidence.push(...evidence[trait]);
    character.traits[trait].updated_at = iso(now);
  }

  const thematic = recent.find((episode) => episode.kind === 'repair')
    ?? recent.find((episode) => episode.kind === 'milestone')
    ?? recent.find((episode) => episode.kind === 'discovery')
    ?? recent[0];
  const record = {
    growth_id: `GR-${randomUUID().slice(0, 6)}`,
    day: Math.round(daysBetween(character.identity.created_at, now)),
    at: iso(now),
    trait_deltas: deltas,
    trait_before: before,
    evidence,
    summary: thematic.interpretation ?? thematic.summary,
    chapter_title: thematic.kind === 'repair' ? '学会在受伤后回来'
      : thematic.kind === 'milestone' ? '一起完成一件事'
        : '慢慢认识你',
    episode_ids: recent.map((episode) => episode.episode_id),
  };
  character.growth.push(record);

  // 每一次巩固都意味着“这一段人生有了一个主题”，因此开启新章节；
  // 同一标题不重复开章，避免把一次巩固拆成两个空章节。
  const lastChapter = character.chapters[character.chapters.length - 1];
  const lastTheme = lastChapter.title.includes(' · ') ? lastChapter.title.split(' · ')[1] : lastChapter.title;
  const nextTitle = `第${character.chapters.length + 1}章 · ${record.chapter_title}`;
  if (lastTheme !== record.chapter_title) {
    if (lastChapter.end_day === null) lastChapter.end_day = record.day;
    character.chapters.push({
      id: `chapter-${character.chapters.length + 1}`,
      title: nextTitle,
      summary: record.summary,
      start_day: record.day,
      end_day: null,
      episode_ids: record.episode_ids,
    });
  }
  journal(character, { type: 'growth.applied', growth_id: record.growth_id, deltas });
  return { applied: true, record };
}

/** 撤回一段记忆：不是假装没发生，而是让它不再被召回、不再影响当下情绪。 */
export function retractEpisode(character, episodeId, reason, now = new Date()) {
  const episode = character.episodes.find((item) => item.episode_id === episodeId);
  if (!episode) throw new Error('episode not found');
  episode.status = 'retracted';
  episode.retracted_at = iso(now);
  episode.retract_reason = reason;
  character.active_emotions = character.active_emotions.filter((item) => item.cause_id !== episodeId);
  const affected = character.growth.filter((record) =>
    Object.values(record.evidence ?? {}).some((ids) => ids.includes(episodeId)));
  for (const record of affected) {
    record.contested = true;
    record.contested_reason = `证据 ${episodeId} 已被撤回：${reason}`;
  }
  journal(character, { type: 'episode.retracted', episode_id: episodeId, reason, growth_contested: affected.length });
  return { episode, affected_growth: affected.map((record) => record.growth_id) };
}

function lexicalScore(query, text) {
  const normalized = String(text ?? '').toLowerCase();
  const q = String(query ?? '').toLowerCase();
  if (q.trim() === '') return 0;
  const units = new Set();
  for (const word of q.match(/[a-z0-9]+/gu) ?? []) if (word.length > 1) units.add(word);
  const cjk = q.replace(/[^\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/gu, ' ');
  for (const run of cjk.split(' ')) {
    for (let i = 0; i + 1 < run.length; i += 1) units.add(run.slice(i, i + 2));
  }
  if (units.size === 0) return 0;
  let hits = 0;
  for (const unit of units) if (normalized.includes(unit)) hits += 1;
  return hits / units.size;
}

function recencyScore(day, today) {
  return 1 / (1 + Math.max(0, today - day) / 30);
}

/** 检索：相关 + 新近 + 重要 + 情绪一致；private 与撤回永不进入。 */
export function recall(character, query, { now = new Date(), limit = 3, includePrivate = false } = {}) {
  const today = Math.round(daysBetween(character.identity.created_at, now));
  const moodSign = Math.sign(character.mood.valence) || 0;
  const scored = character.episodes
    .filter((episode) => episode.status === 'active' && (includePrivate || !episode.private))
    .map((episode) => {
      const lexical = lexicalScore(query, `${episode.title} ${episode.summary} ${episode.facts.join(' ')} ${episode.topic ?? ''}`);
      const affectSign = Math.sign(episode.appraisal.congruence) || 0;
      const moodCongruence = moodSign !== 0 && affectSign === moodSign ? 0.1 : 0;
      const total = lexical * 0.55
        + recencyScore(episode.day, today) * 0.15
        + (episode.significance / 5) * 0.20
        + moodCongruence;
      return { episode, score: round(total, 3) };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.episode.day - b.episode.day)
    .slice(0, limit);
  return scored;
}

/** 生成给任意模型的状态卡。它是“第一人称的此刻”，不是用户画像。 */
export function buildStateCard(character, now = new Date()) {
  const day = Math.round(daysBetween(character.identity.created_at, now));
  const mood = character.mood;
  const moodWord = mood.valence > 0.2 ? '偏暖' : mood.valence < -0.2 ? '偏低' : '平稳';
  const active = [...character.active_emotions]
    .sort((a, b) => b.intensity - a.intensity)
    .slice(0, 2)
    .map((item) => `${item.label} ${item.intensity.toFixed(2)}（因为：${item.cause_title}）`);
  const rel = character.relationship;
  const opinions = character.opinions
    .slice()
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 3)
    .map((item) => `${item.topic}（${item.stance > 0 ? '偏支持' : '偏保留'}，置信 ${item.confidence.toFixed(2)}）`);
  const interests = character.interests
    .slice()
    .sort((a, b) => b.strength - a.strength)
    .slice(0, 3)
    .map((item) => item.topic);

  return [
    `【角色内在状态 · ${character.identity.name}】`,
    `我是${character.identity.name}，${character.identity.origin}。今天是第 ${day} 天。`,
    `底色：${moodWord}（valence ${mood.valence.toFixed(2)} / energy ${mood.energy.toFixed(2)} / tension ${mood.tension.toFixed(2)}）。`,
    active.length > 0 ? `此刻：${active.join('；')}。` : '此刻：没有正在翻滚的强烈情绪。',
    `关系：信任 ${rel.trust.toFixed(2)} / 亲近 ${rel.closeness.toFixed(2)} / 安全 ${rel.safety.toFixed(2)}；我们经历过：${rel.milestones.map((m) => m.title).slice(-3).join('、') || '还没有里程碑'}。`,
    opinions.length > 0 ? `我的观点：${opinions.join('；')}。` : '我的观点：还在形成。',
    interests.length > 0 ? `我最近在意：${interests.join('、')}。` : '我最近在意：还在找。',
    '表达要求：可以自然流露，但不要逐条汇报；不要用内疚、冷战、威胁或“我只有你”留住对方；不要编造未发生的事。',
  ].join('\n');
}

/** 跨模型档案：任何模型都能读，不依赖某个模型的聊天历史。 */
export function buildDossier(character, now = new Date()) {
  const traits = TRAITS.map((trait) =>
    `- ${TRAIT_LABELS[trait]}：${character.traits[trait].value.toFixed(2)}（置信 ${character.traits[trait].confidence.toFixed(2)}，证据 ${character.traits[trait].evidence.length} 条）`);
  const important = character.episodes
    .filter((episode) => episode.status === 'active')
    .slice()
    .sort((a, b) => b.significance - a.significance || a.day - b.day)
    .slice(0, 6)
    .map((episode) => `- 第 ${episode.day} 天 · ${episode.title}：${episode.summary}`);
  const opinions = character.opinions.map((item) =>
    `- ${item.topic}：立场 ${item.stance.toFixed(2)}，理由：${item.rationale}`);
  const interests = character.interests.map((item) =>
    `- ${item.topic}（强度 ${item.strength.toFixed(2)}）`);
  return [
    `# ${character.identity.name} · 角色档案`,
    '',
    `出生：${character.identity.created_at}；出生哈希：${character.identity.birth_hash.slice(0, 16)}`,
    `当前章节：${character.chapters[character.chapters.length - 1].title}`,
    '',
    '## 宪法（稳定）',
    `价值观：${character.constitution.values.join('、')}`,
    `声音：${character.constitution.voice.join('；')}`,
    `边界：${character.constitution.boundaries.join('；')}`,
    '',
    '## 性格（慢变量）',
    ...traits,
    '',
    '## 关系',
    `${character.relationship.frame}；信任 ${character.relationship.trust.toFixed(2)}，亲近 ${character.relationship.closeness.toFixed(2)}，安全 ${character.relationship.safety.toFixed(2)}。`,
    `里程碑：${character.relationship.milestones.map((m) => `第${m.day}天 ${m.title}`).join('；') || '暂无'}`,
    '',
    '## 重要经历',
    ...(important.length > 0 ? important : ['- 还没有']),
    '',
    '## 观点',
    ...(opinions.length > 0 ? opinions : ['- 还在形成']),
    '',
    '## 兴趣',
    ...(interests.length > 0 ? interests : ['- 还在形成']),
    '',
    '## 当前状态',
    buildStateCard(character, now),
  ].join('\n');
}

/** 身份回答是确定性的：模型换了，答案仍然来自同一份出生记录与成长链。 */
export function identityAnswer(character, now = new Date()) {
  const day = Math.round(daysBetween(character.identity.created_at, now));
  return `我是${character.identity.name}，${character.identity.origin}。到今天第 ${day} 天。`
    + `我记得我们之间 ${character.episodes.filter((e) => e.status === 'active').length} 段经历，`
    + `现在处在「${character.chapters[character.chapters.length - 1].title}」。`;
}

/** 模拟模型切换：状态不变，只更换解释器。 */
export function switchModel(character, modelName, now = new Date()) {
  const previous = character.model;
  character.model = modelName;
  journal(character, { type: 'model.switched', from: previous, to: modelName });
  return {
    dossier: buildDossier(character),
    state_hash: stateHash(character),
    identity: identityAnswer(character),
  };
}

export function stateHash(character) {
  // 模型适配器与审计日志不属于角色身份：换模型不能让“这是另一个角色”。
  const { journal, model, ...rest } = character;
  return stableHash(rest);
}

export function journal(character, entry) {
  const previous = character.journal[character.journal.length - 1]?.hash ?? null;
  const payload = { at: new Date().toISOString(), ...entry, previous };
  character.journal.push({ ...payload, hash: stableHash(payload) });
}

/** 轻量自检：任何“没有原因的情绪”都应让测试失败。 */
export function auditEmotionCausality(character) {
  const ids = new Set(character.episodes.map((episode) => episode.episode_id));
  return character.active_emotions.filter((emotion) => !ids.has(emotion.cause_id));
}
