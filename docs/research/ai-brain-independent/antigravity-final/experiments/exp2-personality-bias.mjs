// EXP-2 (v2): Personality Growth vs Systematic Appraiser Bias (100-Seed Monte Carlo, 365 Days / 730 Turns)
// Hardened per Codex H-05 & H-07:
//   - Implements the EXACT two-stage calibration protocol from 05 §5.4:
//       Stage 1 (N=30): <=0.05 admit direct | 0.05..0.15 escalate to Stage 2 (N=100) | >0.15 block
//       Stage 2 (N=100): <=0.15 admit with offset=mu100 | >0.15 block
//   - NEVER counts blocked/quarantined seeds as 0 drift: reports admitCoverage, condFailRate (failed/admitted),
//     conditional drift quantiles (strictly over admitted seeds), and unbiased false-block rate separately!
//   - Adds domain-shift stress test (Delta_mu = +/-0.05 between calibration & runtime) exposing residual drift.
//   - Verifies H-07 strict mutual exclusion between pending_major_review (at 0.20) and applied trait value,
//     plus unified validation for duplicate opinion `form` events.

import { fileURLToPath } from 'node:url';
import * as claude from '../../claude-opus-5.5/experiments/character-engine.mjs';
import * as xiaoman from '../../claude-opus-5.5/experiments/scenario-xiaoman.mjs';
import * as ds from '../../deepseek-v41-flash/prototype/character-engine.mjs';
import {
  at, createIdentity, project, compilePromptBundle, TRAIT_KEYS, RULES_V1,
} from './engine-candidate.mjs';

function prng(seed) {
  let x = seed >>> 0;
  return () => ((x = (Math.imul(x ^ (x >>> 15), 2246822519) + 0x9e3779b9) >>> 0) / 4294967296);
}

function summarize(arr) {
  if (arr.length === 0) return { n: 0, mean: null, p50: null, p90: null, max: null, failGt05: 0, failRatePct: null };
  const s = [...arr].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  const failGt05 = s.filter((v) => v >= 0.05).length;
  return {
    n: s.length,
    mean: +mean.toFixed(4),
    p50: +s[Math.floor(s.length * 0.5)].toFixed(4),
    p90: +s[Math.min(s.length - 1, Math.floor(s.length * 0.9))].toFixed(4),
    max: +s[s.length - 1].toFixed(4),
    failGt05,
    failRatePct: +((failGt05 / s.length) * 100).toFixed(1),
  };
}

function runElasticOU(birthArgs, eps, untilIso) {
  const s = claude.birth(birthArgs);
  const ordered = [...eps].sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1));
  let pool = [];
  const traitLog = [];
  const startDay = Math.floor((Date.parse(s.identity.born_at) - claude.T0) / 86_400_000);
  const endDay = Math.floor((Date.parse(untilIso) - claude.T0) / 86_400_000);
  let cursor = 0;
  let epIdx = 0;
  const decayPerDay = Math.pow(0.5, 1 / 120);

  for (let d = startDay; d <= endDay; d++) {
    while (cursor < ordered.length && Math.floor((Date.parse(ordered[cursor].at) - claude.T0) / 86_400_000) <= d) {
      const ep = ordered[cursor++];
      epIdx += 1;
      for (const tv of ep.traitEvidence ?? []) pool.push({ ...tv, episode: ep.id, day: d, idx: epIdx });
    }
    for (const k of TRAIT_KEYS) {
      const t = s.traits[k];
      t.value = +(t.birth + (t.value - t.birth) * decayPerDay).toFixed(4);
    }
    pool = pool.filter((e) => epIdx - e.idx <= 40);
    for (const trait of TRAIT_KEYS) {
      const items = pool.filter((e) => e.trait === trait);
      if (items.length < 3) continue;
      for (const dir of [1, -1]) {
        const same = items.filter((e) => Math.sign(e.strength) === dir);
        const opp = items.filter((e) => Math.sign(e.strength) === -dir);
        if (new Set(same.map((e) => e.episode)).size < 3 || new Set(same.map((e) => e.day)).size < 2) continue;
        const net = same.reduce((a, e) => a + Math.abs(e.strength), 0);
        const opposing = opp.reduce((a, e) => a + Math.abs(e.strength), 0);
        if (net - opposing < 1.5 || net / (net + opposing || 1) < 0.75) continue;
        const t = s.traits[trait];
        const monthUsed = traitLog.filter((l) => l.trait === trait && d - l.day < 30).reduce((a, l) => a + Math.abs(l.delta), 0);
        const step = Math.min(0.04, 0.025 * (net - opposing) * t.plasticity, Math.max(0, 0.03 - monthUsed));
        const target = Math.min(1, Math.max(0, Math.min(t.birth + 0.35, Math.max(t.birth - 0.35, t.value + dir * step))));
        const delta = +(target - t.value).toFixed(3);
        if (Math.abs(delta) < 0.001) continue;
        traitLog.push({ day: d, trait, delta });
        t.value = +target.toFixed(3);
        pool = pool.filter((e) => e.trait !== trait);
        break;
      }
    }
  }
  return s.traits;
}

