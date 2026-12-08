import { randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { atomicWrite } from '../../provider-git-ledger/src/atomic-file.js';
import { MemoryLedger, SchemaError } from '../../provider-git-ledger/src/ledger.js';
import { canonicalJson, ID_RE, sha256, validateSourceRef } from '../../provider-git-ledger/src/schema.js';
import { normalizeSourceRefs } from '../../provider-git-ledger/src/canonical.js';
import { EngineError } from './errors.js';
import { ENGINE_TOOL_SCHEMAS, WRITE_OPS, assertReasonKind, resolveScope, validateToolArgs } from './tools.js';
import { detectPII, scanSecrets } from './security.js';
import { HandleStore } from './handles.js';
import { classifySave, inScope, isEffectivelyPrivate, isUnchanged, isValidAt, isVisible, normalizeLiteral, privateReceipt } from './dedup.js';
import { ExtractionQuota } from './quota.js';
import { readKnowledge, searchKnowledge, searchMemories } from './queries.js';

const DAY_MS = 86_400_000;
const openRoots = new Set();
const maxNoops = 4096;
const digestPattern = /^[a-f0-9]{64}$/u;
const intentMarker = 'memory-engine:v1:';
const sourceKinds = ['user', 'synthetic', 'plugin', 'goal-continuation', 'tool', 'assistant', 'doc'];
const sourceRefKinds = new Set(['user', 'user/message']);
const modes = ['active-model', 'local-only'];
const localities = ['local', 'remote', 'unknown'];
const operations = { save: 'ADD', update: 'UPDATE', merge: 'MERGE', forget: 'RETRACT', undo: 'UNDO' };
const statuses = { ADD: 'saved', UPDATE: 'updated', SUPERSEDE: 'superseded', MERGE: 'merged', RETRACT: 'forgotten', UNDO: 'undone' };
const forgetNotice = '已停止后续检索和引用。本会话已发送的消息无法撤回，如需清空上下文，请开启全新的会话。';
const fail = (code, details) => { throw new EngineError(code, details); };
const invalid = () => fail('INVALID_ARGS');
const cleanId = (value, max = 256) => typeof value === 'string' && value.isWellFormed() && value.length <= max
  && !!value && value === value.trim() && !/\p{Cc}/u.test(value);
const workspaceKey = (id) => id === null || (cleanId(id, 246) && !/\s/u.test(id));
const validId = value => typeof value === 'string' && ID_RE.test(value);

function stripExtendedLength(path) {
  return process.platform === 'win32' ? path.replace(/^\\\\\?\\UNC\\/iu, '\\\\').replace(/^\\\\\?\\/u, '') : path;
}

function canonicalRootKey(path) {
  return process.platform === 'win32' ? resolve(stripExtendedLength(path)).toLowerCase() : path;
}

function readNoopRow(row) {
  if (!Array.isArray(row) || row.length !== 2) fail('LEDGER_ERROR');
  const [digest, entry] = row;
  if (typeof digest !== 'string' || !digestPattern.test(digest)
      || typeof entry?.marker !== 'string' || !entry.marker.startsWith(intentMarker)
      || !digestPattern.test(entry.marker.slice(intentMarker.length))) fail('LEDGER_ERROR');
  return [digest, entry];
}

// The ledger inherits legacy tag/entity lists on empty updates. Engine proposals
// always supply the effective list, so an empty list here is an explicit clear.
class EngineLedger extends MemoryLedger {
  constructor(options) {
    super(options);
    const verify = this.verifyEvidence;
    this.verifyEvidence = async (refs, signal) => {
      signal?.throwIfAborted();
      const result = await verify.call(this, refs, signal);
      signal?.throwIfAborted();
      return result;
    };
  }

  async planMutation(proposal, head, stamp, grant) {
    const result = await super.planMutation(proposal, head, stamp, grant);
    if (['UPDATE', 'SUPERSEDE'].includes(proposal.change_type)) {
      result.primary.tags = proposal.tags;
      result.primary.entities = proposal.entities;
    }
    if (proposal.change_type === 'UPDATE' && grant?.metadata?.kind === 'trusted-ui'
        && proposal.source_refs.length === 0
        && normalizeLiteral(result.primary.content) !== normalizeLiteral(result.originals[0].content)) {
      result.primary.source_refs = [];
    }
    return result;
  }
}

function authorizeRef(input, refs, sessionId) {
  if (input === undefined) return refs.length === 1 ? refs[0] : null;
  const [ref] = normalizeRefs([input], sessionId);
  return sourceRefKinds.has(ref?.event_type) ? ref : null;
}

function normalizeRefs(value, sessionId) {
  if (!Array.isArray(value)) return [];
  try {
    const refs = normalizeSourceRefs(value.map(ref => validateSourceRef(ref)));
    if (refs.every(ref => ref.session_id === sessionId && (ref.event_type === undefined || sourceRefKinds.has(ref.event_type)))) {
      return Object.freeze(refs.map(Object.freeze));
    }
  } catch {
    // Invalid evidence never grants write authority.
  }
  return [];
}

function deadlineTime(value) {
  if (value === undefined) return undefined;
  const time = value instanceof Date ? value.getTime() : typeof value === 'string' ? Date.parse(value) : value;
  if (!Number.isFinite(time)) invalid();
  return time;
}

function rejectSecret(value) {
  const category = scanSecrets(value);
  if (category) fail('SECRET_DETECTED', { category });
}

function commitSignal(context, now) {
  if (context.deadline === undefined) return { signal: context.signal, dispose() {} };
  const controller = new AbortController();
  const { signal } = controller;
  const source = context.signal;
  const abort = () => controller.abort(source?.reason);
  if (source?.aborted) abort();
  else source?.addEventListener('abort', abort, { once: true });

  const throwIfAborted = signal.throwIfAborted.bind(signal);
  // The Git runner invokes this immediately before spawning update-ref.
  Object.defineProperty(signal, 'throwIfAborted', { value() {
    if (now().getTime() >= context.deadline) abort();
    throwIfAborted();
  } });
  let timer;
  const schedule = () => {
    const remainingMs = context.deadline - now().getTime();
    if (remainingMs <= 0) abort();
    else if (remainingMs > 2_147_483_647) timer = setTimeout(schedule, 2_147_483_647);
    else timer = setTimeout(abort, remainingMs);
  };
  schedule();
  return { signal, dispose() {
    clearTimeout(timer);
    source?.removeEventListener('abort', abort);
  } };
}

function errorResult(error) {
  if (error instanceof EngineError) return error.toResult();
  if (error instanceof SchemaError) return new EngineError('INVALID_ARGS').toResult();
  const code = error?.details?.code;
  if (code === 'VISIBILITY_CHANGED') return new EngineError(code).toResult();
  if (code === 'STALE_BASE' || code === 'TARGET_INACTIVE') return new EngineError('STALE_TARGET').toResult();
  if (code === 'SCOPE_ESCALATION') return new EngineError('SCOPE_FORBIDDEN').toResult();
  if (['SENSITIVITY_DOWNGRADE_FORBIDDEN', 'UNDO_SUPERSEDED_BY_LATER_CHANGE', 'TARGET_CHANGE_NOT_FOUND', 'SCOPE_MISMATCH'].includes(code)) {
    return new EngineError(code).toResult();
  }
  return new EngineError('LEDGER_ERROR').toResult();
}

function replayKey(options, context) {
  if (options.idempotencyKey !== undefined) {
    if (!cleanId(options.idempotencyKey, 256)) invalid();
    rejectSecret(options.idempotencyKey);
    return options.idempotencyKey;
  }
  const callId = options.callId;
  if (callId !== undefined && !cleanId(callId)) invalid();
  return 'memory-engine:' + sha256(canonicalJson([context.ownerId, context.workspaceId, context.sessionId, context.requestId, callId ?? null]));
}

function intentOf(args, context, trusted, baselines) {
  const canonical = { ...args };
  for (const key of ['content', 'reason', 'slot_key']) {
    if (canonical[key] !== undefined) canonical[key] = normalizeLiteral(canonical[key]);
  }
  for (const key of ['tags', 'entities']) {
    if (canonical[key] !== undefined) canonical[key] = canonical[key].map(normalizeLiteral);
  }
  if (canonical.targets) canonical.targets = [...canonical.targets].sort();
  if (baselines) canonical.expectedBaseChanges = Object.fromEntries(baselines);
  if (canonical.op === 'save') {
    canonical.scope ??= 'global';
    canonical.type ??= 'fact';
    canonical.tier ??= 'detail';
    canonical.tags ??= [];
    canonical.entities ??= [];
    canonical.related_ids ??= [];
    if (trusted) canonical.sensitivity ??= 'normal';
  }
  const authority = trusted ? ['trusted-ui', context.allowDeclassify, context.allowScopeChange]
    : [context.writeOrigin, context.sourceRefs];
  if (!trusted && (context.sourceRefs.length !== 1
      || canonicalJson(context.turnRef) !== canonicalJson(context.sourceRefs[0]))) authority.push(context.turnRef);
  return intentMarker + sha256(canonicalJson([context.ownerId, context.workspaceId, context.sessionId, authority, canonical]));
}

function observedBaselines(args, options) {
  if (args.op === 'update' || args.op === 'forget') {
    if (!validId(options.expectedBaseChangeId)) invalid();
    return new Map([[args.target, options.expectedBaseChangeId]]);
  }
  if (args.op !== 'merge') return undefined;
  const input = options.expectedBaseChangeIds;
  if (!input || ![null, Object.prototype].includes(Object.getPrototypeOf(input))
      || Reflect.ownKeys(input).length !== args.targets.length) invalid();
  return new Map(args.targets.map(id => {
    const descriptor = Object.getOwnPropertyDescriptor(input, id);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !validId(descriptor.value)) invalid();
    return [id, descriptor.value];
  }));
}

