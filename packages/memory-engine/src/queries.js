import { sha256 } from '../../provider-git-ledger/src/schema.js';
import { inScope, isEffectivelyPrivate, isValidAt, isVisible, bigramOverlap, normalizeLiteral } from './dedup.js';
import { EngineError } from './errors.js';
import { detectPII, redactSecrets, scanSecrets } from './security.js';
import { isSafeRelativePath } from './tools.js';

const unknown = () => { throw new EngineError('HANDLE_UNKNOWN'); };
const stale = () => { throw new EngineError('STALE_REF'); };
const rowScope = row => row.scope ?? (typeof row.workspaceId === 'string' ? 'workspace:' + row.workspaceId : undefined);
const rowOwner = row => row.ownerId ?? row.owner_id;
const rowSession = row => row.sessionId ?? row.session_id;
const roleOf = row => {
  const event = row.eventType ?? row.event_type;
  return row.role ?? (typeof event === 'string' ? event.split('/')[0] : undefined);
};
const bodyOf = row => row.content ?? row.text;
const useful = value => typeof value === 'string' && !!value.trim();

function safeText(value) {
  return typeof value === 'string' ? redactSecrets(value.toWellFormed()) : '';
}

function compact(value) {
  return [...normalizeLiteral(safeText(value))].slice(0, 160).join('');
}

function score(query, record) {
  const content = normalizeLiteral(safeText(record.content)).toLowerCase();
  const metadata = safeText([...(record.tags ?? []), ...(record.entities ?? []), record.slot_key ?? ''].join(' ')).toLowerCase();
  if (content.includes(query)) return 3;
  if (metadata.includes(query)) return 2;
  const terms = query.split(' ');
  const hits = terms.filter(term => content.includes(term) || metadata.includes(term)).length;
  const overlap = bigramOverlap(query, content);
  return hits > 0 ? hits / terms.length : overlap >= 0.35 ? overlap : 0;
}

export function searchMemories(args, context, now, records, register) {
  const query = normalizeLiteral(args.query).toLowerCase();
  const results = [...records]
    .filter(record => isVisible(record, context, now, args.scope, args.type))
    .map(record => ({ record, score: score(query, record) }))
    .filter(result => result.score > 0)
    .sort((a, b) => b.score - a.score || a.record.memory_id.localeCompare(b.record.memory_id))
    .slice(0, args.limit)
    .map(({ record }) => ({
      ref: register(record), type: record.type, scope: safeText(record.scope),
      verifiedAt: record.updated_at.slice(0, 10), summary: compact(record.content),
    }));
  return { ok: true, results };
}

function eligible(row, kind, context, now, scope = 'all') {
  if (!row || rowOwner(row) !== context.ownerId || !inScope(rowScope(row), context.workspaceId, scope)
      || row.private === true || row.suppressed === true
      || (row.status !== undefined && row.status !== 'active' && !(kind === 'H' && row.status === 'completed'))
      || row.visible === false || row.authorized === false || !isValidAt(row, now)
      || isEffectivelyPrivate(row) || detectPII([row.text, row.summary, row.path]) || scanSecrets(row.path)) return false;
  if (kind === 'H') {
    const events = [row.eventType, row.event_type, row.kind, row.type];
    return row.completed !== false && useful(rowSession(row)) && ['user', 'assistant'].includes(roleOf(row))
      && !events.some(event => typeof event === 'string' && /(?:^|[/_.-])(?:tool|result)(?:$|[/_.-])/iu.test(event));
  }
  return isSafeRelativePath(row.path);
}