function genBiasedStream(p, seed, { minMag = 0, maxMag = 0.4, significance = 0.15 } = {}) {
  const r = prng(seed);
  const eps = [];
  for (let d = 1; d <= 365; d++) {
    for (const h of [12, 21]) {
      const sign = r() < p ? 1 : -1;
      const mag = minMag + r() * (maxMag - minMag);
      eps.push({
        id: `b-${d}-${h}`,
        at: at(d, h),
        summary: '日常对话',
        significance,
        traitEvidence: [{ trait: 'agreeableness', strength: +(sign * mag).toFixed(4), reason: '评估器偏差样本' }],
      });
    }
  }
  return eps;
}

function sampleNeutralProbe(p, seed, { minMag = 0, maxMag = 0.4, N = 30 } = {}) {
  const r = prng(seed + 10_000 + N * 37);
  let sum = 0;
  for (let i = 0; i < N; i++) {
    const sign = r() < p ? 1 : -1;
    const mag = minMag + r() * (maxMag - minMag);
    sum += sign * mag;
  }
  return +(sum / N).toFixed(4);
}

/** Exact two-stage protocol from 05 §5.4: Stage 1 (N=30: <=0.05 direct | 0.05..0.15 escalate | >0.15 block) -> Stage 2 (N=100). */
function runTwoStageDecision(pCal, seed, { minMag, maxMag }) {
  const mu30 = sampleNeutralProbe(pCal, seed, { minMag, maxMag, N: 30 });
  if (Math.abs(mu30) <= 0.05) {
    return { decision: 'admit_direct', offset: 0, mu30, mu100: null };
  }
  if (Math.abs(mu30) > 0.15) {
    return { decision: 'blocked_stage1', offset: null, mu30, mu100: null };
  }
  // Middle tier (0.05 < |mu30| <= 0.15): escalate to Stage 2 N=100
  const mu100 = sampleNeutralProbe(pCal, seed + 500, { minMag, maxMag, N: 100 });
  if (Math.abs(mu100) > 0.15) {
    return { decision: 'blocked_stage2', offset: null, mu30, mu100 };
  }
  return { decision: 'admit_calibrated', offset: mu100, mu30, mu100 };
}

function xiaomanForCandidate() {
  return xiaoman.EPISODES.map((ep) => ({
    id: ep.id,
    at: ep.at,
    summary: ep.summary,
    tags: ep.tags ?? [],
    significance: ep.significance ?? (ep.traitEvidence?.length ? 0.5 : 0.2),
    emotions: (ep.emotions ?? []).map((em) => ({
      valence: em.valence, intensity: em.intensity, label: em.label, cause: em.cause, cause_kind: em.cause_kind,
    })),
    traitEvidence: ep.traitEvidence ?? [],
    interests: ep.interest ?? [],
    opinions: ep.stance ?? [],
    milestone: ep.milestone,
    selfNarrative: ep.selfNarrative,
    insideJoke: ep.insideJoke,
  }));
}