function permittedInUi(record, context) {
  return !!record && record.owner_id === context.ownerId && inScope(record.scope, context.workspaceId);
}

function mergeMetadata(records, key, limit, excluded = []) {
  return [...new Set(records.flatMap(record => record[key] ?? []))].filter(value => !excluded.includes(value)).slice(0, limit);
}

function candidateFor(args, originals, relatedIds, ownerId, date) {
  const first = originals[0];
  const merge = args.op === 'merge';
  const update = args.op === 'update';
  const slots = new Set(originals.map(record => record.slot_key).filter(Boolean));
  const ids = originals.map(record => record.memory_id);
  const validTo = args.ttl_days === undefined ? args.valid_to : new Date(date.getTime() + Math.max(1, args.ttl_days * DAY_MS)).toISOString();
  return {
    owner_id: ownerId, content: args.content?.trim() ?? first?.content,
    type: args.type ?? (merge && originals.some(record => record.type !== first.type) ? 'fact' : first?.type ?? 'fact'),
    scope: args.scope ?? first?.scope ?? 'global',
    tier: args.tier ?? (originals.some(record => record.tier === 'core') ? 'core' : 'detail'),
    sensitivity: args.sensitivity ?? (originals.some(isEffectivelyPrivate) ? 'private' : 'normal'),
    tags: args.tags ?? (merge ? mergeMetadata(originals, 'tags', 20) : first?.tags ?? []),
    entities: args.entities ?? (merge ? mergeMetadata(originals, 'entities', 50) : first?.entities ?? []),
    slot_key: args.slot_key ?? (merge && slots.size !== 1 ? null : [...slots][0] ?? null),
    related_ids: relatedIds ?? (merge ? mergeMetadata(originals, 'related_ids', 20, ids) : first?.related_ids ?? []),
    valid_from: update && !args.reason_kind ? first.valid_from : date.toISOString(),
    valid_to: validTo ?? (update && args.reason_kind !== 'evolution' ? first.valid_to : null),
  };
}

