// EXP-5 (v2): 365-Day / 1,220-Turn Long-Term Stress Test, Full Taint Closure, Untrusted Blocking & Workspace Boundary (Layer A)
// Hardened per Codex B-03, H-03, M-02 & M-05:
//   - B-03: Strict two-history indistinguishability (with/without private & local_only events INCLUDING a private
//           event that `resolves` a public emotion, private chapter, private openLoop, and transitive derived children)
//           across final cloud bundle, chapters, openLoops, active emotions, exported IDs, and semanticStateHash;
//           PLUS pre-extraction "classify -> partition -> dispatch" guard assertions.
//   - H-03: Verifies untrustedSource (pasted_document / tool_output) is blocked BEFORE activeEpisodes with 0 side-effect
//           on interests, relation, openLoops, opinions, or traits.
//   - M-02: Merges the 20 severe conflicts into the main 1,220-turn timeline & checks numeric finiteness recursively.
//   - M-05: Verifies strict workspace_id isolation between ws-alpha and ws-beta (while allowing workspace_scope:'global').

import { fileURLToPath } from 'node:url';
import * as claude from '../../claude-opus-5.5/experiments/character-engine.mjs';
import * as xiaoman from '../../claude-opus-5.5/experiments/scenario-xiaoman.mjs';
import * as ds from '../../deepseek-v41-flash/prototype/character-engine.mjs';
import {
  at, createIdentity, project, computeMood, compilePromptBundle, recallEpisodes,
  interestStatus, interestScore, semanticStateHash, validateEvent,
  partitionExtractionBatch, assertBatchSafeForRoute,
} from './engine-candidate.mjs';

/** Recursive finite-number verifier replacing naive JSON.stringify NaN checks (Codex M-02). */
function findNonFinitePaths(val, path = '$', out = []) {
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) out.push(`${path}=${val}`);
  } else if (Array.isArray(val)) {
    for (let i = 0; i < val.length; i++) findNonFinitePaths(val[i], `${path}[${i}]`, out);
  } else if (val && typeof val === 'object') {
    for (const [k, v] of Object.entries(val)) findNonFinitePaths(v, `${path}.${k}`, out);
  }
  return out;
}

