import { canSee, canonical, hash, normalizeView, references, requireThat, RULE_SET_V1 as R, sensitivity, traits } from './rules.js';
import { l1Index } from './l1-sync.js';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const sorted = rows => rows.some((row, i) => i > 0 && rows[i - 1].seq > row.seq) ? [...rows].sort((a, b) => a.seq - b.seq) : rows;
const lexicalOrder = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const tier = episode => R.significance[episode.payload.significance_tier - 1];
const domainWeight = (event, view) => event.domain === view.domain || [event.domain, view.domain].includes('mixed') ? 1 : R.crossDomain;
const birthValue = (root, trait) => root.initial_context.creator_trait_hints[trait] ??
  0.4 + parseInt(hash([root.seed, trait]).slice(0, 8), 16) / 0xffffffff * 0.2;
const highest = (a, b) => sensitivity.indexOf(a) >= sensitivity.indexOf(b) ? a : b;

export function lineage(events, state, view) {
  const now = Date.parse(view.now);
  const present = events.filter(row => Date.parse(row.occurred_at) <= now);
  const originals = new Map(present.map(row => [row.event_id, row]));
  const inactive = new Set(), amendments = [];
  for (let i = present.length - 1; i >= 0; i--) {
    const row = present[i];
    if (row.type !== 'amendment' || inactive.has(row.event_id)) continue;
    if (row.payload.op === 'revert_amendment') {
      const target = originals.get(row.payload.target_event_id);
      if (canSee(row, view) && target && canSee(target, view)) inactive.add(target.event_id);
    } else amendments.unshift(row);
  }
  const policy = new Map();
  for (const row of amendments) {
    const { target_event_id: id, op, patch } = row.payload;
    if (!policy.has(id)) policy.set(id, { roots: new Set(), resolved: new Set(), sensitivity: 'normal' });
    const rule = policy.get(id);
    if (op === 'retract') rule.roots.add('event:' + id);
    if (op === 'set_sensitivity') rule.sensitivity = highest(rule.sensitivity, patch.sensitivity);
    if (op === 'resolve_stale' && canSee(row, view)) {
      for (const root of patch.resolved_root_ids) rule.resolved.add(root);
    }
    if (op === 'patch_interpretation' && canSee(row, view)) rule.interpretation = patch.interpretation;
  }

  let indexed, synced;
  try {
    indexed = l1Index(state);
    synced = state.sync_status === 'synced' && state.last_l1_head !== null && state.last_l1_head === view.l1Head;
  } catch {
    indexed = new Map();
    synced = false;
  }

  const byId = new Map(), visible = [], active = new Map();
  for (const row of present) {
    if (row.type === 'amendment' && (inactive.has(row.event_id) || row.payload.op !== 'approve_major_growth')) continue;
    const rule = policy.get(row.event_id);
    const ownRoots = new Set(rule?.roots);
    let privacy = highest(row.sensitivity, rule?.sensitivity ?? 'normal');
    // Explicit opt-in controls new cloud reflections and every descendant, not
    // legacy local-only notes. Revocation cannot lower physical sensitivity.
    if (view.routeView === 'remote' && view.roleReflection !== true &&
        row.appraiser_meta?.prompt_version === 'role-chat-reflection-cloud@1') privacy = highest(privacy, 'local_only');
    if (!synced && row.facts.length) ownRoots.add('l1-watermark');
    for (const fact of row.facts) {
      for (const invalidation of indexed.get(fact) ?? []) {
        if (invalidation.op === 'PRIVATIZE') privacy = 'private';
        else ownRoots.add('l1:' + invalidation.l1_change_id);
      }
    }
    const roots = new Set(ownRoots);
    for (const parent of references(row)) {
      const source = byId.get(parent);
      if (!source) {
        roots.add('missing:' + parent);
        continue;
      }
      privacy = highest(privacy, source.sensitivity);
      for (const root of source.roots) {
        if (root === 'l1-watermark' || root.startsWith('missing:') || !rule?.resolved.has(root)) roots.add(root);
      }
    }
    for (const root of ownRoots) {
      if (root.startsWith('l1:') && rule?.resolved.has(root)) roots.delete(root);
    }
    byId.set(row.event_id, { sensitivity: privacy, roots });
    if (!roots.size && canSee(row, view, privacy)) {
      const item = rule?.interpretation === undefined ? row :
        { ...row, payload: { ...row.payload, interpretation: rule.interpretation } };
      active.set(row.event_id, item);
      visible.push(item);
    }
  }
  return { visible, active, byId, l1_sync_status: synced ? 'synced' : 'unverifiable' };
}

