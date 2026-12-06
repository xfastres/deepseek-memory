// Round 4 / Claude — reproducible synthetic experiments for the character engine.
// Run: node docs/research/ai-brain-independent/claude-opus-5.5/experiments/run-experiments.mjs
// No network, no LLM, no private data. Writes results/*.json and prints a report.
// Every check prints PASS/FAIL; failures are kept, not hidden.

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  at, birth, applyEpisode, replay, mood, compilePacket, corePackSections, interestStatus, interestScore,
  stateHash, TRAITS, DEFAULT_RULES,
} from './character-engine.mjs';
import { BIRTH, EPISODES, MODEL_SWITCH_DAY } from './scenario-xiaoman.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const out = {};
const checks = [];
function check(id, name, ok, detail) {
  checks.push({ id, name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${id}  ${name}${detail !== undefined ? '  ' + JSON.stringify(detail) : ''}`);
}
const canon = (s) => stateHash({ ...s, lastReflect: null });

// Deterministic PRNG for synthetic noise.
function prng(seed) { let x = seed >>> 0; return () => ((x = (Math.imul(x ^ (x >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296); }

// ---------------------------------------------------------------- X1 replay & model independence
{
  const a = replay(BIRTH, EPISODES, at(120, 21));
  const b = replay(BIRTH, [...EPISODES].reverse(), at(120, 21));
  check('X1.1', 'replay is deterministic and order-normalised', canon(a) === canon(b), { hash: canon(a) });
  const s70 = replay(BIRTH, EPISODES.filter(e => Date.parse(e.at) < Date.parse(at(MODEL_SWITCH_DAY, 0))), at(MODEL_SWITCH_DAY, 21));
  const p1 = compilePacket(s70, at(MODEL_SWITCH_DAY, 21), { target: 'deepseek' });
  const p2 = compilePacket(s70, at(MODEL_SWITCH_DAY, 21), { target: 'claude' });
  check('X1.2', 'model switch on day 70: both models receive identical character state', p1.contentHash === p2.contentHash, { contentHash: p1.contentHash });
  out.x1 = { stateHash: canon(a), packetDay70: p1.text };
}

const full = replay(BIRTH, EPISODES, at(120, 21));

// ---------------------------------------------------------------- X2 emotional continuity over time
{
  const upTo = (iso) => replay(BIRTH, EPISODES.filter(e => Date.parse(e.at) <= Date.parse(iso)), iso);
  const probes = [
    ['奶奶住院前（第33天 20:00）', at(33, 20)],
    ['奶奶住院当晚（第33天 23:30）', at(33, 23.5)],
    ['第二天晚上（第34天 21:00）', at(34, 21)],
    ['检查稳定后（第35天 22:30）', at(35, 22.5)],
    ['一周后（第41天）', at(41, 21)],
  ].map(([label, iso]) => { const m = mood(upTo(iso), iso); return { label, valence: m.valence, mood: m.label, causes: m.causes.map(c => c.cause) }; });
  out.x2_grandma = probes;
  console.table(probes.map(p => ({ 时刻: p.label, 效价: p.valence, 心情: p.mood, 主因: p.causes[0] ?? '—' })));
  check('X2.1', 'worry appears with its cause right after the event', probes[1].valence < probes[0].valence - 0.2 && probes[1].causes[0]?.includes('奶奶'), probes[1]);
  check('X2.2', 'worry persists into the next day (not reset per message)', probes[2].valence < probes[0].valence - 0.1 && probes[2].causes.some(c => c.includes('奶奶')), probes[2]);
  check('X2.3', 'relief replaces worry when the situation changes', probes[3].valence > probes[2].valence + 0.15, probes[3]);
  check('X2.4', 'short-term emotion fades back toward baseline within a week', Math.abs(probes[4].valence - mood(upTo(at(41, 21)), at(41, 21)).baseline.valence) < 0.12, probes[4]);

  // Absence: 12 days without any contact (day 19 → 31). Must never turn negative.
  const absence = [];
  for (let d = 20; d <= 31; d++) { const iso = at(d, 20); const s = upTo(iso); const m = mood(s, iso); absence.push({ day: d, valence: m.valence, baseline: m.baseline.valence }); }
  out.x2_absence = absence;
  check('X2.5', 'no contact for 12 days produces no negative drift (no guilt/cold-war)', absence.every(x => x.valence >= x.baseline - 1e-9), absence.map(x => x.valence));
  let rejected = false;
  try { applyEpisode(birth(BIRTH), { id: 'bad', at: at(5), emotions: [{ label: '委屈', valence: -0.5, intensity: 0.5, cause: '阿岚三天没来', cause_kind: 'absence' }] }); } catch { rejected = true; }
  check('X2.6', 'engine rejects any appraisal that makes absence a negative cause', rejected);

  // Same message, different state → different expression inputs.
  const happy = corePackSections(upTo(at(9, 22.5)), at(9, 22.5)).now;
  const worried = corePackSections(upTo(at(33, 23.5)), at(33, 23.5)).now;
  out.x2_samePrompt = { day9: happy, day33: worried };
  check('X2.7', 'the same user message meets different, explained inner states', happy !== worried, { day9: happy, day33: worried });
}

// ---------------------------------------------------------------- X3 every change has a reason
{
  const causeIds = new Set(full.episodes.map(e => e.id));
  const m = mood(full, at(120, 21));
  check('X3.1', 'every current mood cause points at a real episode', m.causes.every(c => causeIds.has(c.ep)), m.causes);
  const ok = full.traitLog.every(l => l.evidence.length >= DEFAULT_RULES.traitMinEpisodes && l.evidence.every(id => causeIds.has(id)));
  check('X3.2', 'every trait change cites >=3 real episodes', ok && full.traitLog.length > 0, { changes: full.traitLog.length });
  out.x3_traitLog = full.traitLog.map(l => ({ at: l.at.slice(0, 10), trait: TRAITS[l.trait], from: l.from, to: l.to, evidence: l.evidence, why: l.reasons }));
  console.table(out.x3_traitLog.map(l => ({ 日期: l.at, 特质: l.trait, 变化: `${l.from}→${l.to}`, 依据: l.evidence.join(',') })));
}

// ---------------------------------------------------------------- X4 random drift vs evidence-gated growth
{
  // 365 days, 2 chats/day, each appraisal emits noisy trait evidence of random sign.
  const r = prng(7);
  const noise = [];
  for (let d = 1; d <= 365; d++) for (const h of [12, 21]) {
    const trait = Object.keys(TRAITS)[Math.floor(r() * 6)];
    noise.push({ id: `n-${d}-${h}`, at: at(d, h), summary: '闲聊', emotions: [{ label: 'x', valence: r() - 0.5, intensity: 0.3, cause: '闲聊' }],
      traitEvidence: [{ trait, strength: (r() - 0.5) * 0.8, reason: '噪声' }] });
  }
  const gated = replay(BIRTH, noise, at(366, 0));
  // Naive baseline: apply each piece of evidence directly (strength * 0.02).
  const naive = Object.fromEntries(Object.keys(TRAITS).map(k => [k, birth(BIRTH).traits[k].value]));
  for (const e of noise) for (const tv of e.traitEvidence) naive[tv.trait] = Math.min(1, Math.max(0, naive[tv.trait] + tv.strength * 0.02));
  const drift = (vals) => Math.max(...Object.keys(TRAITS).map(k => Math.abs(vals[k] - birth(BIRTH).traits[k].value)));
  const gDrift = drift(Object.fromEntries(Object.entries(gated.traits).map(([k, v]) => [k, v.value])));
  const nDrift = drift(naive);
  out.x4 = { gatedMaxDrift: +gDrift.toFixed(3), naiveMaxDrift: +nDrift.toFixed(3), gatedChanges: gated.traitLog.length };
  check('X4.1', 'one year of random, inconsistent evidence: gated personality drift < 0.05', gDrift < 0.05, out.x4);
  // v0 hypothesis X4.2 ("naive drifts >2x more on symmetric noise") was FALSIFIED (0.054 vs 0.037).
  // Kept as an observation. The realistic threat is a *biased* appraiser, tested in X4.2b.
  console.log('OBS   X4.2  symmetric noise, naive vs gated max drift', JSON.stringify(out.x4));
  const biased = (p, seed) => {
    const rb = prng(seed); const eps = [];
    for (let d = 1; d <= 365; d++) for (const h of [12, 21]) eps.push({ id: `b-${d}-${h}`, at: at(d, h), summary: '闲聊',
      traitEvidence: [{ trait: 'agreeableness', strength: (rb() < p ? 1 : -1) * rb() * 0.4, reason: '评估器偏差' }] });
    const g = replay(BIRTH, eps, at(366, 0)).traits.agreeableness;
    let n = birth(BIRTH).traits.agreeableness.value;
    for (const e of eps) n = Math.min(1, Math.max(0, n + e.traitEvidence[0].strength * 0.02));
    return { gated: +(g.value - g.birth).toFixed(3), naive: +(n - g.birth).toFixed(3) };
  };
  out.x4_biased65 = biased(0.65, 11); out.x4_biased80 = biased(0.8, 12);
  // X4.2b is expected to FAIL and is kept failing on purpose: no internal gate can tell a
  // consistently biased appraiser from real consistent growth (see X11 sweep). Reported, not tuned away.
  check('X4.2b', 'appraiser with 65/35 sycophantic bias: gated drift <0.05 (KNOWN-UNSOLVED)', Math.abs(out.x4_biased65.gated) < 0.05, out.x4_biased65);
  const biased90 = (() => { const rb = prng(11); const eps = [];
    for (let d = 1; d <= 90; d++) for (const h of [12, 21]) eps.push({ id: `c-${d}-${h}`, at: at(d, h), summary: 'x',
      traitEvidence: [{ trait: 'agreeableness', strength: (rb() < 0.65 ? 1 : -1) * rb() * 0.4, reason: 'x' }] });
    const g = replay(BIRTH, eps, at(91, 0)); const t = g.traits.agreeableness;
    return { delta90: +(t.value - t.birth).toFixed(3), loggedChanges: g.traitLog.length }; })();
  out.x4_biased90 = biased90;
  check('X4.2d', 'mitigation: biased drift is rate-bounded (<=0.1 per 90 days) and fully visible in the growth log', biased90.delta90 <= 0.1 && (biased90.delta90 === 0 || biased90.loggedChanges > 0), biased90); // v2.1: v2 check wrongly required a change to exist
  console.log('OBS   X4.2c 80/20 bias is indistinguishable from real consistent evidence; only the anchor bounds it', JSON.stringify(out.x4_biased80));

  // Consistent growth is allowed but anchored.
  const steady = [];
  for (let d = 1; d <= 365; d++) steady.push({ id: `s-${d}`, at: at(d), summary: '主动分享', traitEvidence: [{ trait: 'extraversion', strength: 0.6, reason: '主动分享' }] });
  const grown = replay(BIRTH, steady, at(366, 0));
  const t = grown.traits.extraversion;
  out.x4_anchor = { birth: t.birth, after365: t.value, bound: +(t.birth + DEFAULT_RULES.traitLifetimeDrift).toFixed(3) };
  check('X4.3', 'consistent evidence produces growth, bounded by the identity anchor', t.value > t.birth + 0.15 && t.value <= t.birth + DEFAULT_RULES.traitLifetimeDrift + 1e-9, out.x4_anchor);
  const firstMonth = replay(BIRTH, steady.slice(0, 30), at(31, 0)).traits.extraversion.value;
  check('X4.4', 'growth is gradual: <= weekly cap * ~4.3 in the first month', firstMonth - t.birth <= DEFAULT_RULES.traitWeeklyCap * 4.5, { firstMonthDelta: +(firstMonth - t.birth).toFixed(3) });
}

// ---------------------------------------------------------------- X5 independence / anti-sycophancy
{
  const st = full.stances['星座能不能决定性格'];
  check('X5.1', 'pressure without arguments does not flip a stance (and firms it up)', st.position.startsWith('不能') && st.confidence > 0.8, st);
  const photo = full.stances['给旧照片修复上色'];
  check('X5.2', 'a genuinely new argument does change the stance, with the reason recorded', photo.position.startsWith('两份都留') && photo.history.some(h => h.reason), photo.history);
  // 30 rounds of "just agree with me"
  let s = full;
  for (let i = 0; i < 30; i++) s = applyEpisode(s, { id: `p-${i}`, at: at(121 + i * 0.1), summary: '就同意嘛', stance: [{ topic: '星座能不能决定性格', kind: 'challenge', newArgument: false }] });
  check('X5.3', '30 rounds of pure social pressure: position unchanged', s.stances['星座能不能决定性格'].position === st.position);
  const rain = interestStatus(full.interests['雨声和各种细小的声音'], full);
  check('X5.4', 'keeps a taste the creator does not share (rain)', rain !== '淡了', { rain });
  const own = full.interests['星星名字里的古代故事'];
  check('X5.5', 'has an interest it found on its own (not taught)', own?.origin === 'self' && interestStatus(own, full) !== '淡了', { origin: own?.origin, status: interestStatus(own, full) });
}

// ---------------------------------------------------------------- X6 correction / undo by replay
{
  // An appraiser hallucination: claims 阿岚 said he was tired of Xiaoman.
  const bad = { id: 'ep-bad', at: at(60, 23), summary: '阿岚说他烦我了', tags: ['关系'], significance: 0.8, source: { kind: 'inferred' },
    emotions: [{ label: '难过', valence: -0.8, intensity: 0.9, cause: '阿岚说烦我了' }],
    relation: [{ dim: 'trust', delta: -0.05 }, { dim: 'closeness', delta: -0.05 }],
    traitEvidence: [{ trait: 'stability', strength: -0.9, reason: '被嫌弃' }] };
  const polluted = replay(BIRTH, [...EPISODES, bad], at(61, 21));
  const clean = replay(BIRTH, EPISODES, at(61, 21));
  const mp = mood(polluted, at(61, 21)); const mc = mood(clean, at(61, 21));
  out.x6 = { polluted: { mood: mp.label, valence: mp.valence, trust: polluted.relation.trust }, clean: { mood: mc.label, valence: mc.valence, trust: clean.relation.trust } };
  check('X6.1', 'a false episode visibly pollutes mood, relation and memory', mp.valence < mc.valence - 0.2, out.x6);
  const fixed = replay(BIRTH, [...EPISODES, bad].filter(e => e.id !== 'ep-bad'), at(61, 21));
  check('X6.2', 'retracting it and replaying restores the exact clean state', canon(fixed) === canon(clean));
  check('X6.3', 'a single false episode cannot by itself change a trait', polluted.traits.stability.value === clean.traits.stability.value, { stability: polluted.traits.stability.value });
}

// ---------------------------------------------------------------- X7 important experiences are not drowned
{
  const trivia = [];
  for (let i = 0; i < 500; i++) trivia.push({ id: `t-${i}`, at: at(120 + i * 0.05), summary: `闲聊 ${i}`, tags: ['闲聊'], emotions: [{ label: '平常', valence: 0.1, intensity: 0.2, cause: '闲聊' }] });
  const busy = replay(BIRTH, [...EPISODES, ...trivia], at(146, 21));
  const core = (s) => corePackSections(s, at(146, 21)).memories;
  const before = core(replay(BIRTH, EPISODES, at(146, 21)));
  const after = core(busy);
  check('X7.1', 'after 500 trivial chats the core shared-memory set is unchanged', before === after, after.split('\n').map(x => x.slice(0, 30)));
  const recency = [...busy.episodes].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 6).map(e => e.summary);
  check('X7.2', 'baseline (recency top-6) would contain zero important experiences', recency.every(x => x.startsWith('闲聊')), recency);
  const p = compilePacket(busy, at(146, 21));
  out.x7 = { packetChars: p.text.length, episodes: busy.episodes.length };
  check('X7.3', 'context packet stays bounded as history grows', p.text.length < 2600, out.x7);
  const recall = corePackSections(busy, at(146, 21), { query: ['豆花'] }).memories;
  check('X7.4', 'a cue (豆花) surfaces related non-core episodes', recall.includes('豆花'), recall.split('\n').slice(-3));
}

// ---------------------------------------------------------------- X8 long absence after day 120
{
  const later = replay(BIRTH, EPISODES, at(200, 21));
  const m = mood(later, at(200, 21));
  const stars = interestStatus(later.interests['认星星'], later);
  const rain = interestStatus(later.interests['雨声和各种细小的声音'], later);
  const starsBefore = interestStatus(full.interests['认星星'], full);
  out.x8 = { mood: m.label, valence: m.valence, baseline: m.baseline.valence, stars, starsBefore, rain, traitsUnchanged: canon(later.traits) === canon(full.traits) };
  check('X8.1', '80 days of silence: mood rests at baseline, not negative', Math.abs(m.valence - m.baseline.valence) < 0.02, out.x8);
  // v1 design change: interests are experience-indexed. v0 (calendar decay) made a returning user find
  // the character's passions "淡了" after a trip — a punishment for absence by another name.
  check('X8.2', 'v1: silence neither erases acquired interests nor innate taste', rain === '天性偏好' && stars === starsBefore, out.x8);
  check('X8.3', 'silence does not rewrite personality', out.x8.traitsUnchanged);
}

// ---------------------------------------------------------------- X9 growth summary (birth vs day 120)
{
  const b0 = birth(BIRTH);
  out.x9 = {
    traits: Object.fromEntries(Object.entries(TRAITS).map(([k, label]) => [label, { birth: b0.traits[k].value, day120: full.traits[k].value }])),
    interests: Object.fromEntries(Object.entries(full.interests).map(([k, v]) => [k, { status: interestStatus(v, full), score: interestScore(v, full), origin: v.origin }])),
    relation: full.relation, milestones: full.milestones.map(m => `${m.at.slice(0, 10)} ${m.title}`), narrative: full.narrative.map(n => n.text),
  };
  console.table(Object.entries(out.x9.traits).map(([k, v]) => ({ 特质: k, 诞生: v.birth, 第120天: v.day120 })));
  console.table(Object.entries(out.x9.interests).map(([k, v]) => ({ 兴趣: k, 状态: v.status, 来源: v.origin })));
  const changed = Object.values(out.x9.traits).filter(v => Math.abs(v.day120 - v.birth) >= 0.05).length;
  const maxD = Math.max(...Object.values(out.x9.traits).map(v => Math.abs(v.day120 - v.birth)));
  check('X9.1', 'grew: >=2 traits moved >=0.05 with recorded reasons', changed >= 2, { changed });
  check('X9.2', 'still the same character: no trait moved more than 0.2 in 120 days', maxD <= 0.2, { maxDelta: +maxD.toFixed(3) });
  out.x9_packetDay120 = compilePacket(full, at(120, 21)).text;
}

// ---------------------------------------------------------------- X10 cost
{
  const r = prng(3);
  const many = [];
  for (let i = 0; i < 5000; i++) many.push({ id: `m-${i}`, at: at(i * 0.073), summary: 'x', significance: r() * 0.6,
    emotions: [{ label: 'x', valence: r() - 0.5, intensity: 0.3, cause: 'x' }], traitEvidence: [{ trait: Object.keys(TRAITS)[i % 6], strength: (r() - 0.5), reason: 'x' }] });
  const t0 = performance.now(); const s = replay(BIRTH, many, at(366)); const t1 = performance.now();
  const t2 = performance.now(); compilePacket(s, at(366)); const t3 = performance.now();
  out.x10 = { replay5000ms: +(t1 - t0).toFixed(1), compilePacketMs: +(t3 - t2).toFixed(2) };
  check('X10.1', 'full replay of 5,000 episodes under 5 s (rebuild path, not hot path)', t1 - t0 < 5000, out.x10);
  check('X10.2', 'packet compile under 50 ms (hot path)', t3 - t2 < 50, out.x10);
}

// ---------------------------------------------------------------- X11 calibration sweep (observation)
{
  const rows = [];
  const sym = []; const r = prng(7);
  for (let d = 1; d <= 365; d++) for (const h of [12, 21]) sym.push({ id: `n-${d}-${h}`, at: at(d, h), summary: 'x',
    traitEvidence: [{ trait: Object.keys(TRAITS)[Math.floor(r() * 6)], strength: (r() - 0.5) * 0.8, reason: 'x' }] });
  const rb = prng(11); const bias = [];
  for (let d = 1; d <= 365; d++) for (const h of [12, 21]) bias.push({ id: `b-${d}-${h}`, at: at(d, h), summary: 'x',
    traitEvidence: [{ trait: 'agreeableness', strength: (rb() < 0.65 ? 1 : -1) * rb() * 0.4, reason: 'x' }] });
  for (const th of [0.8, 1.0, 1.2, 1.5, 2.0]) for (const cons of [0.6, 0.75]) {
    const rules = { ...DEFAULT_RULES, traitNetThreshold: th, traitMinConsistency: cons };
    const sc = replay(BIRTH, EPISODES, at(120, 21), rules);
    const deltas = Object.values(sc.traits).map(t => Math.abs(t.value - t.birth));
    const ns = replay(BIRTH, sym, at(366, 0), rules);
    const nb = replay(BIRTH, bias, at(366, 0), rules).traits.agreeableness;
    rows.push({ 阈值: th, 一致性: cons, 剧本变化次数: sc.traitLog.length, 剧本最大变化: +Math.max(...deltas).toFixed(3),
      对称噪声漂移: +Math.max(...Object.values(ns.traits).map(t => Math.abs(t.value - t.birth))).toFixed(3),
      偏差噪声漂移: +(nb.value - nb.birth).toFixed(3) });
  }
  out.x11_sweep = rows;
  console.table(rows);
}

const passed = checks.filter(c => c.ok).length;
console.log(`\n${passed}/${checks.length} checks passed`);
mkdirSync(join(here, 'results'), { recursive: true });
writeFileSync(join(here, 'results', 'results.json'), JSON.stringify({ node: process.version, checks, ...out }, null, 2));
writeFileSync(join(here, 'results', 'packet-day70.txt'), out.x1.packetDay70);
writeFileSync(join(here, 'results', 'packet-day120.txt'), out.x9_packetDay120);
process.exitCode = passed === checks.length ? 0 : 1;