function identify(row, kind) {
  if (kind === 'D') {
    const sourceId = row.sourceId ?? row.source_id;
    const locator = row.locator ?? row.chunkId ?? row.id ?? '';
    const revision = row.revision ?? null;
    const contentHash = row.contentHash ?? row.content_hash ?? null;
    if (!useful(sourceId) || ![revision, contentHash].some(useful)
        || ![revision, contentHash].every(value => value === null || useful(value)) || typeof locator !== 'string') return;
    return { sourceId, locator, revision, contentHash, path: row.path };
  }
  const id = row.id ?? row.turnId ?? row.turn_id ?? row.eventSeq ?? row.event_seq;
  const revision = row.revision ?? null;
  let contentHash = row.contentHash ?? row.content_hash ?? null;
  if ((!useful(id) && !(Number.isSafeInteger(id) && id >= 0)) || !useful(rowSession(row))
      || ![revision, contentHash].every(value => value === null || useful(value))) return;
  if (revision === null && contentHash === null) {
    const body = bodyOf(row);
    if (typeof body !== 'string') return;
    contentHash = sha256(safeText(body));
  }
  return { id, sessionId: rowSession(row), revision, contentHash };
}

function identity(kind, row, location) {
  const key = kind === 'D' ? [location.sourceId, location.path, location.locator] : [location.sessionId, location.id];
  return sha256(JSON.stringify([rowScope(row), ...key]));
}

function version({ revision, contentHash }) {
  return sha256(JSON.stringify([revision, contentHash]));
}

function spiArgs(context, options) {
  return { ...options, ownerId: context.ownerId, workspaceId: context.workspaceId, sessionId: context.sessionId, signal: context.signal };
}

async function callSpi(spi, request) {
  try {
    return await spi(request);
  } catch {
    throw new EngineError('KNOWLEDGE_UNAVAILABLE');
  }
}

// Each SPI returns trusted provenance separately from the untrusted text in content.
export async function searchKnowledge(args, context, { historySearch, docsSearch, register, barrier }) {
  const jobs = [];
  if (args.source !== 'docs' && historySearch && !args.path) jobs.push(['H', historySearch]);
  if (args.source !== 'history' && docsSearch) jobs.push(['D', docsSearch]);
  const groups = await Promise.all(jobs.map(async ([kind, spi]) => {
    const value = await callSpi(spi, spiArgs(context, { ...args, hops: 0 }));
    return [kind, Array.isArray(value) ? value : value?.results ?? []];
  }));
  const now = await barrier();
  const results = [];
  const seen = new Set();
  for (const [kind, rows] of groups) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!eligible(row, kind, context, now, args.scope)
          || (args.path && row.path !== args.path && !row.path.startsWith(args.path + '/'))) continue;
      const location = identify(row, kind);
      if (!location) continue;
      const id = identity(kind, row, location);
      if (seen.has(id)) continue;
      seen.add(id);
      const ref = register({ kind, memoryId: id, changeId: version(location),
        location, scope: rowScope(row) });
      results.push({ ref, role: kind === 'D' ? 'document' : roleOf(row), scope: safeText(rowScope(row)),
        ...(kind === 'D' ? { path: safeText(row.path) } : {}), summary: compact(row.summary ?? bodyOf(row)) });
      if (results.length === args.limit) return { ok: true, results };
    }
  }
  return { ok: true, results };
}

function applyRange(value, range) {
  if (!range) return value;
  const [start, end] = range.split('-').map(Number);
  return value.split(/\r\n?|\n/u).slice(start - 1, end).join('\n');
}