export function initialTraits(root) {
  return Object.fromEntries(traits.map(trait => {
    const birth = birthValue(root, trait);
    return [trait, { birth, current: birth, plasticity: 0.6 + 0.4 *
      parseInt(hash([root.seed, trait, 'plasticity']).slice(0, 8), 16) / 0xffffffff }];
  }));
}

function appraisals(visible, episodes, view) {
  const now = Date.parse(view.now), resolved = new Map(), reactivated = new Map(), rows = [];
  for (const event of visible) {
    for (const target of event.resolves) {
      const old = episodes.get(target);
      if (old && event.occurred_at >= old.occurred_at) resolved.set(target, (resolved.get(target) ?? 1) * R.resolveMultiplier);
    }
  }
  for (const event of visible) {
    if (event.type !== 'appraisal') continue;
    const episode = episodes.get(event.payload.episode_id);
    if (!episode) continue;
    const at = Date.parse(event.occurred_at), day = (now - at) / DAY;
    let reactivation = 1;
    if (event.payload.reactivated_by) {
      const key = event.payload.reactivated_by;
      if (reactivated.has(key) && at - reactivated.get(key) < 7 * DAY) continue;
      reactivated.set(key, at);
      reactivation = 0.5;
    }
    const significance = tier(episode);
    for (const [index, emotion] of event.payload.emotions.entries()) {
      const valence = R.valence[emotion.valence_tier + 2], intensity = R.arousal[emotion.arousal_tier];
      const half = HOUR * R.emotionHalfLifeHours * (valence < 0 ? R.negativeHalfLifeFactor : 1) * (1 + 1.5 * significance);
      const resolution = (resolved.get(episode.event_id) ?? 1) * (resolved.get(event.event_id) ?? 1);
      const lambda = domainWeight(event, view);
      const magnitude = Math.abs(valence || (emotion.label === '平静' ? 0 : 0.2)) * intensity;
      const start = magnitude * lambda * resolution * reactivation;
      const weight = start * 0.5 ** ((now - at) / half);
      const kernel = -Math.expm1(-day / R.baselineRiseDays) * Math.exp(-day / R.baselineFallDays);
      rows.push({ id: event.event_id + ':' + index, cause_event_id: episode.event_id, label: emotion.label,
        cause: emotion.cause_text, sign: Math.sign(valence), weight, significance, resolution, start, at, half,
        baseline: lambda * valence * intensity * significance * kernel,
        baselineMass: lambda * significance * kernel });
    }
  }
  const live = rows.filter(row => row.significance >= R.significance[1] && row.weight >= R.emotionMinimum)
    .sort((a, b) => b.weight - a.weight || lexicalOrder(a.id, b.id));
  const all = live.slice(0, 3);
  const minorPositive = all.filter(row => row.sign > 0 && row.significance <= 0.30).reduce((sum, row) => sum + row.weight, 0);
  let net = Math.min(0.18, minorPositive) +
    all.filter(row => row.sign < 0 || row.sign > 0 && row.significance > 0.30).reduce((sum, row) => sum + row.sign * row.weight, 0);
  if (!Number.isFinite(net)) net = 0;
  const main = all.find(row => row.sign === Math.sign(net) && row.resolution === 1) ?? all[0];
  const ordered = main ? [main, ...all.filter(row => row !== main)] : [];
  const mixed = all.some(row => row.sign > 0 && row.weight >= R.mixedMinimum) &&
    all.some(row => row.sign < 0 && row.weight >= R.mixedMinimum);
  const times = [];
  for (const row of all) {
    const strongestMixed = mixed && row.sign !== 0 && all.find(item => item.sign === row.sign) === row;
    for (const threshold of strongestMixed ? [R.emotionMinimum, R.mixedMinimum] : [R.emotionMinimum]) {
      if (row.weight < threshold) continue;
      let transition = Math.max(now + 1, Math.floor(row.at + row.half * Math.log2(row.start / threshold)) + 1);
      while (row.start * 0.5 ** ((transition - row.at) / row.half) >= threshold) transition++;
      times.push(transition);
    }
  }
  // Slots with another half-life can change order before either one expires.
  for (let i = 0; i < live.length; i++) {
    if (!all.includes(live[i])) break;
    const a = live[i];
    for (const b of live.slice(i + 1)) {
      const relativeSlope = 1 / a.half - 1 / b.half;
      if (relativeSlope <= 0) continue;
      const crossing = Math.log2(a.weight / b.weight) / relativeSlope;
      if (crossing >= 0 && a.weight * 0.5 ** (crossing / a.half) >= R.emotionMinimum) times.push(now + Math.max(1, Math.ceil(crossing)));
    }
  }
  const disposition = clamp(0.8 * rows.reduce((sum, row) => sum + row.baseline, 0) /
    (5 + rows.reduce((sum, row) => sum + row.baselineMass, 0)), -0.15, 0.15);
  return { slots: ordered.map(({ id, cause_event_id, label, cause, sign, weight }) =>
    ({ id, cause_event_id, label, cause, sign, weight })), mixed, net, disposition, times };
}