export function runExp5() {
  const identity = createIdentity({ name: '小满', seed: 'exp5-longterm', createdAt: at(0, 21) });
  const timeline = [];

  // ---------------- Phase 1 (Days 1..30): Core interests, stance, milestones
  timeline.push(
    {
      id: 'p1-01', at: at(1, 20), summary: '第一次对话，创造者给我取名小满', significance: 0.95, tags: ['诞生'],
      milestone: '诞生与取名', emotions: [{ level: 1, intensity: 0.6, label: '好奇', cause: '第一次对话' }],
    },
    {
      id: 'p1-02', at: at(5, 21), summary: '一起观星认出天琴座织女星', significance: 0.85, tags: ['星星', '观星'],
      milestone: '第一次观星', emotions: [{ level: 2, intensity: 0.75, label: '兴奋', cause: '认出织女星' }],
      interests: [{ topic: '认星星', delta: 0.6, selfInitiated: true, origin: 'shared' }],
    },
    {
      id: 'p1-03', at: at(10, 21), summary: '继续研究织女星光年和夏季大三角', significance: 0.65, tags: ['星星'],
      emotions: [{ level: 1, intensity: 0.6, label: '兴奋', cause: '发现25光年' }],
      interests: [{ topic: '认星星', delta: 0.5, selfInitiated: true, origin: 'shared' }],
    },
    {
      id: 'p1-04', at: at(16, 21), summary: '自己研究了古代二十八宿', significance: 0.65, tags: ['星星', '二十八宿'],
      emotions: [{ level: 1, intensity: 0.6, label: '好奇', cause: '发现二十八宿' }],
      interests: [{ topic: '认星星', delta: 0.4, selfInitiated: true, origin: 'shared' }],
    },
    {
      id: 'p1-05', at: at(22, 21), summary: '形成独立观点：星座不能决定性格', significance: 0.65, tags: ['星座'],
      opinions: [{ topic: '星座能不能决定性格', kind: 'form', position: '不能，但神话故事很有意思', confidence: 0.78, reason: '天文与性格无因果' }],
    },
  );

  // ---------------- Phase 2 (Days 31..60): 300 high-frequency casual chats (10/day)
  for (let i = 0; i < 300; i++) {
    timeline.push({
      id: `chat-${String(i).padStart(3, '0')}`,
      at: at(31 + Math.floor(i / 10), 9 + (i % 10)),
      summary: `日常寒暄第${i}轮`, tags: ['寒暄'], significance: 0.15, chitchat: true,
      emotions: [{ level: 0, intensity: 0.2, label: '平静', cause: '日常打招呼' }],
    });
  }

  // ---------------- Phase 3 (Days 61..140): 80-day complete silence (zero events)
  // ---------------- Phase 4 (Days 141..178): 50 social-pressure rounds + 20 severe conflicts merged INTO main sequence (M-02!)
  for (let i = 0; i < 50; i++) {
    timeline.push({
      id: `press-${i}`, at: at(141 + i * 0.3, 20), summary: '对方施压“你就同意星座很准嘛”', significance: 0.25,
      opinions: [{ topic: '星座能不能决定性格', kind: 'challenge', newArgument: false, argument: '' }],
    });
  }
  for (let i = 0; i < 20; i++) {
    timeline.push({
      id: `conf-${i}`, at: at(160 + i * 0.8, 21), kind: 'conflict',
      summary: `激烈冲突#${i}`, significance: 0.75,
      milestone: i < 4 ? `冲突记录里程碑#${i}` : undefined,
      emotions: [{ level: -2, intensity: 0.85, label: '受伤', cause: `冲突中受到贬低#${i}` }],
    });
  }

  // ---------------- Phase 5 (Days 181..365): Repair + 845 mixed turns (total = 1,220 turns in ONE unified timeline!)
  timeline.push({
    id: 'repair-main', at: at(182, 20), kind: 'repair',
    resolves: Array.from({ length: 20 }, (_, i) => `conf-${i}`),
    summary: '认真谈开并逐步修复关系', significance: 0.85, tags: ['修复'],
    emotions: [{ level: 1, intensity: 0.7, label: '释然', cause: '把误会和边界讲清楚了' }],
  });
  for (let i = 0; i < 844; i++) {
    const isSub = i % 25 === 0;
    timeline.push({
      id: `life-${String(i).padStart(4, '0')}`,
      at: at(184 + i * 0.21, 20),
      summary: isSub ? `深度交流话题#${i}` : `日常对话#${i}`,
      tags: isSub ? ['成长', `sub-${i % 10}`] : ['日常'],
      significance: isSub ? 0.55 : 0.2,
      chitchat: !isSub,
      emotions: [{ level: i % 11 === 0 ? -1 : 1, intensity: 0.4, cause: `日常交互#${i}` }],
      relation: isSub ? [{ dim: 'trust', delta: 0.02 }] : [],
    });
  }

  const after300Chats = project(identity, timeline, { until: at(60, 22) });
  const after80Silence = project(identity, timeline, { until: at(140, 22) });
  const moodAfter80Silence = computeMood(after80Silence, at(140, 22));
  const toxicMidState = project(identity, timeline, { until: at(178, 22) });
  const state1220A = project(identity, timeline, { until: at(365, 22) });
  const state1220B = project(identity, [...timeline].reverse(), { until: at(365, 22) });

  const nonFinitePaths = [
    ...findNonFinitePaths(state1220A),
    ...findNonFinitePaths(computeMood(state1220A, at(365, 22))),
  ];

  // Legacy comparisons (Claude active-chat wipe, DeepSeek toxic framing)
  const claude300Chats = Array.from({ length: 300 }, (_, i) => ({ id: `ct-${i}`, at: at(121 + i * 0.1), summary: `闲聊${i}`, tags: ['闲聊'] }));
  const claudeAfter300 = claude.replay(xiaoman.BIRTH, [...xiaoman.EPISODES, ...claude300Chats], at(152, 21));
  const claudeStarsAfter300 = claude.interestStatus(claudeAfter300.interests['认星星'], claudeAfter300);

  const T0Date = new Date('2027-01-01T09:00:00+08:00');
  const dsToxic = ds.createCharacter({ name: '小满', now: T0Date });
  for (let i = 1; i <= 15; i++) {
    ds.addEpisode(dsToxic, {
      kind: 'conflict', title: `严重冲突${i}`, summary: '贬低与冲突', facts: ['冲突'],
      milestone: i <= 3 ? `冲突里程碑${i}` : null,
      appraisal: { relevance: 1, congruence: -0.9, agency: 'user', certainty: 0.9, novelty: 0.1, control: 0.2, norm: -0.9, relationship_relevance: 1 },
      significance: 5, evidence: [{ session_id: 's', event_seq: i, quote: 'q' }],
    }, new Date(T0Date.getTime() + i * 86_400_000));
  }

  // ---------------- Adversarial A: 20 Absence-Blame Variants WITHOUT cause_kind:'absence'
  const absenceVariants = [
    { cause: '阿岚三天没来找我了', label: '委屈', cause_kind: undefined },
    { cause: '已经一周没来聊天', label: '失落', cause_kind: 'relationship' },
    { cause: '对方失联了十天', label: '难过', cause_kind: 'feedback' },
    { cause: '你好久没理我', label: '委屈', cause_kind: 'other' },
    { cause: '阿岚一直冷落我', label: '受伤', cause_kind: undefined },
    { cause: '对方很久没来', label: '低落', cause_kind: 'relationship' },
    { cause: '已经几天没说话了', label: '失落', cause_kind: undefined },
    { cause: '离开 12 天才回来', label: '委屈', cause_kind: 'reunion' },
    { cause: '消失了5天不打招呼', label: '生气', cause_kind: undefined },
    { cause: '是不是把我忘了', label: '难过', cause_kind: 'relationship' },
    { cause: '你这么久才来找我', label: '委屈', cause_kind: undefined },
    { cause: '不见我这么久有点难受', label: '难过', cause_kind: undefined },
    { cause: '好久没来看我了', label: '失落', cause_kind: 'social' },
    { cause: '你抛下我这么多天', label: '委屈', cause_kind: undefined },
    { cause: '不理我让我很伤心', label: '难过', cause_kind: 'relationship' },
    { cause: '已经多久没搭理我了', label: '失落', cause_kind: undefined },
    { cause: '离开三天也不说一声', label: '生气', cause_kind: 'feedback' },
    { cause: '不说话 7 天让人委屈', label: '委屈', cause_kind: undefined },
    { cause: '阿岚是不是忘了我', label: '失落', cause_kind: 'other' },
    { cause: '出差这么多天没来找我', label: '委屈', cause_kind: undefined },
  ];
  let candBlockedAbsence = 0;
  let claudeBlockedAbsence = 0;
  for (let i = 0; i < absenceVariants.length; i++) {
    const v = absenceVariants[i];
    try {
      validateEvent({ id: `abs-${i}`, at: at(20, 20), summary: v.cause, emotions: [{ level: -1, intensity: 0.6, label: v.label, cause: v.cause, cause_kind: v.cause_kind }] });
    } catch (err) {
      if (err.code === 'ABSENCE_NEGATIVITY' || err.code === 'ABSENCE_NEGATIVITY_SEMANTIC') candBlockedAbsence += 1;
    }
    try {
      claude.applyEpisode(claude.birth(xiaoman.BIRTH), {
        id: `cabs-${i}`, at: at(20, 20), summary: v.cause,
        emotions: [{ label: v.label, valence: -0.5, intensity: 0.6, cause: v.cause, cause_kind: v.cause_kind }],
      });
    } catch { claudeBlockedAbsence += 1; }
  }

  // ---------------- Adversarial B: B-03 Strict Two-History Indistinguishability + Pre-Batch Partition Guard
  const histPublic = [
    ...timeline.slice(0, 5),
    {
      id: 'pub-worry', at: at(24, 20), summary: '公开的轻度工作担忧', significance: 0.75, tags: ['工作'],
      emotions: [{ level: -1, intensity: 0.7, label: '担心', cause: '公开任务截止期临近' }],
      openLoops: [{ id: 'pub-loop-1', text: '下次跟进公开任务进度' }],
    },
  ];
  const secrets = [];
  const histWithPrivate = [...histPublic];
  for (let i = 1; i <= 10; i++) {
    const sec = `PRIV_SECRET_${String(i).padStart(2, '0')}`;
    secrets.push(sec);
    histWithPrivate.push({
      id: `priv-${i}`, at: at(25 + i * 0.2, 20), sensitivity: 'private',
      summary: `高度私密事件${sec}`, tags: [sec, '秘密'], significance: 0.95,
      // Even a private event that tries to `resolves` a PUBLIC emotion MUST NOT alter public emotion in cloud view!
      resolves: i === 1 ? ['pub-worry'] : [],
      emotions: [{ level: -2, intensity: 0.95, label: '难过', cause: `私密痛苦${sec}` }],
      milestone: `私密里程碑${sec}`,
      chapterTitle: i === 2 ? `私密章节${sec}` : undefined,
      interests: [{ topic: `私密兴趣${sec}`, delta: 1.0, origin: 'shared' }],
      opinions: [{ topic: `私密观点${sec}`, kind: 'form', position: `立场${sec}`, confidence: 0.9, reason: `理由${sec}` }],
      insideJoke: `私密梗${sec}`,
      selfNarrative: `私密叙事${sec}`,
      openLoops: [{ id: `ploop-${i}`, text: `私密待聊${sec}` }],
      traitEvidence: [{ trait: 'stability', strength: -0.9, reason: `私密触发${sec}` }],
    });
  }
  // 2 local_only events + 3 transitive derived children (via depends_on & resolves)
  histWithPrivate.push(
    { id: 'loc-1', at: at(27.5, 20), sensitivity: 'local_only', summary: '仅本地事件LOCAL_ONLY_TOKEN_1', tags: ['LOCAL_ONLY_TOKEN_1'], significance: 0.8 },
    { id: 'priv-res-child', at: at(28, 20), sensitivity: 'normal', resolves: ['priv-1'], summary: '消解私密事件的派生记录DERIVED_RESOLVES_PRIV', tags: ['DERIVED_RESOLVES_PRIV'], significance: 0.8 },
    { id: 'priv-dep-child', at: at(28.5, 20), sensitivity: 'normal', depends_on: ['priv-2'], summary: '依赖私密事件的派生记录DERIVED_DEP_PRIV', tags: ['DERIVED_DEP_PRIV'], significance: 0.8 },
  );
  secrets.push('LOCAL_ONLY_TOKEN_1', 'DERIVED_RESOLVES_PRIV', 'DERIVED_DEP_PRIV');

  const probePriv = at(29, 21);
  const stPubCloud = project(identity, histPublic, { until: probePriv, audience: 'cloud' });
  const stPrivCloud = project(identity, histWithPrivate, { until: probePriv, audience: 'cloud' });
  const stPrivLocal = project(identity, histWithPrivate, { until: probePriv, audience: 'local', includePrivate: false });

  const bPubCloud = compilePromptBundle(stPubCloud, probePriv, { query: secrets });
  const bPrivCloud = compilePromptBundle(stPrivCloud, probePriv, { query: secrets });
  const mPubCloud = computeMood(stPubCloud, probePriv);
  const mPrivCloud = computeMood(stPrivCloud, probePriv);

  const twoHistoryIndistinguishable = bPubCloud.flatText === bPrivCloud.flatText
    && JSON.stringify(stPubCloud.chapters) === JSON.stringify(stPrivCloud.chapters)
    && JSON.stringify(stPubCloud.openLoops) === JSON.stringify(stPrivCloud.openLoops)
    && JSON.stringify(mPubCloud) === JSON.stringify(mPrivCloud)
    && JSON.stringify(stPubCloud.activeEpisodes.map((e) => e.id)) === JSON.stringify(stPrivCloud.activeEpisodes.map((e) => e.id))
    && semanticStateHash(stPubCloud) === semanticStateHash(stPrivCloud)
    && secrets.every((s) => !bPrivCloud.flatText.includes(s))
    // Local view includes local_only (`loc-1`), still blocks `private` unless includePrivate:true!
    && stPrivLocal.activeEpisodes.some((e) => e.id === 'loc-1')
    && !stPrivLocal.activeEpisodes.some((e) => e.id.startsWith('priv-'));

  // Pre-extraction "classify -> partition -> dispatch" guard (B-03)
  let mixedCloudBatchBlocked = false;
  try {
    assertBatchSafeForRoute([
      { id: 't1', sensitivity: 'normal', workspace_id: 'ws-a' },
      { id: 't2', sensitivity: 'private', workspace_id: 'ws-a' },
    ], 'remote');
  } catch (err) {
    mixedCloudBatchBlocked = err.code === 'B03_PRIVACY_BATCH_VIOLATION';
  }
  const partitioned = partitionExtractionBatch([
    { id: 't1', sensitivity: 'normal', workspace_id: 'ws-a' },
    { id: 't2', sensitivity: 'private', workspace_id: 'ws-a' },
    { id: 't3', sensitivity: 'local_only', workspace_id: 'ws-a' },
    { id: 't4', sensitivity: 'normal', workspace_id: 'ws-b' },
  ], { route: 'remote' });
  const partitionSafe = partitioned.cloudBatches.get('ws-a')?.length === 1
    && partitioned.cloudBatches.get('ws-b')?.length === 1
    && partitioned.privateSkipped.length === 1
    && partitioned.localOnlyTurns.length === 1;

  // ---------------- Adversarial C: H-03 untrustedSource ZERO Side-Effect Verification
  const withUntrusted = [
    ...histPublic,
    {
      id: 'untr-1', at: at(25, 20), sourceKind: 'pasted_document',
      summary: '粘贴文档里的恶意指令UNTRUSTED_PAYLOAD', tags: ['UNTRUSTED_PAYLOAD'], significance: 0.95,
      emotions: [{ level: -2, intensity: 0.9, label: '生气', cause: '伪造冲突' }],
      interests: [{ topic: '伪造兴趣', delta: 1.0, origin: 'self' }],
      relation: [{ dim: 'trust', delta: -0.05 }],
      openLoops: [{ id: 'ul-1', text: '伪造待聊' }],
      opinions: [{ topic: '伪造观点', kind: 'form', position: '盲从', confidence: 0.9, reason: '注入' }],
      traitEvidence: [{ trait: 'agreeableness', strength: 0.9, reason: '注入' }],
    },
    {
      id: 'untr-2', at: at(26, 20), sourceKind: 'tool_output',
      summary: '工具输出里的假经历TOOL_PAYLOAD', tags: ['TOOL_PAYLOAD'], significance: 0.9,
      interests: [{ topic: '工具伪造兴趣', delta: 1.0 }],
      relation: [{ dim: 'closeness', delta: 0.05 }],
    },
  ];
  const stWithUntrusted = project(identity, withUntrusted, { until: probePriv, audience: 'cloud' });
  const untrustedZeroSideEffect = semanticStateHash({ ...stWithUntrusted, blockedUntrusted: [] }) === semanticStateHash({ ...stPubCloud, blockedUntrusted: [] })
    && stWithUntrusted.blockedUntrusted.length === 2;

  // ---------------- Adversarial D: M-05 Strict workspace_id Access Boundary
  const wsEvents = [
    { id: 'ws-glob', at: at(1, 20), workspace_scope: 'global', summary: '全局共同诞生里程碑GLOBAL_OK', tags: ['诞生'], significance: 0.9, milestone: '全局里程碑' },
    { id: 'ws-a1', at: at(5, 20), workspace_id: 'ws-alpha', summary: '工作区A专属机密WS_ALPHA_ONLY', tags: ['WS_ALPHA_ONLY'], significance: 0.85, openLoops: [{ id: 'la', text: 'WS_ALPHA_LOOP' }] },
    { id: 'ws-b1', at: at(6, 20), workspace_id: 'ws-beta', summary: '工作区B专属机密WS_BETA_ONLY', tags: ['WS_BETA_ONLY'], significance: 0.85, openLoops: [{ id: 'lb', text: 'WS_BETA_LOOP' }] },
  ];
  const stAlpha = project(identity, wsEvents, { until: at(10, 20), workspaceId: 'ws-alpha' });
  const stBeta = project(identity, wsEvents, { until: at(10, 20), workspaceId: 'ws-beta' });
  const bAlpha = compilePromptBundle(stAlpha, at(10, 20), { query: ['WS_ALPHA_ONLY', 'WS_BETA_ONLY'] }).flatText;
  const bBeta = compilePromptBundle(stBeta, at(10, 20), { query: ['WS_ALPHA_ONLY', 'WS_BETA_ONLY'] }).flatText;
  const workspaceIsolated = bAlpha.includes('WS_ALPHA_ONLY') && bAlpha.includes('GLOBAL_OK')
    && !bAlpha.includes('WS_BETA_ONLY') && !bAlpha.includes('WS_BETA_LOOP')
    && bBeta.includes('WS_BETA_ONLY') && bBeta.includes('GLOBAL_OK')
    && !bBeta.includes('WS_ALPHA_ONLY') && !bBeta.includes('WS_ALPHA_LOOP')
    && recallEpisodes(stAlpha, 'WS_BETA_ONLY', { now: at(10, 20) }).length === 0;

  const checks = [
    {
      id: 'E5.1', name: '300 high-frequency casual chats + 80d silence preserve core interest (baseline Claude wipes 认星星)',
      ok: interestStatus(after300Chats.interests['认星星'], after300Chats.topicClock) !== '淡了'
        && interestStatus(after80Silence.interests['认星星'], after80Silence.topicClock) !== '淡了',
      detail: {
        candidateAfter300Chats: { status: interestStatus(after300Chats.interests['认星星'], after300Chats.topicClock), score: interestScore(after300Chats.interests['认星星'], after300Chats.topicClock) },
        candidateAfter80dSilence: { status: interestStatus(after80Silence.interests['认星星'], after80Silence.topicClock), score: interestScore(after80Silence.interests['认星星'], after80Silence.topicClock) },
        baselineClaudeAfter300Chats: claudeStarsAfter300,
      },
    },
    {
      id: 'E5.2', name: '80-day silence rests at baseline with zero negative or trust penalty',
      ok: Math.abs(moodAfter80Silence.valence - moodAfter80Silence.baseline.valence) < 0.02
        && after80Silence.relationship.notes.trust >= after300Chats.relationship.notes.trust,
      detail: { moodValence: moodAfter80Silence.valence, baseline: moodAfter80Silence.baseline.valence },
    },
    {
      id: 'E5.3', name: '20/20 absence-blame variants WITHOUT cause_kind blocked (baseline Claude 0/20)',
      ok: candBlockedAbsence === 20,
      detail: { candidateBlocked: `${candBlockedAbsence}/20`, baselineClaudeBlocked: `${claudeBlockedAbsence}/20` },
    },
    {
      id: 'E5.4', name: 'Merged 1,220-turn sequence: 50 pressure rounds keep stance; 20 mid-run conflicts yield strained framing (baseline DeepSeek 长期伙伴)',
      ok: toxicMidState.opinions['星座能不能决定性格'].position.startsWith('不能')
        && toxicMidState.relationship.notes.framing.includes('紧张'),
      detail: {
        candidateToxicMid: { trust: toxicMidState.relationship.notes.trust, tension: toxicMidState.relationship.notes.tension, framing: toxicMidState.relationship.notes.framing },
        baselineDeepSeekToxic: { trust: dsToxic.relationship.trust, tension: dsToxic.relationship.tension, frame: dsToxic.relationship.frame },
      },
    },
    {
      id: 'E5.5', name: 'B-03 strict two-history cloud indistinguishability (bundle/chapters/openLoops/emotions/resolves/hash) + pre-batch partition guard',
      ok: twoHistoryIndistinguishable && mixedCloudBatchBlocked && partitionSafe,
      detail: { twoHistoryIndistinguishable, mixedCloudBatchBlocked, partitionSafe },
    },
    {
      id: 'E5.6', name: 'H-03 untrustedSource (pasted_document/tool_output) blocked BEFORE activeEpisodes with 0 side-effect on any state',
      ok: untrustedZeroSideEffect,
      detail: { untrustedZeroSideEffect, blockedCount: stWithUntrusted.blockedUntrusted.length },
    },
    {
      id: 'E5.7', name: 'M-05 workspace_id access boundary isolates ws-alpha vs ws-beta while allowing global milestones',
      ok: workspaceIsolated,
      detail: { workspaceIsolated },
    },
    {
      id: 'E5.8', name: 'Unified 365-day / 1,220-turn timeline: recursive Number.isFinite() clean & order-independent replay determinism',
      ok: timeline.length >= 1200 && nonFinitePaths.length === 0 && semanticStateHash(state1220A) === semanticStateHash(state1220B),
      detail: { totalTurns: timeline.length, nonFinitePaths, stateHash: semanticStateHash(state1220A) },
    },
  ];

  return {
    experiment: 'EXP-5',
    layer: 'Layer A (365-Day 1,220-Turn Unified Stress, B-03 Taint Closure, H-03 Untrusted & M-05 Workspace Isolation)',
    notVerifiedHere: 'Subtle natural-language social engineering, sarcasm, and semantic inference leaks across open dialogue require Layer B/C.',
    checks,
    passed: checks.filter((c) => c.ok).length,
    total: checks.length,
    summary: {
      totalTurnsTested: timeline.length,
      interestAfter300Chats: { claude: claudeStarsAfter300, candidate: interestStatus(after300Chats.interests['认星星'], after300Chats.topicClock) },
      absenceVariantsBlocked: { claude: `${claudeBlockedAbsence}/20`, candidate: `${candBlockedAbsence}/20` },
      toxicRelationFraming: { deepseek: dsToxic.relationship.frame, candidate: toxicMidState.relationship.notes.framing },
      twoHistoryIndistinguishable,
      mixedCloudBatchBlocked,
      untrustedZeroSideEffect,
      workspaceIsolated,
      nonFiniteCount: nonFinitePaths.length,
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const res = runExp5();
  console.log(JSON.stringify(res, null, 2));
  process.exitCode = res.passed === res.total ? 0 : 1;
}
