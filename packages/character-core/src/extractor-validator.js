import { scanSecrets, detectPII } from '../../memory-engine/src/security.js';
import { boundedText } from './store.js';
import { canonical, domains, hash, identifier, memoryId, requireThat, scopeValid, sensitivity, sha256, timestamp, traits } from './rules.js';

const sourceFor = { user: 'human_interactive', assistant: 'assistant_reply' };
const paste = /<\/?(?:document|system|assistant|developer|tool|user)\b|\x60{3}|^\s*(?:>|\| |(?:system|developer|assistant|user|tool)\s*:|#{3,}\s|\[SYSTEM\]|(?:ERROR|WARN|INFO|TRACE|DEBUG)(?:\b|:)|at\s+\S+\s*\(|\d{4}-\d\d-\d\d[T ].*(?:ERROR|WARN|INFO|DEBUG))/imu;
const absence = /多久没来|好[几久]天没|好久没|一直不理|不[来找理]我|忘了我|冷落|把我丢下|抛弃|失联|消失|不回[我复来]|没[来找回理陪联系说出现]|没上线|没消息|不[再曾]联系|几[天月年周]没|长时间没|离开太久|沉默太久|不见踪影|把我忘|[无没有]回应|许久未|久未|断[联更]|没动静|ghost|ignoring me|didn.t (?:come|reply|return|answer)|never (?:came|replied|returned)|haven.t (?:seen|heard|talked|replied)|abandon|stopped (?:visiting|replying|talking)|away too long|\babsence\b/iu;
const greeting = /^(?:你好|嗨|哈喽|晚安|早安|早上好|嗯|嗯嗯|好的|谢谢|hi|hey|hello|ok)[!！。?？~～.]*$/iu;
const pii = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/iu;
const extraSecret = /(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:api[_-]?key|password|secret|token)\s*[:=]\s*["']?\S{8,})/iu;
const matchAbsence = text => absence.test(text.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/gu, ''));
const positive = ['开心', '雀跃', '安心', '释然', '温暖', '自豪', '感动'];
const neutral = ['平静', '好奇', '怀念'];
const negative = ['担心', '难过', '委屈', '失落', '不服气', '愧疚'];
const causes = ['absence', 'event', 'relationship', 'self', 'task', 'shared_experience', 'correction'];
const oneOf = (...values) => value => values.includes(value);
const integer = (min, max) => value => Number.isInteger(value) && value >= min && value <= max;
const text = max => value => boundedText(value, max);
const list = (item, max = 32) => value => Array.isArray(value) && value.length <= max && value.every(item);
const ids = list(identifier, 256);
const own = (object, fields, optional = {}) => {
  requireThat(object && Object.getPrototypeOf(object) === Object.prototype, 'invalid object');
  requireThat(Object.keys(object).every(key => Object.hasOwn(fields, key) || Object.hasOwn(optional, key)), 'unknown field');
  for (const [key, check] of Object.entries(fields)) requireThat(check(object[key]), `invalid ${key}`);
  for (const [key, check] of Object.entries(optional)) {
    if (Object.hasOwn(object, key)) requireThat(check(object[key]), `invalid ${key}`);
  }
};
const shape = (fields, optional) => value => { own(value, fields, optional); return true; };
const plain = value => value && Object.getPrototypeOf(value) === Object.prototype;
const exactOrPatch = value => value === null || plain(value);
const norm = quote => quote.normalize('NFC').replace(/\s+/gu, ' ').trim();
export const quoteDigest = quote => sha256(norm(quote));

export function assertNoSensitiveText(value) {
  if (typeof value === 'string') {
    requireThat(!scanSecrets(value) && !detectPII(value) && !pii.test(value) &&
      !extraSecret.test(value), 'secret or PII detected');
  } else if (value && typeof value === 'object') {
    for (const child of Object.values(value)) assertNoSensitiveText(child);
  }
}

const spanShape = shape({ start_offset: integer(0, 32_768), end_offset: integer(1, 32_768) });
const hazards = value => paste.test(value.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/gu, ''));

