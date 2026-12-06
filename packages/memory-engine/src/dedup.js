import { canonicalJson } from '../../provider-git-ledger/src/schema.js';
import { detectPII } from './security.js';

export function normalizeLiteral(value) {
  return value.normalize('NFC').replace(/\r\n?/gu, '\n').replace(/\s+/gu, ' ').trim();
}

function semanticFields(record) {
  return {
    content: normalizeLiteral(record.content),
    type: record.type,
    scope: record.scope ?? 'global',
    tier: record.tier ?? 'detail',
    valid_from: record.valid_from == null ? null : new Date(record.valid_from).toISOString(),
    valid_to: record.valid_to == null ? null : new Date(record.valid_to).toISOString(),
    sensitivity: record.sensitivity ?? 'normal',
    tags: (record.tags ?? []).map(normalizeLiteral),
    entities: (record.entities ?? []).map(normalizeLiteral),
    slot_key: record.slot_key == null ? null : normalizeLiteral(record.slot_key),
    related_ids: (record.related_ids ?? []).map(normalizeLiteral),
  };
}

export function isUnchanged(current, proposed) {
  return canonicalJson(semanticFields(current)) === canonicalJson(semanticFields(proposed));
}

export function isValidAt(record, now) {
  return (record.valid_from == null || Date.parse(record.valid_from) <= now)
    && (record.valid_to == null || now < Date.parse(record.valid_to));
}

export function inScope(recordScope, workspaceId, requested = 'all') {
  const authorized = recordScope === 'global' || (workspaceId != null && recordScope === 'workspace:' + workspaceId);
  return authorized && (requested === 'all' || requested === recordScope);
}

export function isEffectivelyPrivate(record) {
  return !!record && (record.sensitivity === 'private'
    || Boolean(detectPII([record.content, record.tags, record.entities, record.slot_key])));
}

export function isVisible(record, { ownerId, workspaceId }, now, scope = 'all', type) {
  return !!record && record.owner_id === ownerId && record.status === 'active'
    && inScope(record.scope, workspaceId, scope) && (type === undefined || record.type === type)
    && isValidAt(record, now) && !isEffectivelyPrivate(record);
}

export function privateReceipt(op = 'save') {
  return { ok: true, op, status: 'saved_private', sensitivity: 'private', savedTier: 'detail',
    includedInCard: false, notice: '已按隐私条目保存，不进核心卡' };
}

const qualifiers = values => JSON.stringify([...new Set((values ?? []).map(normalizeLiteral))].sort());

function exact(candidate, existing, now) {
  return candidate.owner_id === existing.owner_id && candidate.scope === existing.scope && candidate.type === existing.type
    && normalizeLiteral(candidate.content) === normalizeLiteral(existing.content)
    && (candidate.slot_key == null ? null : normalizeLiteral(candidate.slot_key))
      === (existing.slot_key == null ? null : normalizeLiteral(existing.slot_key))
    && (candidate.valid_to == null ? null : Date.parse(candidate.valid_to))
      === (existing.valid_to == null ? null : Date.parse(existing.valid_to))
    && qualifiers(candidate.entities) === qualifiers(existing.entities)
    && qualifiers(candidate.tags) === qualifiers(existing.tags)
    && isValidAt(candidate, now) && isValidAt(existing, now);
}

const negation = /(?:不要|不用|不再|不使用|不能|禁止|从不|没有|不是)|\b(?:do(?:es)? not|not|never|no|avoid|without|cannot|don['’]t|doesn['’]t|can['’]t)\b/giu;
const lexical = (text) => normalizeLiteral(text).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function bigramOverlap(left, right) {
  const bigrams = (value) => {
    const chars = [...value];
    return new Set(chars.slice(1).map((char, i) => chars[i] + char));
  };
  const a = bigrams(left);
  const b = bigrams(right);
  if (!a.size || !b.size) return 0;
  let intersection = 0;
  for (const gram of a) if (b.has(gram)) intersection += 1;
  return 2 * intersection / (a.size + b.size);
}

function conflictText(content) {
  return {
    literal: lexical(content),
    topic: lexical(content.replace(negation, match => match === '不用' || match === '不使用' ? '用' : '')),
  };
}

function rankConflict(candidate, record, a) {
  const b = conflictText(record.content);
  const slotMatch = candidate.slot_key != null && record.slot_key != null
    && normalizeLiteral(candidate.slot_key) === normalizeLiteral(record.slot_key);
  const polarityFlip = a.topic !== '' && a.topic === b.topic && (a.literal !== a.topic) !== (b.literal !== b.topic);
  const overlap = bigramOverlap(a.literal, b.literal);
  const similar = candidate.type === record.type && a.literal !== '' && b.literal !== ''
    && (a.literal.includes(b.literal) || b.literal.includes(a.literal) || overlap >= 0.6);
  return slotMatch || polarityFlip || similar ? { record, slotMatch, polarityFlip, overlap } : null;
}

function compareConflicts(a, b) {
  const priority = Number(b.slotMatch) - Number(a.slotMatch)
    || Number(b.polarityFlip) - Number(a.polarityFlip) || b.overlap - a.overlap;
  if (priority) return priority;
  return Number(a.record.memory_id > b.record.memory_id) - Number(a.record.memory_id < b.record.memory_id);
}

export function classifySave(candidate, records, context, now) {
  let duplicate;
  let privateMatch;
  const possible = [];
  const candidateText = conflictText(candidate.content);
  for (const record of records) {
    if (record.owner_id !== context.ownerId || record.status !== 'active'
        || !inScope(record.scope, context.workspaceId) || !isValidAt(record, now)) continue;
    if (record.scope !== candidate.scope) continue;
    const hidden = isEffectivelyPrivate(record);
    if (exact(candidate, record, now)) {
      if (hidden) privateMatch ??= record;
      else duplicate ??= record;
    }
    if (!hidden) {
      const match = rankConflict(candidate, record, candidateText);
      if (match) possible.push(match);
    }
  }
  if (duplicate) return { code: 'DUPLICATE_EXISTS', record: duplicate };
  if (possible.length) return { code: 'POSSIBLE_CONFLICT', records: possible.sort(compareConflicts).slice(0, 2).map(match => match.record) };
  if (privateMatch) return { code: 'PRIVATE_NOOP', record: privateMatch };
  return null;
}
