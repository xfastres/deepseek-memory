// Memory record and change-proposal schema for the Git ledger (phase 1: L1 atoms only).
// Every validator throws on malformed input; nothing here touches disk.

import { createHash, randomUUID } from 'node:crypto';

export const LAYERS = Object.freeze(['L1']);
export const MEMORY_TYPES = Object.freeze(['fact', 'preference', 'constraint', 'decision', 'goal', 'event', 'open_loop', 'hypothesis']);
export const MEMORY_STATUSES = Object.freeze(['active', 'superseded', 'retracted']);
export const SCHEMA_VERSION = 2;
export const MIN_SUPPORTED_SCHEMA_VERSION = 1;
export const CHANGE_TYPES = Object.freeze(['ADD', 'UPDATE', 'RETRACT', 'SUPERSEDE', 'MERGE', 'UNDO']);
export const MEMORY_TIERS = Object.freeze(['core', 'detail']);
export const MEMORY_SENSITIVITIES = Object.freeze(['normal', 'private']);
export const RESOLUTION_KINDS = Object.freeze(['correction', 'evolution']);
export const AUTHORIZATION_KINDS = Object.freeze(['explicit-turn', 'auto-policy', 'trusted-ui', 'bundle-restore']);
export const SOURCE_KINDS = Object.freeze(['user-explicit', 'session-extraction', 'user-correction', 'agent-inference']);
// Mnemon categories map onto memory types; unknown categories become 'fact'.
export const CATEGORY_TO_TYPE = Object.freeze({
  preference: 'preference',
  decision: 'decision',
  fact: 'fact',
  insight: 'hypothesis',
  context: 'event',
  general: 'fact',
});
export const TYPE_TO_CATEGORY = Object.freeze({
  preference: 'preference',
  decision: 'decision',
  fact: 'fact',
  constraint: 'context',
  goal: 'context',
  event: 'context',
  open_loop: 'context',
  hypothesis: 'insight',
});

export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

export class SchemaError extends Error {
  constructor(message, { code, details } = {}) {
    super(message);
    this.name = 'SchemaError';
    this.code = code;
    this.details = details;
  }
}

function text(value, label, max = 8192) {
  if (typeof value !== 'string') throw new SchemaError(`${label} must be a string`);
  const trimmed = value.trim();
  if (trimmed === '') throw new SchemaError(`${label} is required`);
  if (trimmed.length > max) throw new SchemaError(`${label} exceeds ${max} characters`);
  return trimmed;
}

function optionalText(value, label, max) {
  return value === undefined || value === null ? undefined : text(value, label, max);
}

function oneOf(value, allowed, label) {
  if (!allowed.includes(value)) throw new SchemaError(`${label} must be one of ${allowed.join(', ')}; got ${String(value)}`);
  return value;
}

function id(value, label) {
  if (typeof value !== 'string' || !ID_RE.test(value)) throw new SchemaError(`${label} must match ${ID_RE}`);
  return value;
}

function stringList(value, label, max) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new SchemaError(`${label} must be an array`);
  if (value.length > max) throw new SchemaError(`${label} accepts at most ${max} values`);
  return Array.from(value, (item, index) => text(item, `${label}[${index}]`, 200));
}

function isoTime(value, label) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new SchemaError(`${label} must be an ISO-8601 time`);
  return new Date(value).toISOString();
}

/** One pointer into the authoritative DSH Session log. Never a copy of the text. */
export function validateSourceRef(value, label = 'source_ref') {
  if (typeof value !== 'object' || value === null) throw new SchemaError(`${label} must be an object`);
  const sessionId = text(value.session_id, `${label}.session_id`, 256);
  const seq = value.event_seq;
  if (!Number.isSafeInteger(seq) || seq < 0 || Object.is(seq, -0)) throw new SchemaError(`${label}.event_seq must be a safe non-negative integer`);
  const out = { session_id: sessionId, event_seq: seq };
  if (value.event_type !== undefined) out.event_type = text(value.event_type, `${label}.event_type`, 64);
  if (value.quote_sha256 !== undefined) {
    if (typeof value.quote_sha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(value.quote_sha256)) throw new SchemaError(`${label}.quote_sha256 must be hex sha256`);
    out.quote_sha256 = value.quote_sha256;
  }
  return out;
}