export class MemoryEngine {
  #state = 'idle';
  #openPromise;
  #closePromise;
  #writer = Promise.resolve();
  #turns = new WeakMap();
  #ui = new WeakMap();
  #handles;
  #handleCapacity;
  #ledger;
  #reservedRoot;
  #statePath;
  #quota;
  #now;
  #ownerId;
  #head;
  #epoch = 0;
  #records = new Map();
  #noops = new Map();
  #privateNoops = new Map();
  #spis;

  /**
   * Search SPIs return rows with ownerId, scope, and content or summary.
   * Docs identify a chunk by sourceId, path and optional locator, with a revision or contentHash.
   * History rows include sessionId, an id, and a user or assistant role.
   * Readers return the current row or { item, neighbors?, relatedPaths? }.
   * The optional relatedPaths resolver supplies verified { memoryId, sourceId, path, revision?, contentHash? } links.
   */
  constructor({ root, ownerId, now = () => new Date(), dailyExtractionQuota, maxHandlesPerSession = 512, maxSessions,
    historySearch, docsSearch, docReader, historyReader, relatedPaths, ...ledgerOptions } = {}) {
    if (!cleanId(ownerId, 128) || typeof root !== 'string' || !root.trim() || typeof now !== 'function') invalid();
    this.#ownerId = ownerId;
    this.#now = now;
    const absoluteRoot = resolve(stripExtendedLength(root));
    this.#ledger = new EngineLedger({ ...ledgerOptions, root: absoluteRoot, ownerId, now });
    this.#statePath = join(this.#ledger.root, 'applied', '.engine-state.dat');
    this.#handles = new HandleStore({ maxHandlesPerSession, maxSessions });
    this.#handleCapacity = maxHandlesPerSession;
    this.#quota = new ExtractionQuota(dailyExtractionQuota);
    this.#spis = { historySearch, docsSearch, docReader, historyReader, relatedPaths };
  }