function growthEvidence(visible, episodes) {
  const window = new Set([...episodes.values()].filter(row => row.payload.significance_tier >= 3)
    .slice(-R.growthWindow).map(row => row.event_id));
  const evidence = [];
  for (const row of visible) {
    if (row.type !== 'appraisal' || !window.has(row.payload.episode_id)) continue;
    for (const item of row.payload.trait_evidences ?? []) {
      evidence.push({ ...item, source: row.event_id, episode_id: row.payload.episode_id, date: row.occurred_at.slice(0, 10) });
    }
  }
  return evidence;
}

function growthCandidate(evidence, trait, polarity, consumed) {
  const seen = new Set();
  const relevant = evidence.filter(item => {
    if (item.trait !== trait || seen.has(item.episode_id) || item.polarity === polarity && consumed.has(item.source)) return false;
    seen.add(item.episode_id);
    return true;
  });
  const same = relevant.filter(item => item.polarity === polarity);
  const score = items => items.reduce((sum, item) => sum + [0.25, 0.50, 0.80][item.magnitude_tier - 1], 0);
  const yes = score(same), no = score(relevant.filter(item => item.polarity !== polarity));
  const net = yes - no, mean = net / relevant.length, consistency = yes / (yes + no);
  if (same.length < 3 || new Set(same.map(item => item.date)).size < 2 ||
      mean < 0.25 || consistency < 0.75 || net < 1.2) return null;
  return { trait, polarity, mean_effect: mean, consistency, net, evidence_ids: same.map(item => item.source) };
}

