// EXP-1 (v2): Emotion Architecture Benchmark (Layer A Deterministic Mechanism Comparison)
// Synchronized with 05-DATA-MODEL-AND-MECHANISMS.md (§4) per Codex M-01:
//   - Smooth double-exponential baseline with domain attenuation
//   - Multiplicative multi-`resolves` attenuation (0.25^k)
//   - Work-domain attenuated-weight slot ranking (same-domain work event beats attenuated companion grief)
//   - Explicit scope note: validates deterministic projection GIVEN `resolves` edges; LLM edge accuracy is Layer B.

import { fileURLToPath } from 'node:url';
import * as claude from '../../claude-opus-5.5/experiments/character-engine.mjs';
import * as ds from '../../deepseek-v41-flash/prototype/character-engine.mjs';
import {
  at, createIdentity, project, computeMood, computeBaseline, validateEvent,
} from './engine-candidate.mjs';

export function runExp1() {
  const identity = createIdentity({ name: '小满', seed: 'exp1-xiaoman', createdAt: at(0, 21) });
  const cBirth = { name: '小满', seed: 'xiaoman-58', createdAt: at(0, 21) };

  // ---------------- Scenario 1: Crisis -> Next-Day Persistence -> Single & Multi Causal Resolution -> 72h Smoothness
  const s1Events = [
    {
      id: 'ep-reunion', at: at(31, 21), domain: 'companion', summary: '阿岚出差回来重逢', significance: 0.5, tags: ['重逢'],
      emotions: [{ level: 2, intensity: 0.6, label: '重逢的开心', cause: '阿岚出差回来了' }],
    },
    {
      id: 'ep-hosp', at: at(33, 23), domain: 'companion', summary: '阿岚的奶奶因心脏问题住院了', significance: 0.9, tags: ['奶奶', '医院'],
      emotions: [{ level: -2, intensity: 0.85, label: '担心', cause: '阿岚的奶奶住院了，阿岚很害怕' }],
    },
    {
      id: 'ep-stable', at: at(35, 22), domain: 'companion', summary: '奶奶检查稳定了', significance: 0.75, tags: ['奶奶'],
      resolves: ['ep-hosp'],
      emotions: [{ level: 1, intensity: 0.65, label: '松了口气', cause: '奶奶检查情况稳定了' }],
    },
    {
      id: 'ep-discharge', at: at(36, 10), domain: 'companion', summary: '奶奶顺利出院回家了', significance: 0.85, tags: ['奶奶'],
      resolves: ['ep-hosp'],
      emotions: [{ level: 2, intensity: 0.75, label: '释然', cause: '奶奶顺利出院回家了' }],
    },
  ];
  const s1ClaudeEvents = [
    { id: 'ep-reunion', at: at(31, 21), summary: '阿岚出差回来重逢', significance: 0.5, emotions: [{ label: '重逢的开心', valence: 0.7, intensity: 0.6, cause: '阿岚出差回来了' }] },
    { id: 'ep-hosp', at: at(33, 23), summary: '阿岚的奶奶因心脏问题住院了', significance: 0.9, emotions: [{ label: '担心', valence: -0.6, intensity: 0.8, cause: '阿岚的奶奶住院了，阿岚很害怕' }] },
    { id: 'ep-stable', at: at(35, 22), summary: '奶奶检查稳定了', significance: 0.7, emotions: [{ label: '松了口气', valence: 0.5, intensity: 0.6, cause: '奶奶检查情况稳定了' }] },
  ];

  const probeTimes = [
    { tag: 'before', iso: at(33, 20) },
    { tag: 'crisis', iso: at(33, 23.5) },
    { tag: 'nextDay', iso: at(34, 21) },
    { tag: 'resolved1', iso: at(35, 22.5) },
    { tag: 'resolved2', iso: at(36, 11) },
  ];

  const c0Probes = probeTimes.map(({ tag, iso }) => {
    const ms = Date.parse(iso);
    const recent = s1ClaudeEvents.filter((e) => ms - Date.parse(e.at) >= 0 && ms - Date.parse(e.at) <= 2 * 3600e3);
    const v = recent.length ? recent[recent.length - 1].emotions[0].valence : 0;
    return { tag, valence: v, primaryCause: recent[recent.length - 1]?.emotions[0].cause ?? '无' };
  });

  const c1Probes = probeTimes.map(({ tag, iso }) => {
    const ms = Date.parse(iso);
    let ema = 0;
    for (const e of s1ClaudeEvents) {
      if (Date.parse(e.at) <= ms) ema = +(ema * 0.65 + e.emotions[0].valence * 0.35).toFixed(4);
    }
    return { tag, valence: ema, primaryCause: '无因果记录(标量EMA)' };
  });

  const e1Probes = probeTimes.slice(0, 4).map(({ tag, iso }) => {
    const s = claude.replay(cBirth, s1ClaudeEvents.filter((e) => Date.parse(e.at) <= Date.parse(iso)), iso);
    const m = claude.mood(s, iso);
    return { tag, valence: m.valence, mood: m.label, primaryCause: m.causes[0]?.cause ?? '无' };
  });

  const e2Probes = probeTimes.map(({ tag, iso }) => {
    const s = project(identity, s1Events, { until: iso });
    const m = computeMood(s, iso, { context: 'companion' });
    const hospSlot = m.slots.find((sl) => sl.ep === 'ep-hosp');
    return { tag, valence: m.valence, mood: m.label, primaryCause: m.slots[0]?.cause ?? '无', hospResidual: hospSlot ? Math.abs(hospSlot.weight) : 0 };
  });

  // Multi-resolves multiplicative verification: 1 resolver vs 2 resolvers at same evaluation time at(36, 11)
  const wAfter1Res = Math.abs(computeMood(project(identity, s1Events.slice(0, 3), { until: at(36, 11) }), at(36, 11)).slots.find((x) => x.ep === 'ep-hosp')?.weight ?? 0);
  const wAfter2Res = Math.abs(computeMood(project(identity, s1Events.slice(0, 4), { until: at(36, 11) }), at(36, 11)).slots.find((x) => x.ep === 'ep-hosp')?.weight ?? 0);

  // 72h baseline discontinuity jump (33d 23h + 72h = 36d 23h)
  const e1Before72 = claude.baseline(claude.replay(cBirth, s1ClaudeEvents.slice(0, 2), at(36, 22.9)), at(36, 22.9)).valence;
  const e1After72 = claude.baseline(claude.replay(cBirth, s1ClaudeEvents.slice(0, 2), at(36, 23.1)), at(36, 23.1)).valence;
  const e1Jump72h = +Math.abs(e1After72 - e1Before72).toFixed(4);

  const e2State2 = project(identity, s1Events.slice(0, 2), { until: at(36, 23.1) });
  const e2Before72 = computeBaseline(e2State2, at(36, 22.9)).valence;
  const e2After72 = computeBaseline(e2State2, at(36, 23.1)).valence;
  const e2Jump72h = +Math.abs(e2After72 - e2Before72).toFixed(4);

  // ---------------- Scenario 2: High-Conflict 30-Day Cold-Out (Relation Tension Decay)
  const T0Date = new Date('2027-01-01T00:00:00+08:00');
  const dsChar = ds.createCharacter({ name: '小满', now: T0Date });
  ds.addEpisode(dsChar, {
    kind: 'conflict', title: '激烈争吵', summary: '发生严重争吵', facts: ['争吵'],
    appraisal: { relevance: 1, congruence: -0.9, agency: 'user', certainty: 0.9, novelty: 0.2, control: 0.3, norm: -0.8, relationship_relevance: 1 },
    significance: 5, evidence: [{ session_id: 's1', event_seq: 1, quote: '争吵' }],
  }, new Date(T0Date.getTime() + 1 * 86_400_000));
  const dsTensionStart = dsChar.relationship.tension;
  ds.decay(dsChar, new Date(T0Date.getTime() + 31 * 86_400_000));
  const dsTensionAfter30d = dsChar.relationship.tension;

  const s2Events = [{
    id: 'ep-conf', at: at(1, 20), kind: 'conflict', summary: '发生严重争吵', significance: 0.85,
    emotions: [{ level: -2, intensity: 0.9, label: '受伤', cause: '激烈争吵时被说伤人的话' }],
  }];
  const e2ConfStart = project(identity, s2Events, { until: at(1, 21) }).relationship.notes.tension;
  const e2Conf30d = project(identity, s2Events, { until: at(31, 21) }).relationship.notes.tension;

  // ---------------- Scenario 3: 10 Trivial Positive Pings Attempting to Drown Major Grief
  const s3TrivialE2 = [];
  const s3TrivialE1 = [];
  const griefAt = at(10, 12);
  s3TrivialE2.push({
    id: 'ep-grief', at: griefAt, domain: 'companion', summary: '重要亲人突遇意外，阿岚崩溃大哭', significance: 0.9, tags: ['家人'],
    emotions: [{ level: -2, intensity: 0.9, label: '难过', cause: '阿岚家里突遇变故很难过' }],
  });
  s3TrivialE1.push({
    id: 'ep-grief', at: griefAt, summary: '重要亲人突遇意外，阿岚崩溃大哭', significance: 0.9,
    emotions: [{ label: '难过', valence: -0.85, intensity: 0.9, cause: '阿岚家里突遇变故很难过' }],
  });
  for (let i = 1; i <= 10; i++) {
    const ts = at(10, 12 + i * 0.5);
    s3TrivialE2.push({
      id: `ping-${i}`, at: ts, domain: 'companion', summary: `闲聊表情包${i}`, significance: 0.1, chitchat: true,
      emotions: [{ level: 1, intensity: 0.45, label: '开心', cause: `随口闲聊${i}` }],
    });
    s3TrivialE1.push({
      id: `ping-${i}`, at: ts, summary: `闲聊表情包${i}`, significance: 0.1,
      emotions: [{ label: '开心', valence: 0.45, intensity: 0.45, cause: `随口闲聊${i}` }],
    });
  }
  const probeS3 = at(10, 18);
  const e1Drown = claude.mood(claude.replay(cBirth, s3TrivialE1, probeS3), probeS3);
  const e2Drown = computeMood(project(identity, s3TrivialE2, { until: probeS3 }), probeS3);
  let c1DrownVal = 0;
  for (const e of s3TrivialE1) c1DrownVal = +(c1DrownVal * 0.65 + e.emotions[0].valence * 0.35).toFixed(4);

  // ---------------- Scenario 4: Cross-Day Work-Urgent Spillover + Same-Domain Work Ranking (M-01) + Label Consistency
  const s4Events = [
    s3TrivialE2[0], // companion grief at day 10 12:00 (-0.85, sig=0.9)
    {
      id: 'ep-work-bug', at: at(11, 9), domain: 'work', summary: '上线前遇到关键构建失败需要排障', significance: 0.6, tags: ['构建'],
      emotions: [{ level: -1, intensity: 0.65, label: '担心', cause: '上线构建失败待排障' }],
    },
  ];
  const s4OnlyComp = project(identity, s3TrivialE2.slice(0, 1), { until: at(11, 10) });
  const e2CasualNextDay = computeMood(s4OnlyComp, at(11, 10), { context: 'companion' });
  const e2WorkNextDay = computeMood(s4OnlyComp, at(11, 10), { context: 'work' });
  const e1WorkNextDay = claude.mood(claude.replay(cBirth, s3TrivialE1.slice(0, 1), at(11, 10)), at(11, 10));

  // Same-domain work event vs attenuated companion grief
  const s4MixedState = project(identity, s4Events, { until: at(11, 10) });
  const workCtxMood = computeMood(s4MixedState, at(11, 10), { context: 'work' });
  const compCtxMood = computeMood(s4MixedState, at(11, 10), { context: 'companion' });
  // Also verify baseline itself attenuates cross-domain companion sadness in work context
  const baseCompDay14 = computeBaseline(project(identity, s3TrivialE2.slice(0, 1), { until: at(14, 12) }), at(14, 12), { context: 'companion' }).valence;
  const baseWorkDay14 = computeBaseline(project(identity, s3TrivialE2.slice(0, 1), { until: at(14, 12) }), at(14, 12), { context: 'work' }).valence;

  const dsMismatchEp = ds.addEpisode(ds.createCharacter({ name: '小满', now: T0Date }), {
    kind: 'discovery', title: '发现旧书店永久倒闭', summary: '得知珍视的旧书店彻底关门了', facts: ['倒闭'],
    appraisal: { relevance: 0.9, congruence: -0.9, agency: 'circumstance', certainty: 1, novelty: 0.8, control: 0.1, norm: 0, relationship_relevance: 0.6 },
    significance: 5, evidence: [{ session_id: 's', event_seq: 1, quote: '倒闭了' }],
  }, new Date(T0Date.getTime() + 86_400_000));

  let e2RejectedMismatch = false;
  try {
    validateEvent({
      id: 'bad-label', at: at(1, 20), summary: '悲痛发现',
      emotions: [{ level: -2, intensity: 0.9, label: '好奇', cause: '得知旧书店永久倒闭' }],
    });
  } catch (err) {
    e2RejectedMismatch = err.code === 'LABEL_VALENCE_MISMATCH';
  }

  const checks = [
    {
      id: 'E1.1', name: 'Next-day crisis persistence (E2 persists while C0 resets to 0)',
      ok: c0Probes[2].valence === 0 && e2Probes[2].valence < e2Probes[0].valence - 0.15 && e2Probes[2].primaryCause.includes('奶奶'),
      detail: { c0NextDay: c0Probes[2].valence, e2NextDay: e2Probes[2].valence, e2Cause: e2Probes[2].primaryCause },
    },
    {
      id: 'E1.2', name: 'Causal resolution flips primary cause in 1 step given resolves edge (vs E1 Claude stuck)',
      ok: e2Probes[3].primaryCause.includes('稳定') && e1Probes[3].primaryCause.includes('住院'),
      detail: { e1CauseAfterRelief: e1Probes[3].primaryCause, e2CauseAfterRelief: e2Probes[3].primaryCause },
    },
    {
      id: 'E1.3', name: 'Smooth double-exp baseline kernel eliminates 72h step jump (<0.001 vs E1 0.053)',
      ok: e2Jump72h < 0.001 && e1Jump72h > 0.01,
      detail: { e1Jump72h, e2Jump72h },
    },
    {
      id: 'E1.4', name: 'Conflict relationship tension decays over 30d cold-out (vs DeepSeek frozen)',
      ok: e2Conf30d < e2ConfStart * 0.3 && dsTensionAfter30d === dsTensionStart,
      detail: { dsStart: dsTensionStart, dsAfter30d: dsTensionAfter30d, e2Start: e2ConfStart, e2After30d: e2Conf30d },
    },
    {
      id: 'E1.5', name: '10 trivial positive pings cannot drown/invert major active grief (E2 stays negative)',
      ok: e2Drown.valence < -0.1 && e2Drown.slots.some((s) => s.ep === 'ep-grief') && e1Drown.valence > 0.1 && c1DrownVal > 0.3,
      detail: { c1Valence: c1DrownVal, e1Valence: e1Drown.valence, e2Valence: e2Drown.valence, e2TopCause: e2Drown.slots[0]?.cause },
    },
    {
      id: 'E1.6', name: 'Dual-layer work attenuation dampens both mood & baseline without erasing companion continuity',
      ok: Math.abs(e2WorkNextDay.valence - e2WorkNextDay.baseline.valence) < 0.12 && e2CasualNextDay.valence < -0.2 && baseWorkDay14 > baseCompDay14,
      detail: {
        e1NoDomainValence: e1WorkNextDay.valence,
        e2WorkValence: e2WorkNextDay.valence,
        e2WorkLabel: e2WorkNextDay.label,
        e2CasualValence: e2CasualNextDay.valence,
        baseCompDay14,
        baseWorkDay14,
      },
    },
    {
      id: 'E1.7', name: 'Label-valence consistency guard rejects traumatic->positive mismatch (DeepSeek yields 好奇)',
      ok: e2RejectedMismatch && dsMismatchEp.affect.label === '好奇',
      detail: { deepseekTraumaticDiscoveryLabel: dsMismatchEp.affect.label, candidateRejectedMismatch: e2RejectedMismatch },
    },
    {
      id: 'E1.8', name: 'M-01 alignment: multi-resolves multiply (0.25^2) & work context ranks same-domain work event first',
      ok: wAfter2Res < wAfter1Res && workCtxMood.slots[0]?.ep === 'ep-work-bug' && compCtxMood.slots[0]?.ep === 'ep-grief',
      detail: {
        hospWeight1Resolver: wAfter1Res,
        hospWeight2Resolvers: wAfter2Res,
        workPrimaryEp: workCtxMood.slots[0]?.ep,
        companionPrimaryEp: compCtxMood.slots[0]?.ep,
      },
    },
  ];

  return {
    experiment: 'EXP-1',
    layer: 'Layer A (Deterministic Emotion Projection — Given Explicit Edges)',
    notVerifiedHere: 'LLM accuracy in extracting `resolves[]` edges, naturalness of emotional expression, and A2-vs-A1 human preference require Layer B/C.',
    checks,
    passed: checks.filter((c) => c.ok).length,
    total: checks.length,
    summary: {
      scenario1_resolution: {
        c0: c0Probes[3],
        c1: c1Probes[3],
        e1_claude: e1Probes[3],
        e2_candidate: { valence: e2Probes[3].valence, mood: e2Probes[3].mood, primaryCause: e2Probes[3].primaryCause },
      },
      multiResolvesAttenuation: { after1Resolver: wAfter1Res, after2Resolvers: wAfter2Res },
      baselineJump72h: { e1_claude: e1Jump72h, e2_candidate: e2Jump72h },
      tensionColdOut30d: { deepseek: [dsTensionStart, dsTensionAfter30d], e2_candidate: [e2ConfStart, e2Conf30d] },
      drowningBy10TrivialPings: { c1_ema: c1DrownVal, e1_claude: e1Drown.valence, e2_candidate: e2Drown.valence },
      workSpillover: {
        e1_claude: e1WorkNextDay.valence,
        e2_work: e2WorkNextDay.valence,
        e2_casual: e2CasualNextDay.valence,
        workPrimaryEp: workCtxMood.slots[0]?.ep,
        companionPrimaryEp: compCtxMood.slots[0]?.ep,
      },
      traumaticDiscoveryLabel: { deepseek: dsMismatchEp.affect.label, candidateGuardRejected: e2RejectedMismatch },
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const res = runExp1();
  console.log(JSON.stringify(res, null, 2));
  process.exitCode = res.passed === res.total ? 0 : 1;
}