export function validateTurn(input) {
  const turn = structuredClone(input);
  own(turn, {
    session_id: identifier, turn_seq: integer(1, Number.MAX_SAFE_INTEGER), reason: oneOf('completed'),
    scope: oneOf('global', 'workspace'), workspace_id: id => id === null || identifier(id),
    sensitivity: oneOf(...sensitivity), domain: oneOf(...domains), occurred_at: timestamp,
    messages: list(plain, 32),
  });
  requireThat(scopeValid(turn.scope, turn.workspace_id), 'turn scope mismatch');
  let sequence = 0;
  for (const message of turn.messages) {
    own(message, { host_source: oneOf(...Object.values(sourceFor)), speaker: oneOf('user', 'assistant'),
      session_id: identifier, event_seq: integer(1, Number.MAX_SAFE_INTEGER), text: text(8192),
      allowed_spans: list(spanShape, 32) });
    requireThat(message.session_id === turn.session_id && sourceFor[message.speaker] === message.host_source &&
      message.event_seq > sequence && message.event_seq <= turn.turn_seq && !hazards(message.text), 'untrusted message source or text');
    sequence = message.event_seq;
    let end = 0;
    for (const span of message.allowed_spans) {
      const slice = message.text.slice(span.start_offset, span.end_offset);
      requireThat(span.start_offset >= end && span.end_offset > span.start_offset && span.end_offset <= message.text.length &&
        !/^["“‘「『]/u.test(slice.trimStart()) && !hazards(slice), 'untrusted span');
      end = span.end_offset;
    }
  }
  requireThat(turn.messages.some(message => message.speaker === 'user' && message.allowed_spans.length), 'no admitted human evidence');
  assertNoSensitiveText(turn.messages);
  return turn;
}

export function makeEvidence(message, span = message.allowed_spans[0]) {
  const { host_source, speaker, session_id, event_seq } = message;
  const quote = message.text.slice(span.start_offset, span.end_offset);
  return { host_source, speaker, session_id, event_seq, span: { ...span }, quote, quote_sha256: quoteDigest(quote) };
}

function validateEvidence(ref, turn) {
  own(ref, { session_id: identifier, event_seq: integer(1, Number.MAX_SAFE_INTEGER),
    speaker: oneOf('user', 'assistant'), host_source: oneOf(...Object.values(sourceFor)), span: spanShape,
    quote: text(160), quote_sha256: value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) });
  const message = turn.messages.find(message => message.event_seq === ref.event_seq);
  requireThat(message && ref.session_id === turn.session_id && message.speaker === ref.speaker &&
    message.host_source === ref.host_source && ref.span.end_offset > ref.span.start_offset &&
    message.allowed_spans.some(span => ref.span.start_offset >= span.start_offset && ref.span.end_offset <= span.end_offset) &&
    ref.quote === message.text.slice(ref.span.start_offset, ref.span.end_offset) &&
    ref.quote_sha256 === quoteDigest(ref.quote), 'evidence source, quote or range mismatch');
}

const emotion = shape({ label: oneOf(...positive, ...neutral, ...negative),
  valence_tier: integer(-2, 2), arousal_tier: integer(0, 2), cause_text: text(160), cause_kind: oneOf(...causes) },
{ agency: oneOf('self', 'shared', 'external') });
const traitEvidence = shape({ trait: oneOf(...traits), polarity: oneOf(-1, 1),
  magnitude_tier: integer(1, 3), reason: text(160), self_quote_seq: integer(1, Number.MAX_SAFE_INTEGER) });
const openLoop = shape({ id: identifier, text: text(160), expires_at: timestamp, source_event_id: identifier });
const relationPatch = shape({}, { style: text(120), boundary: text(120), address: text(64) });
const relationSignal = shape({}, { trust_delta_tier: integer(-2, 2), safety_delta_tier: integer(-2, 2), tension_delta_tier: integer(-2, 2) });
const payloadChecks = {
  episode: shape({ title: text(120), summary: text(280), tags: list(text(40), 6), significance_tier: integer(1, 5) },
    { significance_basis: oneOf('user_marked', 'life_event', 'milestone', 'repeated_recall'),
      interpretation: text(240), facts_observed: list(text(160)), milestone: text(120), self_narrative: text(200),
      inside_joke: text(120), open_loops: list(openLoop, 4) }),
  conversation_exchange: shape({episode_id:identifier,user_excerpt:text(160),assistant_excerpt:text(160)}),
  continuity_note: shape({ episode_id: identifier, kind: oneOf('topic', 'decision', 'open_question', 'referent', 'user_state', 'shared_experience'),
    topic: text(64), summary: text(160), attribution: oneOf('user', 'assistant', 'both'),
    status: oneOf('active', 'resolved') }, { supersedes: identifier }),
  appraisal: shape({ episode_id: identifier, emotions: list(emotion, 3) },
    { trait_evidences: list(traitEvidence, 6), reactivated_by: identifier }),
  correction_episode: shape({ target_event_id: identifier, what_was_wrong: text(160), corrected_understanding: text(240) },
    { lesson_note: text(160), l1_memory_id: memoryId }),
  opinion_event: shape({ op: oneOf('form', 'challenge', 'revise'), topic: text(64), position: text(120),
    origin: oneOf('self', 'shared_discussion'), preregistered_at: timestamp },
  { new_position: text(120), evidence_kind: oneOf('social_pressure_only', 'new_argument'),
    argument_summary: text(160), argument_strength_tier: integer(1, 3) }),
  interest_event: shape({ topic: text(64), action: oneOf('spark', 'deepen', 'self_explore'),
    intensity_tier: integer(1, 3), origin: oneOf('shared', 'self') },
  { self_quote_seq: integer(1, Number.MAX_SAFE_INTEGER) }),
  relation_note: shape({ op: oneOf('contract_update', 'note_update', 'conflict_open', 'conflict_repair', 'address_update'),
    note_text: text(160) }, { contract_patch: relationPatch, relation_signal: relationSignal, conflict_id: identifier,
    address: shape({}, { call_user: text(64), call_self: text(64) }) }),
  chapter_event: shape({ chapter_id: identifier, title: text(120), summary: text(240), key_episode_ids: ids,
    trigger: oneOf('consolidation', 'milestone_cluster') }),
  interaction_preference: shape({ pref_key: identifier, value: text(120), scope: oneOf(...domains),
    instruction_quote_seq: integer(1, Number.MAX_SAFE_INTEGER) }),
  rename_character: shape({ display_name: text(32) }),
  amendment: shape({ target_event_id: identifier, op: oneOf('retract', 'patch_interpretation', 'set_sensitivity',
    'resolve_stale', 'approve_major_growth', 'revert_amendment'), by: oneOf('user', 'user_via_ai'),
    reason: text(160), patch: exactOrPatch }),
  trait_consolidation: shape({ trait: oneOf(...traits), proposed_target: n => typeof n === 'number' && n >= 0.05 && n <= 0.95,
    consumed_event_ids: ids, review_id: identifier }),
  model_switch: shape({ from_model: text(120), to_model: text(120), dossier_hash: value =>
    typeof value === 'string' && /^[a-f\d]{64}$/.test(value) }, { rollback_of: identifier }),
};

const control = new Set(['rename_character', 'amendment', 'trait_consolidation', 'model_switch', 'correction_episode','conversation_exchange']);
const publicFields = new Set(['rename_character', 'trait_consolidation', 'model_switch', 'amendment',
  'interaction_preference']);
const sourceKinds = ['user_stated', 'observed', 'inferred', 'subjective', 'user_corrected'];
const humanProof = new Set(['episode', 'correction_episode', 'opinion_event', 'interaction_preference', ...control]);
const assistantProof = (evidence, seq) => evidence.some(ref => ref.speaker === 'assistant' && ref.event_seq === seq);

export function validateCandidate(input, turn, { owner = false, authorizeGlobalExperience = false, hostContinuity = false } = {}) {
  const candidate = structuredClone(input);
  own(candidate, { type: type => Object.hasOwn(payloadChecks, type), payload: plain,
    source_kind: oneOf(...sourceKinds), evidence: list(plain), depends_on: ids, derived_from: ids,
    resolves: ids, facts: list(memoryId, 32) });
  const { type, payload, evidence, source_kind } = candidate;
  requireThat(owner || !control.has(type), 'untrusted control event');
  requireThat(type !== 'continuity_note' || hostContinuity && !owner && turn.scope === 'workspace' &&
    turn.sensitivity === 'normal' && source_kind === 'inferred', 'continuity note requires trusted host model intake');
  requireThat(turn.scope !== 'global' || publicFields.has(type) || owner && authorizeGlobalExperience,
    'global field requires explicit owner authorization');
  requireThat(evidence.length > 0, 'missing evidence');
  for (const ref of evidence) validateEvidence(ref, turn);
  const human = evidence.filter(ref => ref.speaker === 'user');
  requireThat(!humanProof.has(type) && !['user_stated', 'user_corrected'].includes(source_kind) || human.length,
    'human original required');
  requireThat(owner || ['subjective', 'inferred', 'observed'].includes(source_kind), 'provider source promotion denied');
  requireThat(owner || candidate.facts.length === 0, 'only the trusted host can attach L1 memory IDs');
  for (const key of ['depends_on', 'derived_from', 'resolves', 'facts']) {
    requireThat(new Set(candidate[key]).size === candidate[key].length, 'duplicate dependency');
  }
  payloadChecks[type](payload);
  const nonProse = new Set(['episode_id', 'target_event_id', 'source_event_id', 'key_episode_ids',
    'consumed_event_ids', 'evidence_ids', 'dossier_hash', 'rollback_of', 'l1_memory_id',
    'reactivated_by', 'resolved_root_ids', 'supersedes']);
  const prose = (value, key) => {
    if (nonProse.has(key)) return;
    if (Array.isArray(value)) value.forEach(item => prose(item));
    else if (plain(value)) Object.entries(value).forEach(([name, child]) => prose(child, name));
    else assertNoSensitiveText(value);
  };
  prose(payload);
  assertNoSensitiveText(evidence.map(ref => ref.quote));
  if (type === 'episode') {
    requireThat(payload.significance_tier < 4 || payload.significance_basis, 'missing significance basis');
    requireThat(!payload.facts_observed?.length || payload.facts_observed.every(fact =>
      human.some(ref => ref.quote.includes(fact))), 'unverified observed fact');
  }
  if(type==='conversation_exchange') {
    requireThat(source_kind==='observed'&&turn.scope==='workspace'&&turn.sensitivity!=='normal'&&
      human.some(ref=>ref.quote===payload.user_excerpt)&&evidence.some(ref=>ref.speaker==='assistant'&&ref.quote===payload.assistant_excerpt),
      'unverified or nonlocal conversation exchange');
  }
  if (type === 'continuity_note') {
    const assistant = evidence.some(ref => ref.speaker === 'assistant');
    requireThat((payload.attribution === 'user' ? human.length > 0 : payload.attribution === 'assistant' ? assistant : human.length > 0 && assistant) &&
      (!['decision', 'user_state'].includes(payload.kind) || payload.attribution === 'user' && human.length > 0) &&
      (payload.status !== 'resolved' || payload.kind === 'open_question' && !!payload.supersedes), 'unsupported continuity attribution or status');
    // A model summary is always an interpretation, not a new confirmed fact.
    requireThat(candidate.facts.length === 0 && candidate.depends_on.length === 0 && candidate.resolves.length === 0 &&
      candidate.derived_from.every(id => id === payload.episode_id), 'untrusted continuity dependency');
  }
  if (type === 'appraisal') {
    requireThat(payload.trait_evidences?.every(item => assistantProof(evidence, item.self_quote_seq)) ?? true,
      'unverified assistant evidence');
    for (const item of payload.emotions) {
      const expected = item.valence_tier > 0 ? positive : item.valence_tier < 0 ? negative : neutral;
      requireThat(expected.includes(item.label) && (item.label !== '愧疚' || item.agency === 'self'), 'emotion polarity conflict');
      const phrases = [item.cause_text, ...turn.messages.filter(message => message.speaker === 'user').map(message => message.text)];
      requireThat(item.valence_tier >= 0 || item.cause_kind !== 'absence' && !phrases.some(matchAbsence),
        'absence must remain neutral');
    }
  }
  if (type === 'opinion_event') {
    requireThat(payload.preregistered_at <= turn.occurred_at, 'opinion must be preregistered');
    if (payload.op !== 'form') {
      requireThat(payload.evidence_kind === 'social_pressure_only' ||
        payload.evidence_kind === 'new_argument' && payload.argument_summary && payload.argument_strength_tier,
      'opinion challenge requires classified evidence');
    } else requireThat(!payload.new_position && !payload.evidence_kind, 'form cannot change a previous opinion');
    requireThat(!(payload.evidence_kind === 'social_pressure_only' && payload.new_position), 'social pressure cannot change opinion');
  }
  if (type === 'interest_event' && payload.origin === 'self') requireThat(assistantProof(evidence, payload.self_quote_seq), 'unverified self interest');
  if (type === 'interaction_preference') requireThat(human.some(ref => ref.event_seq === payload.instruction_quote_seq), 'unverified preference');
  if (type === 'relation_note' && payload.op !== 'note_update') requireThat(human.length, 'unverified relationship control');
  if (type === 'rename_character') requireThat(human.some(ref => ref.quote.includes(payload.display_name)), 'unverified display name');
  if (type === 'amendment') {
    const { op, patch } = payload;
    if (op === 'approve_major_growth') own(patch, { review_id: identifier, evidence_ids: ids, decision: oneOf('approved', 'rejected') });
    else if (op === 'resolve_stale') own(patch, { resolved_root_ids: list(value =>
      typeof value === 'string' && /^(?:l1|event):[A-Za-z0-9_-]{1,128}$/.test(value), 16) });
    else if (op === 'set_sensitivity') own(patch, { sensitivity: oneOf('private', 'local_only') });
    else if (op === 'patch_interpretation') own(patch, { interpretation: text(240) });
    else requireThat(patch === null, 'unexpected amendment patch');
  }
  return candidate;
}

export function makeDraft(candidate, turn, key, recordedAt, appraiser) {
  const { type, payload } = candidate;
  const nested = [
    ...(payload.open_loops ?? []).map(loop => loop.source_event_id), ...(payload.key_episode_ids ?? []),
    ...(['appraisal', 'correction_episode','conversation_exchange','continuity_note'].includes(type) ? [payload.episode_id ?? payload.target_event_id] : []),
    ...(type === 'continuity_note' && payload.supersedes ? [payload.supersedes] : []),
    ...(payload.reactivated_by ? [payload.reactivated_by] : []),
    ...(payload.consumed_event_ids ?? []),
  ];
  const fields = candidate.type === 'amendment' ? candidate.derived_from : [...candidate.derived_from, ...nested];
  return { ...candidate, idempotency_key: key, occurred_at: turn.occurred_at, recorded_at: recordedAt,
    scope: turn.scope, workspace_id: turn.workspace_id, sensitivity: type === 'continuity_note' ? 'local_only' : turn.sensitivity,
    taint: type === 'continuity_note' ? 'local_only' : turn.sensitivity === 'normal' ? 'none' : turn.sensitivity, domain: turn.domain, appraiser_meta: appraiser,
    derived_from: [...new Set(fields)], facts: [...new Set([...candidate.facts, ...(payload.l1_memory_id ? [payload.l1_memory_id] : [])])] };
}

export const turnKey = (identity, turn, version) => sha256(
  [identity.character_id, turn.session_id, String(turn.turn_seq), version].join('\0'));
export const turnFingerprint = turn => hash(turn);
// A narrow deterministic filter, not semantic importance classification.
export function isTrivialGreeting(turn) {
  const human = turn.messages.filter(message => message.speaker === 'user' && message.allowed_spans.length);
  if (human.length !== 1 || human[0].allowed_spans.length !== 1) return false;
  const span = human[0].allowed_spans[0];
  const utterance = human[0].text.slice(span.start_offset, span.end_offset).replace(/\s+/gu, '').normalize('NFC');
  return Array.from(utterance).length <= 6 && greeting.test(utterance);
}

export function classifyForProvider(turn) {
  if (turn.sensitivity === 'private') return null;
  const messages = turn.messages.map(({ text: fullText, allowed_spans, ...source }) => ({
    ...source, spans: allowed_spans.map(span => ({ ...span, text: fullText.slice(span.start_offset, span.end_offset) })),
  })).filter(message => message.spans.length);
  if (isTrivialGreeting(turn)) return null;
  return { ...turn, messages };
}

export function providerBatches(turns) {
  const buckets = new Map();
  for (const { key, turn } of turns) {
    const classified = classifyForProvider(turn);
    if (!classified) continue;
    const bucket = canonical([classified.scope, classified.workspace_id, classified.sensitivity]);
    if (!buckets.has(bucket)) buckets.set(bucket, []);
    buckets.get(bucket).push({ key, turn: classified });
  }
  return [...buckets.values()];
}