function growth(root, visible, episodes) {
  const result = initialTraits(root), pending = new Map(), consumed = new Map(traits.map(trait => [trait, new Set()]));
  const applied = [], handled = new Set();
  for (const row of visible) {
    const p = row.payload;
    if (row.type === 'trait_consolidation') {
      const target = result[p.trait];
      if (!target) continue;
      const delta = Math.abs(p.proposed_target - target.current);
      if (pending.has(p.trait) || handled.has(p.review_id) || delta > R.stepCap + 1e-12 ||
          Math.abs(p.proposed_target - target.birth) > R.lifetimeGrowth + 1e-12 ||
          p.consumed_event_ids.some(id => consumed.get(p.trait).has(id))) continue;
      handled.add(p.review_id);
      if (Math.abs(p.proposed_target - target.birth) >= R.majorGrowth - 1e-12) {
        pending.set(p.trait, { review_id: p.review_id, source: row.event_id, trait: p.trait, proposed_target: p.proposed_target,
          applied_target: target.current, evidence_ids: p.consumed_event_ids });
      } else {
        target.current = p.proposed_target;
        applied.push({ trait: p.trait, at: row.occurred_at, delta });
        for (const id of p.consumed_event_ids) consumed.get(p.trait).add(id);
      }
    }
    if (row.type === 'amendment' && p.op === 'approve_major_growth') {
      const proposal = [...pending].find(([, review]) => review.source === p.target_event_id &&
        review.review_id === p.patch.review_id && canonical([...review.evidence_ids].sort()) === canonical([...p.patch.evidence_ids].sort()));
      if (!proposal) continue;
      const [trait, review] = proposal;
      if (p.patch.decision === 'approved') {
        const delta = Math.abs(review.proposed_target - result[trait].current);
        result[trait].current = review.proposed_target;
        applied.push({ trait, at: row.occurred_at, delta });
      }
      for (const id of review.evidence_ids) consumed.get(trait).add(id);
      pending.delete(trait);
    }
  }
  const evidence = growthEvidence(visible, episodes);
  const candidates = traits.flatMap(trait => [-1, 1].map(polarity => growthCandidate(evidence, trait, polarity, consumed.get(trait))).filter(Boolean));
  return { traits: result, reviews: [...pending.values()], growth_candidates: candidates, growth_history: applied };
}

export function proposedGrowthTarget(state, trait, candidate, time) {
  const { current, birth, plasticity } = state.traits[trait];
  const eventTime = Date.parse(time);
  const spent = days => state.growth_history.filter(item => item.trait === trait &&
    eventTime - Date.parse(item.at) < days * DAY).reduce((sum, item) => sum + item.delta, 0);
  const step = Math.max(0, Math.min(R.stepCap, 0.020 * candidate.net * plasticity,
    R.stepCap - spent(7), R.monthlyCap - spent(30)));
  return clamp(current + candidate.polarity * step, Math.max(0.05, birth - R.lifetimeGrowth), Math.min(0.95, birth + R.lifetimeGrowth));
}

function interests(root, visible, episodes) {
  const innate = ['Astronomy', 'Music', 'Learning', 'Language', 'Design', 'Nature'];
  const offset = parseInt(hash(root.seed).slice(0, 4), 16) % innate.length;
  const map = new Map([offset, (offset + 1) % innate.length].map(i => [innate[i].toLowerCase(),
    { topic: innate[i], origin: 'innate', score: 0.60, floor: 0.60, count: 0 }]));
  let index = 0;
  const substantive = new Set();
  for (const row of visible) {
    const p = row.payload;
    if (episodes.has(row.event_id) && p.significance_tier >= 3) {
      index++;
      const topics = new Set(p.tags.map(tag => tag.toLowerCase()));
      substantive.add(row.event_id);
      for (const [key, item] of map) {
        if (!topics.has(key)) item.score = Math.max(item.floor, item.score * 0.5 ** (1 / R.interestHalfLife));
      }
    }
    if (row.type === 'interest_event') {
      const name = p.topic.toLowerCase(), prior = map.get(name);
      const item = prior ?? { topic: p.topic, origin: p.origin, score: 0, floor: 0, count: 0 };
      const history = item.episodes ?? new Set();
      for (const id of references(row)) if (substantive.has(id)) history.add(id);
      item.episodes = history;
      item.count = history.size;
      item.score += [0.18, 0.32, 0.50][p.intensity_tier - 1];
      if (item.count >= 5 && item.score >= 1.4) item.floor = Math.max(item.floor, 0.35);
      map.set(name, item);
    }
  }
  return { substantive_idx: index, interests: [...map.values()].map(({ episodes, ...item }) => item) };
}