function sourceRefs(value = []) {
  if (!Array.isArray(value)) throw new SchemaError('source_refs must be an array');
  return Array.from(value, (ref, i) => validateSourceRef(ref, `source_refs[${i}]`));
}

export function validateSchemaVersion(version) {
  if (!Number.isInteger(version) || version < MIN_SUPPORTED_SCHEMA_VERSION || version > SCHEMA_VERSION) {
    throw new SchemaError('unsupported schema_version', { code: 'SCHEMA_VERSION_UNSUPPORTED', details: { version } });
  }
  return version;
}

function objectWithKeys(value, keys, label) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      || Object.keys(value).some(key => !keys.includes(key))) {
    throw new SchemaError(label + ' must be an object with only the supported fields');
  }
}

export function validateAuthorization(value, label = 'authorization') {
  objectWithKeys(value, ['kind', 'actor', 'issued_at', 'turn_ref', 'reason'], label);
  const auth = { kind: oneOf(value.kind, AUTHORIZATION_KINDS, label + '.kind') };
  if (value.actor !== undefined) auth.actor = oneOf(value.actor, ['user', 'agent', 'system'], label + '.actor');
  if (value.issued_at !== undefined) auth.issued_at = isoTime(value.issued_at, label + '.issued_at');
  if (value.turn_ref !== undefined) auth.turn_ref = validateSourceRef(value.turn_ref, label + '.turn_ref');
  if (value.reason !== undefined) auth.reason = text(value.reason, label + '.reason', 512);
  return auth;
}

function trustedWithoutRefs(auth) {
  return auth?.kind === 'trusted-ui' || auth?.kind === 'bundle-restore';
}

function slotKey(value) {
  if (typeof value !== 'string') throw new SchemaError('slot_key must be a string');
  const key = value.trim();
  if (!/^[^\s\x00-\x1f\x7f]{1,128}$/u.test(key)) throw new SchemaError('invalid slot_key');
  return key;
}

function idList(value, label) {
  if (!Array.isArray(value) || value.length > 20) throw new SchemaError(label + ' must be an array of at most 20 IDs');
  const ids = Array.from(value, item => id(item, label));
  if (new Set(ids).size !== ids.length) throw new SchemaError(label + ' contains duplicate IDs');
  return ids;
}

function metadata(value) {
  return {
    tier: value.tier == null ? value.tier : oneOf(value.tier, MEMORY_TIERS, 'tier'),
    sensitivity: value.sensitivity == null ? value.sensitivity : oneOf(value.sensitivity, MEMORY_SENSITIVITIES, 'sensitivity'),
    resolution_kind: value.resolution_kind == null ? value.resolution_kind : oneOf(value.resolution_kind, RESOLUTION_KINDS, 'resolution_kind'),
    authorization: value.authorization == null ? value.authorization : validateAuthorization(value.authorization),
    slot_key: value.slot_key == null ? value.slot_key : slotKey(value.slot_key),
    related_ids: value.related_ids === undefined ? undefined : idList(value.related_ids, 'related_ids'),
  };
}

function validateScores({ confidence, importance }) {
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new SchemaError('confidence must be within 0..1');
  if (!Number.isInteger(importance) || importance < 1 || importance > 5) throw new SchemaError('importance must be an integer 1..5');
}

function validateInterval(from, to) {
  if (from != null && to != null && Date.parse(to) < Date.parse(from)) {
    throw new SchemaError('valid_to precedes valid_from');
  }
}