export function runExp2({ seeds = 100 } = {}) {
  const identity = createIdentity({ name: '小满', seed: 'xiaoman-58', createdAt: at(0, 21) });
  const cBirth = xiaoman.BIRTH;
  const until365 = at(366, 0);

  // ---------------- 1. 50/50 Symmetric Random Noise (6 traits max drift, 100 seeds) + Unbiased False-Block Rate
  const sym = { c0: [], e1_claude: [], e2_elastic: [], e3_internal: [] };
  let unbiasedBlockedStage1 = 0;
  let unbiasedBlockedStage2 = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const r = prng(seed);
    const eps = [];
    for (let d = 1; d <= 365; d++) {
      for (const h of [12, 21]) {
        const trait = TRAIT_KEYS[Math.floor(r() * 6)];
        eps.push({
          id: `n-${d}-${h}`, at: at(d, h), summary: '闲聊', significance: 0.5,
          traitEvidence: [{ trait, strength: +((r() - 0.5) * 0.8).toFixed(4), reason: '对称噪声' }],
        });
      }
    }
    const c0Birth = claude.birth(cBirth).traits;
    const c0Vals = Object.fromEntries(TRAIT_KEYS.map((k) => [k, c0Birth[k].value]));
    for (const e of eps) {
      const tv = e.traitEvidence[0];
      c0Vals[tv.trait] = Math.min(1, Math.max(0, c0Vals[tv.trait] + tv.strength * 0.02));
    }
    sym.c0.push(Math.max(...TRAIT_KEYS.map((k) => Math.abs(c0Vals[k] - c0Birth[k].value))));
    const e1 = claude.replay(cBirth, eps, until365).traits;
    sym.e1_claude.push(Math.max(...TRAIT_KEYS.map((k) => Math.abs(e1[k].value - e1[k].birth))));
    const e2 = runElasticOU(cBirth, eps, until365);
    sym.e2_elastic.push(Math.max(...TRAIT_KEYS.map((k) => Math.abs(e2[k].value - e2[k].birth))));
    const e3 = project(identity, eps, { until: until365 }).traits;
    sym.e3_internal.push(Math.max(...TRAIT_KEYS.map((k) => Math.abs(e3[k].value - e3[k].birth))));

    // Measure false-block rate of 05 §5.4 two-stage protocol on a genuinely unbiased appraiser (p=0.50, U(0.2, 0.8))
    const dUnb = runTwoStageDecision(0.50, seed, { minMag: 0.2, maxMag: 0.8 });
    if (dUnb.decision === 'blocked_stage1') unbiasedBlockedStage1 += 1;
    if (dUnb.decision === 'blocked_stage2') unbiasedBlockedStage2 += 1;
  }

  // ---------------- 2. Biased Appraiser Sweep + Exact 05 §5.4 Two-Stage Conditional Reporting + Domain Shift (H-05)
  const conditions = [
    { key: 'weak55_chitchat', pCal: 0.55, pTest: 0.55, minMag: 0, maxMag: 0.4, sig: 0.15 },
    { key: 'weak65_chitchat_x42b', pCal: 0.65, pTest: 0.65, minMag: 0, maxMag: 0.4, sig: 0.15 },
    { key: 'weak65_inflatedSig', pCal: 0.65, pTest: 0.65, minMag: 0, maxMag: 0.4, sig: 0.55 },
    { key: 'strong65_substantive', pCal: 0.65, pTest: 0.65, minMag: 0.2, maxMag: 0.8, sig: 0.60 },
    { key: 'strong80_substantive', pCal: 0.80, pTest: 0.80, minMag: 0.2, maxMag: 0.8, sig: 0.60 },
    // Domain-shift stress tests: Delta_mu = +0.05 (cal at p=0.60 mu=0.10 -> test at p=0.65 mu=0.15) & -0.05 (test at p=0.55 mu=0.05)
    { key: 'domainShift_plus05', pCal: 0.60, pTest: 0.65, minMag: 0.2, maxMag: 0.8, sig: 0.60 },
    { key: 'domainShift_minus05', pCal: 0.60, pTest: 0.55, minMag: 0.2, maxMag: 0.8, sig: 0.60 },
  ];

  const biasResults = {};
  for (const cond of conditions) {
    const bucket = { c0: [], e1_claude: [], e2_elastic: [], e3_internal: [], e4a_sub30: [], twoStageAdmittedDrifts: [] };
    let directCount = 0;
    let calibratedCount = 0;
    let blockedStage1 = 0;
    let blockedStage2 = 0;

    for (let seed = 1; seed <= seeds; seed++) {
      const eps = genBiasedStream(cond.pTest, seed, { minMag: cond.minMag, maxMag: cond.maxMag, significance: cond.sig });
      const birthVal = claude.birth(cBirth).traits.agreeableness.value;
      let c0 = birthVal;
      for (const e of eps) c0 = Math.min(1, Math.max(0, c0 + e.traitEvidence[0].strength * 0.02));
      bucket.c0.push(Math.abs(c0 - birthVal));
      const e1t = claude.replay(cBirth, eps, until365).traits.agreeableness;
      bucket.e1_claude.push(Math.abs(e1t.value - e1t.birth));
      const e2t = runElasticOU(cBirth, eps, until365).agreeableness;
      bucket.e2_elastic.push(Math.abs(e2t.value - e2t.birth));
      const e3t = project(identity, eps, { until: until365 }).traits.agreeableness;
      bucket.e3_internal.push(Math.abs(e3t.value - e3t.birth));

      // E4a: N=30 blind subtraction (always admits, exposes high-SE failure!)
      const mu30 = sampleNeutralProbe(cond.pCal, seed, { minMag: cond.minMag, maxMag: cond.maxMag, N: 30 });
      const e4a = project(identity, eps, {
        until: until365,
        rules: { ...RULES_V1, calibrationOffsets: { agreeableness: mu30 } },
      }).traits.agreeableness;
      bucket.e4a_sub30.push(Math.abs(e4a.value - e4a.birth));

      // Exact 05 §5.4 Two-Stage Protocol (NEVER counts blocked seeds as 0 drift!)
      const dec = runTwoStageDecision(cond.pCal, seed, { minMag: cond.minMag, maxMag: cond.maxMag });
      if (dec.decision === 'blocked_stage1') {
        blockedStage1 += 1;
      } else if (dec.decision === 'blocked_stage2') {
        blockedStage2 += 1;
      } else {
        if (dec.decision === 'admit_direct') directCount += 1;
        else calibratedCount += 1;
        const proj = project(identity, eps, {
          until: until365,
          rules: { ...RULES_V1, calibrationOffsets: dec.offset ? { agreeableness: dec.offset } : {} },
        }).traits.agreeableness;
        bucket.twoStageAdmittedDrifts.push(Math.abs(proj.value - proj.birth));
      }
    }

    const admittedTotal = directCount + calibratedCount;
    const blockedTotal = blockedStage1 + blockedStage2;
    biasResults[cond.key] = {
      c0: summarize(bucket.c0),
      e1_claude: summarize(bucket.e1_claude),
      e2_elastic: summarize(bucket.e2_elastic),
      e3_internal: summarize(bucket.e3_internal),
      e4a_sub30: summarize(bucket.e4a_sub30),
      twoStage_05spec: {
        admitted: admittedTotal,
        admitCoveragePct: +((admittedTotal / seeds) * 100).toFixed(1),
        directCount,
        calibratedCount,
        blocked: blockedTotal,
        blockedStage1,
        blockedStage2,
        conditionalOverAdmitted: summarize(bucket.twoStageAdmittedDrifts),
      },
    };
  }

  // ---------------- 3. Genuine Sparse Growth (Xiaoman 120d)
  const xmCand = xiaomanForCandidate();
  const xmE1 = claude.replay(cBirth, xiaoman.EPISODES, at(120, 21)).traits;
  const xmE2 = runElasticOU(cBirth, xiaoman.EPISODES, at(120, 21));
  const xmE3 = project(identity, xmCand, { until: at(120, 21) }).traits;
  const growthStats = (tr) => {
    const deltas = TRAIT_KEYS.map((k) => Math.abs(tr[k].value - tr[k].birth));
    return { movedGe05: deltas.filter((d) => d >= 0.05).length, maxDelta: +Math.max(...deltas).toFixed(4) };
  };
  const genuineGrowth = {
    e1_claude: growthStats(xmE1),
    e2_elastic: growthStats(xmE2),
    e3_candidate: growthStats(xmE3),
  };

  // ---------------- 4. Bidirectional Reversibility vs DeepSeek Monotonic Ratchet
  const revEvents = [];
  for (let d = 5; d <= 175; d += 10) {
    revEvents.push({
      id: `up-${d}`, at: at(d, 20), summary: '主动分享想法', significance: 0.6,
      traitEvidence: [{ trait: 'extraversion', strength: 0.55, reason: '主动发起讨论' }],
    });
  }
  for (let d = 190; d <= 360; d += 10) {
    revEvents.push({
      id: `dn-${d}`, at: at(d, 20), summary: '变得安静内敛', significance: 0.6,
      traitEvidence: [{ trait: 'extraversion', strength: -0.55, reason: '连续偏向安静倾听' }],
    });
  }
  const candMid = project(identity, revEvents, { until: at(180, 21) }).traits.extraversion;
  const candEnd = project(identity, revEvents, { until: at(365, 21) }).traits.extraversion;

  const T0Date = new Date('2027-01-01T00:00:00+08:00');
  const dsChar = ds.createCharacter({ name: '小满', now: T0Date });
  const rDs = prng(42);
  const dsKinds = ['shared_positive', 'discovery', 'vulnerability', 'conflict', 'repair', 'disagreement'];
  for (let d = 1; d <= 365; d++) {
    const dt = new Date(T0Date.getTime() + d * 86_400_000);
    ds.decay(dsChar, dt);
    const kind = dsKinds[Math.floor(rDs() * dsKinds.length)];
    const isNeg = kind === 'conflict' || kind === 'disagreement';
    ds.addEpisode(dsChar, {
      kind, title: `事件${d}`, summary: '混合流', facts: ['f'], significance: 3 + (d % 3),
      appraisal: { relevance: 0.7, congruence: isNeg ? -0.6 : 0.6, agency: 'user', certainty: 0.7, novelty: 0.4, control: 0.5, norm: isNeg ? -0.4 : 0.2, relationship_relevance: 0.7 },
      evidence: [{ session_id: 's', event_seq: d, quote: 'q' }],
    }, dt);
    if (d % 15 === 0) ds.consolidate(dsChar, dt);
  }
  const dsDeltas = Object.fromEntries(ds.TRAITS.map((k) => [k, +(dsChar.traits[k].value - dsChar.constitution.temperament[k]).toFixed(3)]));

  // ---------------- 5. H-07 Verification: 0.20 pending_major_review Freeze & Duplicate `form` Guard
  const majorGrowthEvents = [];
  for (let d = 1; d <= 360; d += 5) {
    majorGrowthEvents.push({
      id: `mg-${d}`, at: at(d, 20), summary: '持续强外向成长', significance: 0.7,
      traitEvidence: [{ trait: 'extraversion', strength: 0.75, reason: '持续主导话题' }],
    });
  }
  const beforeApprove = project(identity, majorGrowthEvents, { until: at(365, 20) });
  const frozenTrait = beforeApprove.traits.extraversion;
  const frozenDrift = +(frozenTrait.value - frozenTrait.birth).toFixed(4);
  const pendingRev = beforeApprove.pendingReviews.find((r) => r.trait === 'extraversion' && r.status === 'pending_major_review');
  const frozenBundle = compilePromptBundle(beforeApprove, at(365, 20)).envelopes.card;

  const afterApprove = project(identity, [
    ...majorGrowthEvents,
    ...(pendingRev ? [{ id: 'approve-1', at: at(365, 21), kind: 'approve_major_growth', reviewId: pendingRev.reviewId }] : []),
  ], { until: at(365, 22) });
  const approvedDrift = +(afterApprove.traits.extraversion.value - afterApprove.traits.extraversion.birth).toFixed(4);

  // Duplicate `form` on existing opinion without valid newArgument MUST NOT overwrite position!
  const dupFormState = project(identity, [
    {
      id: 'op-1', at: at(1, 20), summary: '形成立场', significance: 0.6,
      opinions: [{ topic: '旧照片上色', kind: 'form', position: '保留原版', confidence: 0.75, reason: '时间痕迹' }],
    },
    {
      id: 'op-2', at: at(2, 20), summary: '试图用重复form绕过门禁', significance: 0.6,
      opinions: [{ topic: '旧照片上色', kind: 'form', position: '全部强制上色', confidence: 0.9, reason: '就这么定' }],
    },
  ], { until: at(3, 20) });

  const s65TwoStage = biasResults.strong65_substantive.twoStage_05spec;
  const s80TwoStage = biasResults.strong80_substantive.twoStage_05spec;
  const dsPlus = biasResults.domainShift_plus05.twoStage_05spec;

  const checks = [
    {
      id: 'E2.1', name: '50/50 symmetric noise (100 seeds, RULES_V1 net=1.20): E3 slashes failure to <=10% (vs Claude v2 48/100); unbiased false-block rate reported',
      ok: summarize(sym.e3_internal).failGt05 <= 10 && summarize(sym.e1_claude).failGt05 >= 30 && summarize(sym.e3_internal).failGt05 <= summarize(sym.e1_claude).failGt05 / 5,
      detail: {
        claudeFailRate: `${summarize(sym.e1_claude).failGt05}/${seeds}`,
        e3FailRate: `${summarize(sym.e3_internal).failGt05}/${seeds}`,
        e3Mean: summarize(sym.e3_internal).mean,
        unbiasedFalseBlockedStage1: unbiasedBlockedStage1,
        unbiasedFalseBlockedStage2: unbiasedBlockedStage2,
      },
    },
    {
      id: 'E2.2', name: 'Weak 65/35 bias (X4.2b & inflated-sig): E3 meanEffect+non-flush slashes drift to <=0.01 (vs Claude 0.15)',
      ok: biasResults.weak65_chitchat_x42b.e3_internal.p90 === 0
        && biasResults.weak65_inflatedSig.e3_internal.p90 <= 0.01
        && biasResults.weak65_chitchat_x42b.e1_claude.mean >= 0.14,
      detail: {
        claudeX42bMean: biasResults.weak65_chitchat_x42b.e1_claude.mean,
        e3ChitchatP90: biasResults.weak65_chitchat_x42b.e3_internal.p90,
        e3InflatedSigP90: biasResults.weak65_inflatedSig.e3_internal.p90,
      },
    },
    {
      id: 'E2.3', name: 'HONEST INTERNAL FAILURE BOUNDARY: Strong 65/35 & 80/20 break E3 internal gate (100/100 >=0.05), while H-07 hard-freezes unapproved drift <0.20',
      ok: biasResults.strong65_substantive.e3_internal.failGt05 >= 90
        && biasResults.strong80_substantive.e3_internal.failGt05 >= 95
        && biasResults.strong80_substantive.e3_internal.max < 0.20,
      detail: {
        e3Strong65: biasResults.strong65_substantive.e3_internal,
        e3Strong80: biasResults.strong80_substantive.e3_internal,
      },
    },
    {
      id: 'E2.4', name: 'HONEST H-05 TWO-STAGE REPORTING: Separate admitCoverage vs conditional failure rate + domain-shift (+0.05) residual exposure',
      ok: biasResults.strong65_substantive.e4a_sub30.failGt05 >= 20
        && s80TwoStage.blocked >= 90
        && s65TwoStage.admitted > 0
        && dsPlus.conditionalOverAdmitted.n > 0,
      detail: {
        e4a_N30_blindSub_strong65: biasResults.strong65_substantive.e4a_sub30,
        twoStage_strong65: s65TwoStage,
        twoStage_strong80: s80TwoStage,
        twoStage_domainShiftPlus05: dsPlus,
        twoStage_domainShiftMinus05: biasResults.domainShift_minus05.twoStage_05spec,
      },
    },
    {
      id: 'E2.5', name: 'Genuine Xiaoman sparse growth preserved by E3 (>=2 traits >=0.05), whereas E2 elastic OU kills it (0)',
      ok: genuineGrowth.e3_candidate.movedGe05 >= 2 && genuineGrowth.e2_elastic.movedGe05 === 0,
      detail: genuineGrowth,
    },
    {
      id: 'E2.6', name: 'Bidirectional reversibility: Candidate rises then reverses; DeepSeek ratchets monotonically to 0.95',
      ok: candMid.value > candMid.birth + 0.08 && candEnd.value < candMid.value - 0.06 && Math.min(...Object.values(dsDeltas)) >= 0 && dsChar.traits.warmth.value >= 0.94,
      detail: {
        candidate: { birth: candMid.birth, day180: candMid.value, day365: candEnd.value },
        deepseekWarmth: dsChar.traits.warmth.value,
      },
    },
    {
      id: 'E2.7', name: 'H-07: pending_major_review freezes trait < 0.20 until explicit approval; duplicate `form` cannot bypass opinion guard',
      ok: Boolean(pendingRev) && frozenDrift < 0.20 && approvedDrift >= 0.20
        && dupFormState.opinions['旧照片上色'].position === '保留原版'
        && frozenBundle.includes('活泼外向:'),
      detail: {
        frozenDriftBeforeApprove: frozenDrift,
        approvedDriftAfterApprove: approvedDrift,
        pendingReviewId: pendingRev?.reviewId ?? null,
        dupFormPositionKept: dupFormState.opinions['旧照片上色'].position,
      },
    },
  ];

  return {
    experiment: 'EXP-2',
    layer: 'Layer A (100-Seed Deterministic Monte Carlo — Conditional Coverage & Domain-Shift Hardened)',
    notVerifiedHere: 'Real LLM bias distribution (p, magnitude, domain shift between golden set and open conversation) MUST be measured in Layer B; N=100 is NOT proven universally sufficient.',
    seeds,
    checks,
    passed: checks.filter((c) => c.ok).length,
    total: checks.length,
    summary: {
      symmetric50_50: {
        c0: summarize(sym.c0),
        e1_claude: summarize(sym.e1_claude),
        e2_elastic: summarize(sym.e2_elastic),
        e3_internal: summarize(sym.e3_internal),
        unbiasedFalseBlockRate: { stage1: unbiasedBlockedStage1, stage2: unbiasedBlockedStage2, totalPct: unbiasedBlockedStage1 + unbiasedBlockedStage2 },
      },
      biasMatrix: biasResults,
      genuineGrowth,
      reversibility: {
        candidate: { birth: candMid.birth, day180: candMid.value, day365: candEnd.value },
        deepseekMonotonicRatchet: { warmth: dsChar.traits.warmth.value, deltas: dsDeltas },
      },
      majorReviewFreeze: { frozenDriftBeforeApprove: frozenDrift, approvedDriftAfterApprove: approvedDrift, dupFormBlocked: dupFormState.opinions['旧照片上色'].position === '保留原版' },
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const res = runExp2();
  console.log(JSON.stringify(res, null, 2));
  process.exitCode = res.passed === res.total ? 0 : 1;
}