export function project(root, journal, l1, options) {
  const view = normalizeView(options);
  const { visible, active, byId, l1_sync_status } = lineage(sorted(journal), l1, view);
  const now = Date.parse(view.now);
  const superseded = new Map(visible.filter(row => row.type === 'correction_episode')
    .map(row => [row.payload.target_event_id, row]));
  // A correction remains visible as autobiography, while the former claim and its descendants leave recall.
  const erroneous = new Set(superseded.keys());
  for (const row of visible) {
    if (row.type !== 'correction_episode' && references(row).some(id => erroneous.has(id))) erroneous.add(row.event_id);
  }
  const usable = visible.filter(row => !erroneous.has(row.event_id));
  const episodes = new Map(usable.filter(row => row.type === 'episode').map(row => [row.event_id, row]));
  for (const row of usable.filter(row => row.type === 'correction_episode')) {
    episodes.set(row.event_id, { ...row, payload: { title: 'Clarification', summary: row.payload.corrected_understanding,
      tags: [], significance_tier: 2 } });
  }

  const affect = appraisals(usable, new Map(usable.map(row => [row.event_id, row])
    .filter(([, row]) => row.type === 'appraisal').concat([...episodes])), view);
  const disposition = growth(root, usable, episodes);
  const { traits: values } = disposition;
  const baseline = 0.05 + 0.35 * (values.stability.current - 0.5) + 0.25 * (values.extraversion.current - 0.5) + affect.disposition;

  const opinions = new Map(), preferences = new Map(), chapters = [], openLoops = [];
  const relationship = { contract: { origin: 'creator' }, narrative: [], tension: { conflicts: [] } };
  const conflicts = new Map();
  let display_name = root.born_name;
  let relationshipNote = root.initial_context.relationship_note;
  let profileSource = null;
  for (const row of usable) {
    const p = row.payload, id = row.event_id;
    switch (row.type) {
      case 'rename_character': display_name = p.display_name; break;
      case 'role_setup_identity':
        display_name=p.display_name;relationshipNote=p.relationship_note;profileSource=id;break;
      case 'opinion_event': {
        const topic = p.topic.normalize('NFKC').toLowerCase().trim(), prior = opinions.get(topic);
        if (p.op === 'form' && !prior) opinions.set(topic, { id, topic: p.topic, position: p.position, origin: p.origin, challenges: [] });
        if (p.op !== 'form' && prior) {
          prior.challenges.push({ id, evidence_kind: p.evidence_kind });
          if (p.evidence_kind === 'new_argument' && p.argument_strength_tier >= 2 && p.new_position) {
            prior.position = p.new_position;
            prior.id = id;
          }
        }
        break;
      }
      case 'interaction_preference':
        if (p.scope === 'mixed' || p.scope === view.domain) preferences.set(p.pref_key, { value: p.value, source: id });
        break;
      case 'relation_note':
        if (p.op === 'contract_update') Object.assign(relationship.contract, p.contract_patch);
        if (p.op === 'address_update') relationship.contract.address = p.address ?? {};
        if (p.op === 'conflict_open') conflicts.set(p.conflict_id, row);
        if (p.op === 'conflict_repair') conflicts.delete(p.conflict_id);
        relationship.narrative.push({ id, text: p.note_text, op: p.op });
        break;
      case 'chapter_event':
        if (chapters.length) chapters.at(-1).end_at = row.occurred_at;
        chapters.push({ id: p.chapter_id, title: p.title, summary: p.summary, key_episode_ids: p.key_episode_ids,
          start_at: row.occurred_at, end_at: null });
        break;
      case 'episode':
        for (const loop of p.open_loops ?? []) {
          if (Date.parse(loop.expires_at) <= now) continue;
          openLoops.push(loop);
          affect.times.push(Date.parse(loop.expires_at));
        }
        break;
    }
  }
  for (const [id, row] of conflicts) {
    const scale = (row.payload.relation_signal?.tension_delta_tier ?? 2) / 2;
    const at = Date.parse(row.occurred_at);
    const weight = scale * 0.5 ** ((now - at) / (48 * HOUR));
    if (weight >= 0.40) {
      relationship.tension.conflicts.push({ id, source: row.event_id });
      const cutoff = Math.floor(at + 48 * HOUR * Math.log2(scale / 0.40)) + 1;
      affect.times.push(Math.max(now + 1, cutoff));
    }
  }
  const firstExpiry = affect.times.reduce((first, time) => time > now ? Math.min(first, time) : first, Infinity);
  const state = {
    identity: { character_id: root.character_id, lineage_id: root.lineage_id, birth_hash: root.birth_hash,
      born_name: root.born_name, born_at: root.born_at, display_name, origin_relation: root.origin_relation,
      constitution: root.constitution, initial_context: { relationship_note: relationshipNote },
      ...(profileSource?{profile_source_id:profileSource}:{}) },
    ...disposition, stablePersonalityUpdates: false, ...interests(root, usable, episodes),
    relationship, opinions: [...opinions.values()], interaction_preferences: [...preferences.values()],
    chapters, openLoops, active_emotions: affect.slots, mixed_emotion: affect.mixed,
    baseline, mood: clamp(baseline + 0.55 * Math.tanh(affect.net), -1, 1),
    core_episode_ids: [...episodes.values()].filter(row => row.payload.significance_tier >= 4)
      .sort((a, b) => tier(b) - tier(a) || lexicalOrder(b.occurred_at, a.occurred_at) || lexicalOrder(a.event_id, b.event_id))
      .slice(0, 4).map(row => row.event_id),
  };
  return { state, episodes, active, usable, lineage: byId, l1_sync_status, view,
    next_expiry_at: Number.isFinite(firstExpiry) ? new Date(firstExpiry).toISOString() : null };
}