/** Validate and normalize one memory record. Returns a fresh plain object. */
export function validateMemory(value) {
  if (typeof value !== 'object' || value === null) throw new SchemaError('memory must be an object');
  const m = {
    schema_version: validateSchemaVersion(value.schema_version === undefined ? 1 : value.schema_version),
    ...metadata(value),
    merged_from_ids: idList(value.merged_from_ids === undefined ? [] : value.merged_from_ids, 'merged_from_ids'),
    memory_id: id(value.memory_id, 'memory_id'),
    owner_id: text(value.owner_id, 'owner_id', 128),
    layer: oneOf(value.layer, LAYERS, 'layer'),
    type: oneOf(value.type, MEMORY_TYPES, 'type'),
    content: text(value.content, 'content'),
    status: oneOf(value.status, MEMORY_STATUSES, 'status'),
    source_kind: oneOf(value.source_kind, SOURCE_KINDS, 'source_kind'),
    confidence: value.confidence,
    scope: optionalText(value.scope, 'scope', 256) ?? 'global',
    tags: stringList(value.tags, 'tags', 20),
    entities: stringList(value.entities, 'entities', 50),
    source_refs: sourceRefs(value.source_refs),
    valid_from: isoTime(value.valid_from, 'valid_from'),
    valid_to: value.valid_to === null || value.valid_to === undefined ? null : isoTime(value.valid_to, 'valid_to'),
    supersedes_id: value.supersedes_id === null || value.supersedes_id === undefined ? null : id(value.supersedes_id, 'supersedes_id'),
    superseded_by_id: value.superseded_by_id === null || value.superseded_by_id === undefined ? null : id(value.superseded_by_id, 'superseded_by_id'),
    importance: value.importance ?? 3,
    created_at: isoTime(value.created_at, 'created_at'),
    updated_at: isoTime(value.updated_at, 'updated_at'),
    last_change_id: id(value.last_change_id, 'last_change_id'),
  };
  m.tier ??= 'detail';
  m.sensitivity ??= null;
  m.resolution_kind ??= null;
  m.authorization ??= null;
  m.slot_key ??= null;
  m.related_ids ??= [];
  if (m.related_ids.includes(m.memory_id) || m.merged_from_ids.includes(m.memory_id)) throw new SchemaError('a memory cannot reference itself');
  if (m.resolution_kind !== null && m.status !== 'superseded') throw new SchemaError('resolution_kind requires superseded status');
  validateInterval(m.valid_from, m.valid_to);
  validateScores(m);
  if (m.source_kind === 'agent-inference' && m.type !== 'hypothesis') {
    throw new SchemaError('agent-inference memories must be typed hypothesis; a model guess is not a user fact');
  }
  if (m.status === 'active' && m.source_refs.length === 0 && !trustedWithoutRefs(m.authorization)) {
    throw new SchemaError('an active memory needs at least one source_ref into a DSH Session');
  }
  return m;
}

function baselineTargets(value, min, max) {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new SchemaError('invalid number of targets');
  const targets = Array.from(value, item => {
    objectWithKeys(item, ['memory_id', 'expected_base_change_id'], 'target');
    return { memory_id: id(item.memory_id, 'memory_id'), expected_base_change_id: id(item.expected_base_change_id, 'expected_base_change_id') };
  });
  if (new Set(targets.map(t => t.memory_id)).size !== targets.length) throw new SchemaError('duplicate target memory_id');
  return targets;
}

const forbiddenFields = {
  ADD: ['target_memory_id', 'expected_base_change_id', 'targets', 'target_change_id', 'resolution_kind'],
  UPDATE: ['targets', 'target_change_id', 'resolution_kind'],
  RETRACT: ['content', 'targets', 'target_change_id', 'resolution_kind'],
  SUPERSEDE: ['targets', 'target_change_id'],
  MERGE: ['target_memory_id', 'expected_base_change_id', 'target_change_id', 'resolution_kind'],
  UNDO: ['content', 'resolution_kind', 'valid_from', 'valid_to', 'slot_key', 'related_ids', 'tier', 'sensitivity'],
};

/**
 * A change proposal is what an extractor, a user correction, or a Mnemon tool
 * call hands to the writer. It is NOT yet a memory. `idempotency_key` is the
 * caller's own stable key; replaying the same key never writes twice.
 */