  get ownerId() { return this.#ownerId; }
  get state() { return this.#state; }
  get visibilityEpoch() { return this.#epoch; }
  getToolDefinitions() { return ENGINE_TOOL_SCHEMAS; }

  open() {
    if (this.#state === 'opening' || this.#state === 'open') return this.#openPromise;
    if (this.#state === 'closing' || this.#state === 'closed') return Promise.reject(new EngineError('ENGINE_CLOSED'));
    const absoluteRoot = this.#ledger.root;
    this.#state = 'opening';
    this.#openPromise = (async () => {
      try {
        this.#reserveRoot(canonicalRootKey(absoluteRoot));
        let physicalRoot;
        try {
          physicalRoot = await realpath(absoluteRoot);
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          await mkdir(absoluteRoot, { recursive: true });
          physicalRoot = await realpath(absoluteRoot);
        }
        this.#reserveRoot(canonicalRootKey(physicalRoot));
        await this.#ledger.open();
        await this.#loadLocalState();
        await this.#syncHead();
        if (this.#state === 'opening') this.#state = 'open';
        return this;
      } catch (error) {
        this.#releaseRoot();
        if (this.#state === 'opening') this.#state = 'idle';
        throw error instanceof EngineError ? error : new EngineError('LEDGER_ERROR');
      }
    })();
    return this.#openPromise;
  }

  close() {
    if (this.#closePromise) return this.#closePromise;
    this.#state = 'closing';
    this.#closePromise = (async () => {
      await this.#openPromise?.catch(() => {});
      await this.#writer;
      this.#handles.clear();
      this.#turns = new WeakMap();
      this.#ui = new WeakMap();
      this.#noops.clear();
      this.#privateNoops.clear();
      this.#records.clear();
      this.#releaseRoot();
      this.#state = 'closed';
    })();
    return this.#closePromise;
  }

  #reserveRoot(key) {
    if (this.#reservedRoot === key) return;
    if (openRoots.has(key)) fail('ENGINE_ROOT_IN_USE');
    this.#releaseRoot();
    openRoots.add(key);
    this.#reservedRoot = key;
  }

  #releaseRoot() {
    if (this.#reservedRoot === undefined) return;
    openRoots.delete(this.#reservedRoot);
    this.#reservedRoot = undefined;
  }

  #requireOpen() {
    if (this.#state !== 'open') fail(this.#state === 'closing' || this.#state === 'closed' ? 'ENGINE_CLOSED' : 'ENGINE_NOT_OPEN');
  }

  async sync() {
    this.#requireOpen();
    return await this.#enqueue(async () => {
      this.#requireOpen();
      const previous = this.#head;
      const head = await this.#syncHead();
      return { head, changed: head !== previous };
    });
  }

  async #syncHead(invisibleAddCommit) {
    const head = await this.#ledger.readHead();
    if (head !== this.#head) {
      const receipts = await this.#ledger.receiptsAt(head);
      const records = await this.#ledger.listMemories({ commit: head, includeInactive: true });
      await this.#quota.reconcile(this.#ledger, head, this.#now(), receipts);
      this.#records = new Map(records.map(record => [record.memory_id, record]));
      this.#head = head;
      if (head !== invisibleAddCommit || this.#epoch === 0) this.#epoch += 1;
    }
    return head;
  }

  async #loadLocalState() {
    let text;
    try {
      text = await readFile(this.#statePath, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      this.#noops.clear();
      this.#privateNoops.clear();
      this.#quota.loadPrivateAdmissions({});
      return;
    }
    const { noops, privateNoops = [], privateAdmissions } = JSON.parse(text);
    if (!Array.isArray(noops) || noops.length > maxNoops || !Array.isArray(privateNoops)) fail('LEDGER_ERROR');
    const unchanged = new Map();
    const savedPrivate = new Map();
    for (const row of privateNoops) {
      const [digest, { marker, op }] = readNoopRow(row);
      if (op !== 'save' || savedPrivate.has(digest)) fail('LEDGER_ERROR');
      savedPrivate.set(digest, { marker, op });
    }
    for (const row of noops) {
      const [digest, { marker, kind, memoryId, changeId, op }] = readNoopRow(row);
      if (unchanged.has(digest) || savedPrivate.has(digest)) fail('LEDGER_ERROR');
      if (kind === 'private-noop' && op === 'save') savedPrivate.set(digest, { marker, op });
      else if (kind === 'unchanged' && op === 'update' && validId(memoryId) && validId(changeId)) {
        unchanged.set(digest, { marker, kind, memoryId, changeId, op });
      } else fail('LEDGER_ERROR');
    }
    this.#quota.loadPrivateAdmissions(privateAdmissions);
    this.#noops = unchanged;
    this.#privateNoops = savedPrivate;
  }

  #enqueue(work) {
    const run = this.#writer.then(work);
    this.#writer = run.catch(() => {});
    return run;
  }

  createTurnContext({ ownerId, workspaceId = null, sessionId, turnId, requestId, deadline, signal,
    inferencePolicy = 'active-model', modelLocality = 'unknown', sourceKind, synthetic = false,
    userText = '', sourceRefs, turnRef, writeOrigin = 'user-explicit', allowedOps = [], allowedReasonKinds, isActive } = {}) {
    this.#requireOpen();
    if (ownerId !== this.ownerId || !workspaceKey(workspaceId) || ![sessionId, turnId, requestId].every(id => cleanId(id))
        || !sourceKinds.includes(sourceKind) || typeof synthetic !== 'boolean' || typeof userText !== 'string'
        || !modes.includes(inferencePolicy) || !localities.includes(modelLocality)
        || !['user-explicit', 'session-extraction'].includes(writeOrigin)
        || !Array.isArray(allowedOps) || !Array.from(allowedOps).every(op => WRITE_OPS.includes(op))
        || (allowedReasonKinds !== undefined && (!Array.isArray(allowedReasonKinds)
          || !Array.from(allowedReasonKinds).every(kind => ['correction', 'evolution'].includes(kind))))
        || (signal !== undefined && !(signal instanceof AbortSignal))
        || (isActive !== undefined && typeof isActive !== 'function')) fail('NO_TURN_CONTEXT');
    const refs = Object.freeze(normalizeRefs(sourceRefs, sessionId));
    const data = Object.freeze({ ownerId, workspaceId, sessionId, turnId, requestId, deadline: deadlineTime(deadline), signal,
      inferencePolicy, modelLocality, sourceKind, synthetic, userText, sourceRefs: refs, turnRef: authorizeRef(turnRef, refs, sessionId),
      writeOrigin, isActive, allowedOps: Object.freeze([...allowedOps]),
      allowedReasonKinds: allowedReasonKinds && Object.freeze([...allowedReasonKinds]) });
    const context = Object.freeze({ ...data });
    this.#turns.set(context, data);
    return context;
  }

  createUiContext({ ownerId = this.ownerId, workspaceId = null, sessionId = 'trusted-ui', requestId,
    deadline, signal, allowDeclassify = false, allowScopeChange = false } = {}) {
    this.#requireOpen();
    if (ownerId !== this.ownerId || !workspaceKey(workspaceId) || !cleanId(sessionId)
        || (requestId !== undefined && !cleanId(requestId)) || (signal !== undefined && !(signal instanceof AbortSignal))
        || typeof allowDeclassify !== 'boolean' || typeof allowScopeChange !== 'boolean') fail('NO_UI_CONTEXT');
    const data = Object.freeze({ ownerId, workspaceId, sessionId, requestId, deadline: deadlineTime(deadline), signal,
      allowDeclassify, allowScopeChange });
    const context = Object.freeze({ ...data });
    this.#ui.set(context, data);
    return context;
  }

  #verify(context, trusted = false, write = false) {
    const data = (trusted ? this.#ui : this.#turns).get(context);
    let active = true;
    if (typeof data?.isActive === 'function') {
      try { active = data.isActive() === true; } catch { active = false; }
    }
    if (!data || !active || data.signal?.aborted || (data.deadline !== undefined && this.#now().getTime() >= data.deadline)
        || (write && !trusted && (data.sourceKind !== 'user' || data.synthetic || data.sourceRefs.length === 0 || !data.turnRef))) {
      fail(trusted ? 'NO_UI_CONTEXT' : 'NO_TURN_CONTEXT');
    }
    if (!trusted && data.inferencePolicy === 'local-only' && data.modelLocality !== 'local') fail('LOCAL_ONLY_BLOCKED');
    return data;
  }

  #register(context, record, changeId = record.last_change_id) {
    return this.#handles.register(context, { memoryId: record.memory_id, changeId, visibilityEpoch: this.#epoch });
  }

  preloadSessionHandles(turnContext, memories) {
    this.#requireOpen();
    const context = this.#verify(turnContext);
    if (!Array.isArray(memories)) invalid();
    const now = this.#now().getTime();
    const refs = new Set();
    for (const entry of memories) {
      const record = this.#records.get(entry?.memory_id ?? entry?.memoryId);
      const suppliedVersion = entry?.last_change_id ?? entry?.changeId;
      if (isVisible(record, context, now) && record.tier === 'core'
          && validId(suppliedVersion) && record.last_change_id === suppliedVersion) refs.add(this.#register(context, record));
      if (refs.size >= this.#handleCapacity) break;
    }
    return [...refs];
  }

  /**
   * Execute with (name, args, turnContext, options) or (name, args, { turnContext, ...options }).
   * Provide a unique callId for each write in a request, or an explicit idempotencyKey.
   */
  async executeTool(name, input, turnContext, options = {}) {
    try {
      this.#requireOpen();
      if (turnContext && Object.hasOwn(turnContext, 'turnContext')) {
        options = turnContext;
        turnContext = options.turnContext;
      }
      const write = name === 'memory_write';
      const context = this.#verify(turnContext, false, write);
      if (write) rejectSecret(input);
      const args = validateToolArgs(name, input, context);
      if (!write) await this.#enqueue(async () => {
        this.#requireOpen();
        this.#verify(turnContext);
        await this.#syncHead();
      });
      if (write) {
        this.#prepareWrite(args, context);
        const key = replayKey(options, context);
        return await this.#enqueue(() => this.#write(args, key, this.#verify(turnContext, false, true), () => this.#verify(turnContext, false, true)));
      }
      if (args.limit !== undefined) args.limit = Math.min(args.limit, this.#handleCapacity);
      const epoch = this.#epoch;
      const barrier = async () => {
        this.#requireOpen();
        this.#verify(turnContext);
        // Refresh under the same queue as mutations, never publish an older
        // projection over a newer in-process commit.
        await this.#enqueue(async () => {
          this.#requireOpen();
          this.#verify(turnContext);
          await this.#syncHead();
        });
        this.#requireOpen();
        this.#verify(turnContext);
        if (epoch !== this.#epoch) fail('VISIBILITY_CHANGED');
        return this.#now().getTime();
      };
      const registerMemory = record => this.#register(context, record);
      if (name === 'memory_search') {
        const result = searchMemories(args, context, this.#now().getTime(), this.#records.values(), registerMemory);
        await barrier();
        return result;
      }
      try {
        if (name === 'knowledge_search') return await searchKnowledge(args, context, { ...this.#spis, barrier,
          register: entry => this.#handles.register(context, { ...entry, visibilityEpoch: epoch }) });
        return await readKnowledge(args, context, { ...this.#spis, barrier, registerMemory,
          resolve: ref => this.#handles.resolve(context, ref), getMemory: id => this.#records.get(id), records: () => this.#records.values() });
      } finally {
        await barrier();
      }
    } catch (error) {
      return errorResult(error);
    }
  }

  #prepareWrite(args, context) {
    if (!context.allowedOps.includes(args.op) || (context.writeOrigin === 'session-extraction' && args.op === 'forget')) {
      fail('OP_NOT_PERMITTED');
    }
    if (context.writeOrigin === 'session-extraction' && args.tier === 'core') fail('CORE_TIER_FORBIDDEN');
    assertReasonKind(args.reason_kind, context.userText, context.allowedReasonKinds);
  }

  #target(ref, context, now, trusted, { related = false, expectedBase } = {}) {
    if (trusted) {
      if (!ID_RE.test(ref)) fail('HANDLE_UNKNOWN');
      const current = this.#records.get(ref);
      if (!permittedInUi(current, context)) fail('HANDLE_UNKNOWN');
      if (expectedBase !== undefined && current.last_change_id !== expectedBase) {
        fail('STALE_TARGET', { currentChangeId: current.last_change_id });
      }
      if (current.status !== 'active' || (related && !isValidAt(current, now))) fail('HANDLE_UNKNOWN');
      return current;
    }
    const entry = this.#handles.resolve(context, ref);
    if (!entry || entry.kind !== 'M') fail('HANDLE_UNKNOWN');
    const current = this.#records.get(entry.memoryId);
    const visible = isVisible(current, context, now);
    if (related && (!visible || current.last_change_id !== entry.expectedBaseChangeId)) fail('HANDLE_UNKNOWN');
    if (!visible) fail('STALE_TARGET');
    if (current.last_change_id !== entry.expectedBaseChangeId) fail('STALE_TARGET', { currentHandle: this.#register(context, current) });
    return current;
  }

  async #rememberNoop(digest, entry, verify, admitPrivate = false) {
    let noops = this.#noops;
    let privateNoops = this.#privateNoops;
    if (entry.kind === 'private-noop') {
      privateNoops = new Map(privateNoops).set(digest, { marker: entry.marker, op: entry.op });
    } else {
      noops = new Map(noops).set(digest, entry);
      if (noops.size > maxNoops) noops.delete(noops.keys().next().value);
    }
    const privateAdmissions = this.#quota.privateAdmissions(admitPrivate);
    const state = { noops: [...noops], privateNoops: [...privateNoops], privateAdmissions };
    await atomicWrite(this.#statePath, JSON.stringify(state) + '\n', { beforePublish: verify });
    this.#quota.loadPrivateAdmissions(privateAdmissions);
    this.#noops = noops;
    this.#privateNoops = privateNoops;
  }

  #writeReceipt(op, changeType, current, context, trusted, metadata = {}) {
    const status = statuses[changeType];
    if (trusted && permittedInUi(current, context)) {
      return { ok: true, op, status, memoryId: current.memory_id, changeId: metadata.change_id, commit: metadata.commit,
        memory: structuredClone(current), ...(op === 'forget' ? { notice: forgetNotice } : {}) };
    }
    if (!trusted && op === 'forget') return { ok: true, op, status, notice: forgetNotice };
    if (metadata.originalPrivate) return privateReceipt(op);
    if (!isVisible(current, context, this.#now().getTime())) {
      return { ok: true, op, status, redacted: true, ...(op === 'forget' ? { notice: forgetNotice } : {}) };
    }
    return { ok: true, op, status, ref: this.#register(context, current, metadata.change_id) };
  }

  async #replay(receipt, marker, op, context, trusted) {
    const change = await this.#ledger.getChange(receipt.change_id, { commit: receipt.commit });
    if (change?.authorization?.reason !== marker) fail('IDEMPOTENCY_CONFLICT');
    const inspectOriginal = receipt.change_type === 'ADD' || (!trusted && op !== 'forget');
    const original = inspectOriginal ? await this.#ledger.getMemory(receipt.memory_id, { commit: receipt.commit }) : undefined;
    const originalPrivate = isEffectivelyPrivate(original);
    const invisibleAdd = receipt.change_type === 'ADD' && originalPrivate;
    await this.#syncHead(invisibleAdd ? receipt.commit : undefined);
    return this.#writeReceipt(op, receipt.change_type, this.#records.get(receipt.memory_id), context, trusted,
      { ...receipt, originalPrivate: !trusted && originalPrivate });
  }

  async #write(args, key, context, verify, trusted = false, expectedBases) {
    const head = await this.#syncHead();
    const marker = intentOf(args, context, trusted, expectedBases);
    const receipt = await this.#ledger.findCommittedReceipt(key, head);
    if (receipt) return this.#replay(receipt, marker, args.op, context, trusted);
    verify();
    const digest = sha256(key);
    const privateReplay = this.#privateNoops.get(digest);
    const previous = privateReplay ?? this.#noops.get(digest);
    const date = this.#now();
    const now = date.getTime();
    if (previous) {
      if (previous.marker !== marker || previous.op !== args.op) fail('IDEMPOTENCY_CONFLICT');
      if (privateReplay) return privateReceipt(previous.op);
      this.#noops.delete(digest);
      this.#noops.set(digest, previous);
      const current = this.#records.get(previous.memoryId);
      return this.#unchanged(args.op, current, context, trusted, previous.changeId);
    }

    const refs = args.target ? [args.target] : args.targets ?? [];
    const originals = refs.map(ref => this.#target(ref, context, now, trusted, { expectedBase: expectedBases?.get(ref) }));
    if (args.op === 'merge') originals.sort((a, b) => a.memory_id.localeCompare(b.memory_id));
    const targetIds = originals.map(record => record.memory_id);
    if (new Set(targetIds).size !== targetIds.length) invalid();
    if (args.op === 'merge' && new Set(originals.map(record => record.scope)).size !== 1) fail('SCOPE_MISMATCH');
    const relatedIds = args.related_ids?.map(ref => this.#target(ref, context, now, trusted, { related: true }).memory_id);
    if (relatedIds && (new Set(relatedIds).size !== relatedIds.length || relatedIds.some(id => targetIds.includes(id)))) invalid();
    const changeType = args.reason_kind ? 'SUPERSEDE' : operations[args.op];
    const auto = !trusted && context.writeOrigin === 'session-extraction';
    let candidate;
    if (args.op !== 'forget') {
      candidate = candidateFor(args, originals, relatedIds, context.ownerId, date);
      const scan = { content: candidate.content, tags: candidate.tags, entities: candidate.entities, reason: args.reason, slot_key: candidate.slot_key };
      rejectSecret(scan);
      if (detectPII(scan)) {
        candidate.sensitivity = 'private';
        candidate.tier = 'detail';
      }
      if (auto && candidate.tier === 'core') fail('CORE_TIER_FORBIDDEN');
      if (originals.some(isEffectivelyPrivate) && !isEffectivelyPrivate(candidate) && !(trusted && context.allowDeclassify)) {
        fail('SENSITIVITY_DOWNGRADE_FORBIDDEN');
      }
    }
    if (args.op === 'update') {
      const [original] = originals;
      const comparable = args.reason_kind ? { ...candidate, valid_from: original.valid_from } : candidate;
      if (isUnchanged(original, comparable)) {
        await this.#rememberNoop(digest, {
          marker, kind: 'unchanged', memoryId: original.memory_id, changeId: original.last_change_id, op: args.op,
        }, verify);
        return this.#unchanged(args.op, original, context, trusted, original.last_change_id);
      }
    }
    if (candidate?.valid_to != null && Date.parse(candidate.valid_to) < Date.parse(candidate.valid_from)) invalid();
    if (changeType === 'ADD') {
      const comparison = classifySave(candidate, this.#records.values(), context, now);
      if (comparison?.code === 'PRIVATE_NOOP') {
        if (trusted) return { ok: false, op: args.op, code: 'DUPLICATE_EXISTS', existingMemoryId: comparison.record.memory_id };
        if (auto) {
          await this.#quota.refresh(this.#ledger, head, this.#now());
          verify();
          this.#quota.check();
        }
        await this.#rememberNoop(digest, { marker, kind: 'private-noop', op: args.op }, verify, auto);
        return privateReceipt('save');
      }
      if (comparison?.code === 'DUPLICATE_EXISTS') {
        const reference = trusted ? { existingMemoryId: comparison.record.memory_id }
          : { existingRef: this.#register(context, comparison.record) };
        return { ok: false, op: args.op, code: comparison.code, ...reference };
      }
      if (comparison?.code === 'POSSIBLE_CONFLICT') {
        const conflicts = comparison.records.slice(0, this.#handleCapacity)
          .map(record => trusted ? record.memory_id : this.#register(context, record));
        return { ok: false, op: args.op, code: comparison.code, conflicts };
      }
    }
    if (auto) {
      await this.#quota.refresh(this.#ledger, head, this.#now());
      this.#quota.check();
    }
    const targets = originals.map(record => ({ memory_id: record.memory_id, expected_base_change_id: record.last_change_id }));
    const baselines = changeType === 'MERGE' ? { targets } : originals.length ? {
      target_memory_id: targets[0].memory_id, expected_base_change_id: targets[0].expected_base_change_id,
    } : {};
    return this.#commit({ ...candidate, ...baselines, ...(args.reason_kind ? { resolution_kind: args.reason_kind } : {}),
      idempotency_key: key, change_type: changeType, reason: args.reason },
    { context, trusted, auto, marker, targetIds, verify, op: args.op });
  }

  #unchanged(op, current, context, trusted, changeId) {
    const result = { ok: true, op, status: 'NOOP_UNCHANGED', code: 'NOOP_UNCHANGED' };
    if (trusted && permittedInUi(current, context)) return { ...result, memoryId: current.memory_id };
    return isVisible(current, context, this.#now().getTime()) ? { ...result, ref: this.#register(context, current, changeId) }
      : { ...result, redacted: true };
  }

  async #commit(proposal, { context, trusted, auto, marker, targetIds, verify, op }) {
    const kind = trusted ? 'trusted-ui' : auto ? 'auto-policy' : 'explicit-turn';
    const actor = auto ? 'agent' : 'user';
    const sourceRefs = trusted ? [] : context.sourceRefs;
    const correction = !trusted && proposal.change_type === 'SUPERSEDE' && proposal.resolution_kind === 'correction';
    const sourceKind = auto ? 'session-extraction' : correction ? 'user-correction' : 'user-explicit';
    const turnRef = trusted ? undefined : context.turnRef;
    rejectSecret([sourceRefs, turnRef]);
    verify();
    const diskHead = await this.#ledger.readHead();
    verify();
    if (diskHead !== this.#head) {
      await this.#syncHead();
      fail('VISIBILITY_CHANGED');
    }
    const authority = this.#ledger.issueAuthority({
      kind, actor, userConfirmed: !auto, changeType: proposal.change_type, targetMemoryIds: targetIds,
      targetChangeId: proposal.target_change_id, allowDeclassify: trusted && context.allowDeclassify,
      allowScopeChange: trusted && context.allowScopeChange, turnRef, reason: marker,
    });
    const { signal, dispose } = commitSignal(context, this.#now);
    let result;
    try {
      signal?.throwIfAborted();
      result = await this.#ledger.apply({ ...proposal, owner_id: context.ownerId, actor, user_confirmed: !auto,
        source_kind: sourceKind, source_refs: sourceRefs }, { authority, signal, expectedHead: diskHead });
    } catch (error) {
      const receipt = await this.#ledger.findCommittedReceipt(proposal.idempotency_key);
      if (!receipt) {
        if (signal?.aborted) fail(trusted ? 'NO_UI_CONTEXT' : 'NO_TURN_CONTEXT');
        verify();
        throw error;
      }
      return this.#replay(receipt, marker, op, context, trusted);
    } finally {
      dispose();
    }
    if (result.status === 'replayed') return this.#replay(result, marker, op, context, trusted);
    for (const record of result.memories) this.#records.set(record.memory_id, record);
    this.#head = result.commit;
    const originalPrivate = isEffectivelyPrivate(result.memory);
    if (proposal.change_type !== 'ADD' || !originalPrivate) this.#epoch += 1;
    if (auto) this.#quota.consume(result.committed_at);
    return this.#writeReceipt(op, proposal.change_type, result.memory, context, trusted,
      { ...result, originalPrivate: !trusted && originalPrivate && op !== 'forget' });
  }

  /**
   * Trusted targets and related_ids use ledger memory IDs. Provide expectedBaseChangeId
   * for update/forget, or expectedBaseChangeIds keyed by target ID for merge.
   */
  async trustedWrite(uiContext, input, options = {}) {
    try {
      this.#requireOpen();
      const context = this.#verify(uiContext, true);
      rejectSecret(input);
      const args = validateToolArgs('memory_write', input, { ...context, trusted: true });
      const baselines = observedBaselines(args, options);
      const key = this.#uiKey(options, context);
      return await this.#enqueue(() => this.#write(args, key, this.#verify(uiContext, true), () => this.#verify(uiContext, true), true, baselines));
    } catch (error) {
      return errorResult(error);
    }
  }

  #uiKey(options, context) {
    return options.idempotencyKey !== undefined || context.requestId !== undefined
      ? replayKey(options, context) : 'memory-ui:' + randomUUID();
  }

  async trustedUndo(uiContext, targetChangeId, options = {}) {
    try {
      this.#requireOpen();
      const context = this.#verify(uiContext, true);
      if (typeof targetChangeId !== 'string' || !ID_RE.test(targetChangeId)) invalid();
      const reason = options.reason;
      if (reason !== undefined && (typeof reason !== 'string' || !reason.isWellFormed() || !reason.trim() || reason.length > 4000)) invalid();
      rejectSecret(reason);
      const key = this.#uiKey(options, context);
      return await this.#enqueue(async () => {
        const verify = () => this.#verify(uiContext, true);
        verify();
        const head = await this.#syncHead();
        const marker = intentOf({ op: 'undo', targetChangeId, reason }, context, true);
        const prior = await this.#ledger.findCommittedReceipt(key, head);
        if (prior) return this.#replay(prior, marker, 'undo', context, true);
        verify();
        const digest = sha256(key);
        if (this.#noops.has(digest) || this.#privateNoops.has(digest)) fail('IDEMPOTENCY_CONFLICT');
        const change = await this.#ledger.getChange(targetChangeId, { commit: head });
        if (change?.owner_id !== context.ownerId) fail('TARGET_CHANGE_NOT_FOUND');
        const ids = change.affected_memory_ids ?? [...new Set([change.target_memory_id, change.result_memory_id].filter(Boolean))];
        const records = ids.map(id => this.#records.get(id));
        if (records.some(record => !permittedInUi(record, context))
            || (change.before_records ?? (change.before ? [change.before] : [])).some(record => !inScope(record.scope, context.workspaceId))) {
          fail('TARGET_CHANGE_NOT_FOUND');
        }
        if (records.some(record => record.last_change_id !== targetChangeId)) fail('UNDO_SUPERSEDED_BY_LATER_CHANGE');
        const additions = await this.#ledger.git.addedChanges(head, 'changes/' + targetChangeId + '.json');
        const commit = additions.at(-1)?.commit;
        if (!commit) fail('TARGET_CHANGE_NOT_FOUND');
        const parents = (await this.#ledger.git.run(['show', '-s', '--format=%P', commit])).trim().split(/\s+/u).filter(Boolean);
        if (parents.length === 1) {
          for (const current of records) {
            const previous = await this.#ledger.getMemory(current.memory_id, { commit: parents[0] });
            if (!previous) continue;
            rejectSecret([previous.content, previous.tags, previous.entities, previous.slot_key]);
            if (!context.allowDeclassify && isEffectivelyPrivate(current) && !isEffectivelyPrivate(previous)) {
              fail('SENSITIVITY_DOWNGRADE_FORBIDDEN');
            }
          }
        }
        const targets = records.map(record => ({ memory_id: record.memory_id, expected_base_change_id: record.last_change_id }));
        return this.#commit({ idempotency_key: key, change_type: 'UNDO', target_change_id: targetChangeId, targets, reason },
          { context, trusted: true, auto: false, marker, targetIds: ids, verify, op: 'undo' });
      });
    } catch (error) {
      return errorResult(error);
    }
  }

  trustedList(uiContext, { scope = 'all', includeInactive = false } = {}) {
    try {
      this.#requireOpen();
      const context = this.#verify(uiContext, true);
      const resolvedScope = resolveScope(scope, context.workspaceId, { read: true });
      if (typeof includeInactive !== 'boolean') invalid();
      const now = this.#now().getTime();
      const memories = [...this.#records.values()].filter(record => permittedInUi(record, context)
        && inScope(record.scope, context.workspaceId, resolvedScope)
        && (includeInactive || record.status === 'active' && isValidAt(record, now)));
      return { ok: true, memories: structuredClone(memories) };
    } catch (error) {
      return errorResult(error);
    }
  }

  trustedGet(uiContext, memoryId) {
    try {
      this.#requireOpen();
      const context = this.#verify(uiContext, true);
      const record = this.#records.get(memoryId);
      if (!permittedInUi(record, context)) fail('HANDLE_UNKNOWN');
      return { ok: true, memory: structuredClone(record) };
    } catch (error) {
      return errorResult(error);
    }
  }
}

export function createMemoryEngine(options) {
  return new MemoryEngine(options);
}