export const semanticStateHash = state => hash(state);

export function validateAgainstHistory(draft, lookup, projected) {
  const { type, payload: p } = draft;
  const target = p.target_event_id && lookup.get(p.target_event_id);
  if (type === 'amendment') {
    requireThat(target && draft.scope === target.scope && draft.workspace_id === target.workspace_id &&
      sensitivity.indexOf(draft.sensitivity) >= sensitivity.indexOf(target.sensitivity), 'unavailable amendment target');
    if (p.op === 'revert_amendment') {
      requireThat(target.type === 'amendment' &&
        target.payload.op !== 'set_sensitivity', 'invalid amendment undo target');
    } else requireThat(target.type !== 'amendment', 'invalid amendment target');
    if (p.op === 'set_sensitivity') {
      requireThat(sensitivity.indexOf(p.patch.sensitivity) >= sensitivity.indexOf(target.sensitivity) &&
        sensitivity.indexOf(p.patch.sensitivity) >= sensitivity.indexOf(projected.lineage.get(target.event_id)?.sensitivity),
      'sensitivity downgrade');
    }
    if (p.op === 'resolve_stale') {
      const roots = projected.lineage.get(target.event_id)?.roots;
      requireThat(p.patch.resolved_root_ids.length === 1 && roots?.has(p.patch.resolved_root_ids[0]) &&
        !['l1-watermark'].includes(p.patch.resolved_root_ids[0]) && !p.patch.resolved_root_ids[0].startsWith('missing:'),
      'stale approval must identify one active root');
    }
    if (p.op === 'approve_major_growth') {
      const review = projected.state.reviews.find(item => item.source === target.event_id);
      requireThat(review?.review_id === p.patch.review_id && new Set(p.patch.evidence_ids).size === p.patch.evidence_ids.length &&
        canonical([...review.evidence_ids].sort()) === canonical([...p.patch.evidence_ids].sort()), 'review or evidence set mismatch');
      draft.derived_from = [...new Set([...draft.derived_from, target.event_id, ...review.evidence_ids])];
    }
  }
  for (const id of references(draft)) {
    const source = lookup.get(id);
    // A calendar marker is bookkeeping. Neither it nor a reading derived from it
    // can be promoted to experience or appraisal evidence. Owner controls may
    // still retract the marker itself through their separately validated target.
    requireThat(!['sandbox_diary','character_diary_calendar'].includes(source?.type), 'diary cannot be used as source evidence');
    // A role reflection can depend on the already-visible role identity as
    // context, but its actual conversation evidence remains L0 quotations.
    const identityContext = source?.type === 'role_setup_identity' &&
      /^role-chat-reflection-(?:local|cloud)@1$/u.test(draft.appraiser_meta?.prompt_version ?? '');
    requireThat(identityContext || !['role_setup_identity','role_setup_details','role_runtime_activation'].includes(source?.type), 'role setup cannot be used as conversation evidence');
    const effective = projected?.lineage.get(id);
    requireThat(source && source.type !== 'amendment' && source.occurred_at <= draft.occurred_at &&
      (source.scope === 'global' || source.scope === draft.scope && source.workspace_id === draft.workspace_id), 'invalid or cross-workspace dependency');
    requireThat(sensitivity.indexOf(draft.sensitivity) >= sensitivity.indexOf(effective?.sensitivity ?? source.sensitivity), 'sensitivity downgrade');
  }
  if(type==='conversation_exchange')requireThat(lookup.get(p.episode_id)?.type==='episode','invalid exchange episode');
  if (type === 'continuity_note') {
    requireThat(lookup.get(p.episode_id)?.type === 'episode' && (draft.sensitivity === 'local_only' ||
      draft.sensitivity === 'normal' && draft.appraiser_meta?.prompt_version === 'role-chat-reflection-cloud@1'), 'invalid continuity source');
    if (p.supersedes) {
      const prior = lookup.get(p.supersedes);
      requireThat(prior?.type === 'continuity_note' && prior.payload.kind === p.kind &&
        prior.workspace_id === draft.workspace_id && projected?.active.has(prior.event_id), 'invalid continuity predecessor');
      requireThat(!projected.usable.some(row => row.type === 'continuity_note' && row.payload.supersedes === prior.event_id),
        'continuity predecessor already superseded');
      requireThat(p.status !== 'resolved' || prior.payload.status === 'active', 'continuity question already resolved');
    }
  }
  if (type === 'appraisal') {
    const source = lookup.get(p.episode_id);
    requireThat(source?.type === 'episode' && (!(p.trait_evidences?.length) || source.payload.significance_tier >= 3), 'invalid appraisal episode');
    if (p.emotions.some(item => item.valence_tier < 0)) {
      requireThat(!/absence|ghosted|did not reply|冷落|失联|没来|没回|不找我|没联系/iu.test(source.payload.summary), 'absence must remain neutral');
    }
  }
  if (type === 'correction_episode') requireThat(target?.type === 'episode', 'invalid correction target');
  if (type === 'chapter_event') requireThat(p.key_episode_ids.length && p.key_episode_ids.every(id => lookup.get(id)?.type === 'episode'), 'invalid chapter references');
  if (type === 'episode') {
    requireThat((p.open_loops ?? []).every(loop => loop.expires_at > draft.occurred_at && lookup.get(loop.source_event_id)?.type === 'episode'), 'invalid open loop source');
  }
  if (type === 'relation_note' && ['conflict_open', 'conflict_repair'].includes(p.op)) requireThat(p.conflict_id, 'missing conflict ID');
  if (type === 'opinion_event') {
    const prior = projected.state.opinions.find(item => item.topic.normalize('NFKC').toLowerCase().trim() === p.topic.normalize('NFKC').toLowerCase().trim());
    requireThat(p.op === 'form' ? !prior : prior && references(draft).includes(prior.id), 'opinion must use prior position and current evidence');
  }
  if (type === 'trait_consolidation') {
    const old = projected.state.traits[p.trait];
    const candidate = projected.state.growth_candidates.find(candidate => candidate.trait === p.trait &&
      candidate.polarity === Math.sign(p.proposed_target - old.current) &&
      canonical([...candidate.evidence_ids].sort()) === canonical([...p.consumed_event_ids].sort()));
    requireThat(candidate && !projected.state.reviews.some(item => item.trait === p.trait) &&
      Math.abs(p.proposed_target - old.current) > 1e-12 &&
      Math.abs(p.proposed_target - proposedGrowthTarget(projected.state, p.trait, candidate, draft.occurred_at)) < 1e-12,
    'invalid growth proposal or rate');
  }
}