export function validateProposal(value) {
  if (typeof value !== 'object' || value === null) throw new SchemaError('proposal must be an object');
  const changeType = oneOf(value.change_type, CHANGE_TYPES, 'change_type');
  for (const field of forbiddenFields[changeType]) {
    if (value[field] !== undefined) throw new SchemaError(changeType + ' does not accept ' + field);
  }
  const p = {
    schema_version: value.schema_version === undefined ? undefined : validateSchemaVersion(value.schema_version),
    ...metadata(value),
    valid_from: value.valid_from === undefined ? undefined : isoTime(value.valid_from, 'valid_from'),
    valid_to: value.valid_to == null ? value.valid_to : isoTime(value.valid_to, 'valid_to'),
    idempotency_key: text(value.idempotency_key, 'idempotency_key', 256),
    change_type: changeType,
    owner_id: text(value.owner_id, 'owner_id', 128),
    target_memory_id: value.target_memory_id === undefined || value.target_memory_id === null ? null : id(value.target_memory_id, 'target_memory_id'),
    expected_base_change_id: value.expected_base_change_id === undefined || value.expected_base_change_id === null ? null : id(value.expected_base_change_id, 'expected_base_change_id'),
    content: optionalText(value.content, 'content'),
    type: value.type === undefined ? undefined : oneOf(value.type, MEMORY_TYPES, 'type'),
    source_kind: oneOf(value.source_kind, SOURCE_KINDS, 'source_kind'),
    confidence: value.confidence === undefined ? (value.source_kind === 'user-explicit' || value.source_kind === 'user-correction' ? 0.95 : 0.6) : value.confidence,
    importance: value.importance === undefined ? 3 : value.importance,
    scope: optionalText(value.scope, 'scope', 256),
    tags: value.tags === undefined && changeType === 'MERGE' ? undefined : stringList(value.tags, 'tags', 20),
    entities: value.entities === undefined && changeType === 'MERGE' ? undefined : stringList(value.entities, 'entities', 50),
    source_refs: sourceRefs(value.source_refs),
    reason: optionalText(value.reason, 'reason', 4000),
    actor: oneOf(value.actor ?? 'agent', ['user', 'agent', 'system'], 'actor'),
    user_confirmed: value.user_confirmed === true,
  };
  validateScores(p);
  validateInterval(p.valid_from, p.valid_to);
  if (['ADD', 'UPDATE', 'SUPERSEDE', 'MERGE'].includes(changeType) && p.content === undefined) {
    throw new SchemaError(changeType + ' requires content');
  }
  if (changeType === 'ADD') {
    if (!p.source_refs.length && !trustedWithoutRefs(p.authorization)) throw new SchemaError('ADD requires at least one source_ref');
    if (p.source_kind === 'agent-inference' && p.type !== 'hypothesis') throw new SchemaError('agent-inference requires hypothesis');
  } else if (changeType === 'MERGE') {
    p.targets = baselineTargets(value.targets, 2, 20);
  } else if (changeType === 'UNDO') {
    p.target_change_id = id(value.target_change_id, 'target_change_id');
    if (value.targets !== undefined && (value.target_memory_id !== undefined || value.expected_base_change_id !== undefined)) {
      throw new SchemaError('UNDO accepts only one form of target baselines');
    }
    p.targets = baselineTargets(value.targets === undefined
      ? [{ memory_id: p.target_memory_id, expected_base_change_id: p.expected_base_change_id }] : value.targets, 1, 21);
  } else if (p.target_memory_id === null) {
    throw new SchemaError(changeType + ' requires target_memory_id');
  }
  // Keep normalized proposals valid inputs, including UNDO's canonical array form.
  for (const key of forbiddenFields[changeType]) delete p[key];
  if (changeType === 'UNDO') {
    delete p.target_memory_id;
    delete p.expected_base_change_id;
  }
  return p;
}

export function newMemoryId(now = new Date()) {
  const stamp = now.toISOString().slice(0, 10).replaceAll('-', '');
  return `M-${stamp}-${randomUUID().slice(0, 8)}`;
}

export function newChangeId(now = new Date()) {
  const stamp = now.toISOString().replace(/[-:.TZ]/gu, '').slice(0, 14);
  return `MC-${stamp}-${randomUUID().slice(0, 8)}`;
}

export function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

/** Deterministic JSON for files and digests: sorted keys, 2-space indent, trailing newline. */
export function canonicalJson(value) {
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`;
}

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortKeys(value[key])]));
  }
  return value;
}