function cost(value) {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

function setBudgetedText(container, key, text, budget) {
  const available = budget - cost(container) - (Object.hasOwn(container, key) ? 0 : cost(key) + 2);
  if (available < 2) return;
  let size = 2;
  let result = '';
  for (const char of text) {
    size += cost(char) - 2;
    if (size > available) break;
    result += char;
  }
  container[key] = result;
}

function addBudgetedRows(result, key, rows, budget, limit) {
  for (const { content, ...fields } of rows.slice(0, limit)) {
    const output = result[key] ?? [];
    const overhead = cost({ ...result, [key]: [...output, null] }) - cost(null);
    if (overhead + cost(fields) >= budget) continue;
    setBudgetedText(fields, 'content', content, budget - overhead);
    if (fields.content) result[key] = [...output, fields];
  }
}

function baseResult(ref, budget) {
  const result = { ok: true, ref, content: '' };
  if (cost(result) > budget) delete result.ref;
  return result;
}

function usableLink(link, location) {
  if (!link || link.verified === false || typeof (link.memoryId ?? link.memory_id) !== 'string'
      || (link.sourceId ?? link.source_id) !== location.sourceId
      || link.path !== location.path) return false;
  return (location.revision === null || link.revision === location.revision)
    && (location.contentHash === null || (link.contentHash ?? link.content_hash) === location.contentHash);
}

export async function readKnowledge(args, context, { resolve, getMemory, records, docReader, historyReader,
  relatedPaths, barrier, registerMemory }) {
  const entry = resolve(args.ref);
  if (!entry) unknown();
  const budget = args.tokenBudget ?? 1024;
  const result = baseResult(args.ref, budget);
  if (entry.kind === 'M') {
    const now = await barrier();
    const record = getMemory(entry.memoryId);
    if (!isVisible(record, context, now)) stale();
    if (record.last_change_id !== entry.changeId) throw new EngineError('STALE_REF', { currentHandle: registerMemory(record) });
    setBudgetedText(result, 'content', applyRange(safeText(record.content), args.range), budget);
    return result;
  }

  const kind = entry.kind;
  const reader = kind === 'D' ? docReader : historyReader;
  if (!reader) throw new EngineError('KNOWLEDGE_UNAVAILABLE');
  const request = { ...entry.location, scope: entry.scope, neighbors: kind === 'H' ? args.neighbors ?? 0 : 0,
    ...(kind === 'H' ? { turnSessionId: context.sessionId } : {}) };
  const lookup = spiArgs(context, request);
  if (kind === 'H') lookup.sessionId = entry.location.sessionId;
  const response = await callSpi(reader, lookup);
  const row = response?.item ?? response?.entry ?? response;
  const location = row && identify(row, kind);
  const assertCurrent = async (now) => {
    if (!location || !eligible(row, kind, context, now) || identity(kind, row, location) !== entry.memoryId
        || version(location) !== entry.changeId) stale();
  };
  await assertCurrent(await barrier());
  const content = applyRange(safeText(bodyOf(row)), args.range);
  const bodyReserve = Math.min(cost(content) - 2, Math.floor((budget - cost(result)) / 3));
  const attachmentBudget = budget - bodyReserve;

  if (kind === 'D') {
    const links = relatedPaths ? await callSpi(relatedPaths, spiArgs(context, { ...location, scope: entry.scope }))
      : response?.relatedPaths ?? response?.related_paths ?? row.relatedPaths ?? row.related_paths ?? [];
    const now = await barrier();
    await assertCurrent(now);
    const ids = new Set(Array.isArray(links) ? links.filter(link => usableLink(link, location))
      .map(link => link.memoryId ?? link.memory_id) : []);
    const constraints = [...records()].filter(record => ids.has(record.memory_id)
      && isVisible(record, context, now, 'all', 'constraint'));
    addBudgetedRows(result, 'constraints', constraints.map(record => ({
      content: compact(record.content),
    })), attachmentBudget, 2);
  } else if (args.neighbors > 0) {
    const now = await barrier();
    await assertCurrent(now);
    const neighbors = Array.isArray(response?.neighbors) ? response.neighbors : [];
    const seen = new Set([entry.memoryId]);
    const authorized = [];
    for (const neighbor of neighbors) {
      if (!eligible(neighbor, kind, context, now) || rowSession(neighbor) !== location.sessionId) continue;
      const neighborLocation = identify(neighbor, kind);
      if (!neighborLocation) continue;
      const id = identity(kind, neighbor, neighborLocation);
      if (seen.has(id)) continue;
      seen.add(id);
      authorized.push({ role: roleOf(neighbor), content: safeText(bodyOf(neighbor)) });
    }
    addBudgetedRows(result, 'neighbors', authorized, attachmentBudget, args.neighbors);
  }
  setBudgetedText(result, 'content', content, budget);
  return result;
}
