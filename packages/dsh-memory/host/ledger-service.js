import { createMemoryEngine, EngineError, scanSecrets } from '../../memory-engine/src/index.js';
import { EvidenceError, MemoryLedger, SchemaError } from '../../provider-git-ledger/src/ledger.js';
import { LedgerLockError, RepoLock } from '../../provider-git-ledger/src/lock.js';
import { newChangeId, validateSourceRef } from '../../provider-git-ledger/src/schema.js';

export const OWNER_ID = 'local-user';

const codeErrors = Object.freeze({
  STALE_TARGET: [409, 'stale'],
  HANDLE_UNKNOWN: [404, 'missing'],
  TARGET_CHANGE_NOT_FOUND: [404, 'missing'],
  UNDO_SUPERSEDED_BY_LATER_CHANGE: [409, 'undo-superseded'],
  SENSITIVITY_DOWNGRADE_FORBIDDEN: [403, 'sensitivity-downgrade-forbidden'],
  SCOPE_FORBIDDEN: [403, 'scope-forbidden'],
  SCOPE_MISMATCH: [409, 'scope-mismatch'],
  DUPLICATE_EXISTS: [409, 'duplicate'],
  POSSIBLE_CONFLICT: [409, 'possible-conflict'],
  IDEMPOTENCY_CONFLICT: [409, 'idempotency-conflict'],
  LOCAL_ONLY_BLOCKED: [403, 'local-only-blocked'],
  REMOTE_TAINT_BLOCKED: [403, 'remote-taint-blocked'],
  NO_TURN_CONTEXT: [422, 'no-evidence'],
  NO_UI_CONTEXT: [403, 'forbidden'],
  ENGINE_ROOT_IN_USE: [503, 'busy'],
  ENGINE_NOT_OPEN: [503, 'unavailable'],
  ENGINE_CLOSED: [503, 'unavailable'],
});

export function toApiError(error) {
  if (error?.name === 'EvidenceError') return { status: 422, error: 'no-evidence' };
  let code = error?.code ?? error?.details?.code;
  if (['STALE_BASE', 'TARGET_INACTIVE'].includes(code)) code = 'STALE_TARGET';
  if (code === 'SCOPE_ESCALATION') code = 'SCOPE_FORBIDDEN';
  if (code === 'SECRET_DETECTED') {
    return { status: 422, error: code, category: error.details?.category ?? error.category };
  }
  if (code === 'INVALID_ARGS' || error?.name === 'SchemaError') return { status: 422, error: 'invalid' };
  if (Object.hasOwn(codeErrors, code)) {
    const [status, label] = codeErrors[code];
    return { status, error: label, code };
  }
  if (error?.name === 'LedgerConflictError') {
    if (/does not exist/u.test(error.message)) return { status: 404, error: 'missing' };
    if (/working tree is dirty/u.test(error.message)) return { status: 503, error: 'ledger-dirty' };
    return { status: 409, error: 'stale', code: 'STALE_TARGET' };
  }
  if (error?.name === 'LedgerLockError') return { status: 503, error: 'busy' };
  return { status: 500, error: 'internal' };
}

export function toUiMemory(record, version = record.version) {
  const firstRef = record.source_refs?.[0];
  return {
    ...record,
    id: record.memory_id,
    version,
    accepted_at: record.updated_at,
    source_kind: record.source_kind ?? null,
    source: record.source ?? (firstRef ? { session_id: firstRef.session_id, event_seq: firstRef.event_seq } : null),
    sensitivity: record.sensitivity ?? null,
  };
}

const mutationFields = ['content', 'type', 'scope', 'tier', 'sensitivity', 'ttl_days',
  'valid_to', 'slot_key', 'tags', 'entities', 'related_ids', 'reason_kind', 'reason'];

function toolInput(op, input) {
  const fields = op === 'forget' ? ['reason'] : mutationFields;
  return { op, ...Object.fromEntries(fields.filter(key => input[key] !== undefined).map(key => [key, input[key]])) };
}

function requireResult(result) {
  if (result.ok) return result;
  const { code, ok, ...details } = result;
  throw new EngineError(code, details);
}

export function createLedgerService(options = {}) {
  const { root, ownerId = OWNER_ID, verifyEvidence, keepOpen = false, ...engineOptions } = options;
  if (typeof root !== 'string' || root === '') throw new Error('ledger root is required');
  const verifyRefs = async (refs, signal) => {
    if (refs.length === 0) return { verified: false, reason: 'no-source-refs' };
    if (!verifyEvidence) return { verified: false, reason: 'no session verifier configured' };
    const checked = await verifyEvidence(refs, signal);
    if (checked?.verified !== true) throw new EvidenceError('evidence does not verify against the session log', checked);
    return { verified: true };
  };
  const makeEngine = () => createMemoryEngine({ ...engineOptions, root, ownerId, verifyEvidence: verifyRefs });
  const engine = makeEngine();
  const reader = new MemoryLedger({ root, ownerId, gitCommand: options.gitCommand });
  let reading;
  let operations = Promise.resolve();
  let closing = false;
  let retained = keepOpen;
  let retaining;

  function open() {
    if (closing) return Promise.reject(new EngineError('ENGINE_CLOSED'));
    if (retaining) return retaining;
    if (retained) return engine.open();
    retained = true;
    // A convenience operation may still have a temporary root reservation.
    retaining = operations.then(() => engine.open()).finally(() => { retaining = undefined; });
    operations = retaining.catch(() => {});
    return retaining;
  }

  function withEngine(work) {
    if (closing) return Promise.reject(new EngineError('ENGINE_CLOSED'));
    const pending = operations.then(async () => {
      // Legacy single-operation callers can share a root sequentially. Apps
      // and callers of open() retain the engine and its handle table.
      const scoped = retained ? engine : makeEngine();
      try {
        await scoped.open();
        return await work(scoped);
      } finally {
        if (scoped !== engine) await scoped.close();
      }
    });
    operations = pending.catch(() => {});
    return pending;
  }

  function openReader() {
    // Only called within withEngine(), after the engine has bootstrapped.
    reading ??= reader.open();
    return reading;
  }

  /**
   * Acquire a cross-process read/dispatch fence at a HEAD already reflected in
   * the engine projection. If HEAD moves between sync and lock acquisition,
   * retry rather than checking stale in-memory records.
   */
  async function acquireVisibilityFence() {
    const ready = await openReader();
    // Each caller needs its own lease object; the resolved repository and OS
    // gate remain shared with writers and every other host process.
    const lock = new RepoLock(ready.root);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const synced = await engine.sync();
      const release = await lock.acquire();
      let released = false;
      const releaseOnce = async () => {
        if (released) return;
        released = true;
        await release();
      };
      try {
        const head = await ready.readHead();
        if (head === synced.head) return { head, release: releaseOnce };
      } catch (error) {
        await releaseOnce();
        throw error;
      }
      await releaseOnce();
    }
    throw new LedgerLockError('ledger HEAD kept changing while acquiring outbound visibility fence', {
      phase: 'visibility-fence', attempts: 3,
    });
  }

  async function close() {
    closing = true;
    await operations;
    await reading?.catch(() => {});
    await engine.close();
  }

  async function listMemories(scoped, { workspaceId = null, scope = 'all', includeInactive = true, withVersions = true } = {}) {
    const context = scoped.createUiContext({ workspaceId });
    const { memories } = requireResult(scoped.trustedList(context, { scope, includeInactive }));
    if (!withVersions) return memories.map(record => toUiMemory(record));
    const ready = await openReader();
    return Promise.all(memories.map(async record => {
      const versions = await ready.history(record.memory_id);
      const index = versions.findIndex(entry => entry.change_id === record.last_change_id);
      return toUiMemory(record, Math.max(1, index + 1));
    }));
  }

  /**
   * Recent ledger commits across every memory, newest first. Read-only: this
   * reads the Git history the writer already produced, it never writes.
   */
  async function recentChanges(limit = 20) {
    const ready = await openReader();
    const head = await ready.readHead();
    let raw;
    try {
      raw = await ready.git.run(['log', '--format=%H%x1f%cI', '--name-only', '--', 'changes/']);
    } catch {
      return { head, changes: [] };
    }
    // One commit prints a "<hash>\x1f<time>" header line, a blank line, then the
    // paths it touched; the next header follows immediately.
    const lines = String(raw ?? '').split('\n');
    const isHeader = (line) => /^[0-9a-f]{40}\x1f/u.test(line);
    const changes = [];
    for (let index = 0; index < lines.length && changes.length < limit; index += 1) {
      if (!isHeader(lines[index])) continue;
      const [hash, time] = lines[index].split('\x1f');
      let file;
      for (let probe = index + 1; probe < lines.length; probe += 1) {
        if (isHeader(lines[probe])) break;
        const candidate = lines[probe].trim();
        if (candidate.endsWith('.json')) { file = candidate; break; }
      }
      if (file === undefined) continue;
      let change;
      try {
        change = JSON.parse(await ready.git.show(hash, file));
      } catch {
        continue;
      }
      if (change === null || typeof change !== 'object') continue;
      const memoryId = typeof change.result_memory_id === 'string' ? change.result_memory_id
        : (typeof change.target_memory_id === 'string' ? change.target_memory_id : null);
      let content = typeof change.content === 'string' ? change.content : null;
      if (content === null && memoryId !== null) {
        // The change file may omit the text; the record at that commit is the truth.
        try {
          const record = JSON.parse(await ready.git.showOrUndefined(hash, `records/${memoryId}.json`));
          if (record !== null && typeof record === 'object' && typeof record.content === 'string') content = record.content;
        } catch {
          content = null;
        }
      }
      // What the change actually changed (§4.6 review): the record at this
      // commit is the after-state, the parent commit holds the before-state.
      // A missing parent or unreadable file yields null, never a guess.
      const recordAt = async (commit, id) => {
        if (id === null || typeof commit !== 'string' || commit === '') return null;
        try {
          const record = JSON.parse(await ready.git.show(commit, `records/${id}.json`));
          if (record === null || typeof record !== 'object') return null;
          return {
            content: typeof record.content === 'string' ? record.content : null,
            status: typeof record.status === 'string' ? record.status : null,
            type: typeof record.type === 'string' ? record.type : null,
          };
        } catch {
          return null;
        }
      };
      const after = await recordAt(hash, memoryId);
      let before = null;
      if (change.change_type !== 'ADD' && memoryId !== null) {
        try {
          const parent = String(await ready.git.run(['rev-parse', `${hash}^`])).trim();
          before = await recordAt(parent, memoryId);
        } catch {
          before = null;
        }
      }
      changes.push({
        commit: hash,
        committed_at: typeof time === 'string' && time !== '' ? time : null,
        change_id: typeof change.change_id === 'string' ? change.change_id : null,
        change_type: typeof change.change_type === 'string' ? change.change_type : null,
        actor: typeof change.actor === 'string' ? change.actor : null,
        reason: typeof change.reason === 'string' ? change.reason : '',
        memory_id: memoryId,
        content,
        before,
        after,
      });
    }
    return { head, changes };
  }

  /** Version timeline of one memory, oldest first. Read-only: no write path. */
  async function history(memoryId) {
    const ready = await openReader();
    const entries = await ready.history(memoryId);
    return entries.map((entry, index) => {
      const change = entry && typeof entry.change === 'object' && entry.change !== null ? entry.change : {};
      const record = entry && typeof entry.record === 'object' && entry.record !== null ? entry.record : {};
      return {
        version: index + 1,
        commit: typeof entry.commit === 'string' ? entry.commit : null,
        committed_at: typeof entry.committed_at === 'string' ? entry.committed_at
          : (typeof change.created_at === 'string' ? change.created_at : null),
        change_id: typeof entry.change_id === 'string' ? entry.change_id : null,
        change_type: typeof change.change_type === 'string' ? change.change_type : null,
        reason: typeof change.reason === 'string' ? change.reason : '',
        actor: typeof change.actor === 'string' ? change.actor : null,
        content: typeof record.content === 'string' ? record.content : '',
        status: typeof record.status === 'string' ? record.status : null,
        // Each version was written with its own refs; the timeline must be able
        // to point at the words that version actually rested on.
        source_refs: Array.isArray(record.source_refs)
          ? record.source_refs.filter((ref) => ref !== null && typeof ref === 'object')
          : [],
      };
    });
  }

  async function state(scoped, opts) {
    const ready = await openReader();
    const head = await ready.readHead();
    return { head, memories: await listMemories(scoped, opts) };
  }

  const findReceiptByKey = async key => (await openReader()).findCommittedReceipt(key);

  function runWrite(op, input) {
    return withEngine(async scoped => {
      // Existing HTTP and migration callers use ledger-shaped responses.
      const key = input.idempotencyKey === undefined ? newChangeId() : input.idempotencyKey;
      const args = toolInput(op, input);
      const category = scanSecrets(input);
      if (category) throw new EngineError('SECRET_DETECTED', { category });
      const workspaceId = input.workspaceId ?? null;
      const writeOptions = {
        idempotencyKey: key,
        expectedBaseChangeId: input.expectedBaseChangeId,
        expectedBaseChangeIds: input.expectedBaseChangeIds,
      };
      const prior = typeof key === 'string' ? await findReceiptByKey(key) : undefined;
      let refs;
      if (input.sourceRefs !== undefined) {
        if (!Array.isArray(input.sourceRefs) || input.sourceRefs.length === 0) throw new SchemaError('source_refs must be non-empty');
        refs = Array.from(input.sourceRefs, ref => {
          const valid = validateSourceRef(ref);
          const eventType = valid.event_type ?? 'user/message';
          if (eventType !== 'user/message' && eventType !== 'user') throw new EvidenceError('a user message is required');
          return { ...valid, event_type: eventType };
        });
        await verifyRefs(refs);
      }
      let result;
      if (op === 'save' && refs && args.sensitivity !== 'private') {
        if (args.sensitivity !== undefined && args.sensitivity !== 'normal') throw new SchemaError('invalid sensitivity');
        delete args.sensitivity;
        const [turnRef] = refs;
        const context = scoped.createTurnContext({
          ownerId, workspaceId, sessionId: turnRef.session_id, turnId: String(turnRef.event_seq),
          requestId: key, sourceKind: 'user', sourceRefs: refs,
          turnRef: { ...turnRef, event_type: turnRef.event_type ?? 'user/message' }, allowedOps: ['save'],
        });
        result = requireResult(await scoped.executeTool('memory_write', args, context, writeOptions));
      } else {
        const context = scoped.createUiContext({
          workspaceId, allowDeclassify: input.allowDeclassify, allowScopeChange: input.allowScopeChange,
        });
        if (op === 'undo') {
          result = requireResult(await scoped.trustedUndo(context, input.targetChangeId, { idempotencyKey: key, reason: input.reason }));
        } else {
          if (op === 'update' || op === 'forget') args.target = input.memoryId;
          if (op === 'merge') args.targets = input.memoryIds ?? input.targets;
          result = requireResult(await scoped.trustedWrite(context, args, writeOptions));
        }
      }
      if (result.code === 'NOOP_UNCHANGED') return { status: result.code, memory_id: result.memoryId };
      const receipt = prior ?? await findReceiptByKey(key);
      if (!receipt) return { status: 'PRIVATE_NOOP' };
      const memory = scoped.trustedGet(scoped.createUiContext({ workspaceId }), receipt.memory_id).memory;
      const versions = memory ? await (await openReader()).history(receipt.memory_id) : [];
      return {
        status: prior ? 'replayed' : 'committed',
        change_id: receipt.change_id,
        commit: receipt.commit,
        memory_id: receipt.memory_id,
        committed_at: receipt.committed_at,
        ...(memory ? { memory: toUiMemory(memory, Math.max(1, versions.findIndex(entry => entry.change_id === memory.last_change_id) + 1)) } : {}),
        ...(result.notice ? { notice: result.notice } : {}),
      };
    });
  }

  function apply(proposal) {
    const op = { ADD: 'save', UPDATE: 'update', SUPERSEDE: 'update', MERGE: 'merge', RETRACT: 'forget', UNDO: 'undo' }[proposal?.change_type];
    if (!op) return Promise.reject(new SchemaError('unsupported change_type'));
    return runWrite(op, {
      ...proposal, memoryId: proposal.target_memory_id, targetChangeId: proposal.target_change_id,
      memoryIds: proposal.targets?.map(target => target.memory_id),
      expectedBaseChangeId: proposal.expected_base_change_id,
      expectedBaseChangeIds: proposal.targets && Object.fromEntries(proposal.targets.map(target => [target.memory_id, target.expected_base_change_id])),
      reason_kind: proposal.resolution_kind ?? proposal.reason_kind,
      sourceRefs: Object.hasOwn(proposal, 'source_refs') ? proposal.source_refs : proposal.sourceRefs,
      idempotencyKey: proposal.idempotency_key ?? proposal.idempotencyKey,
    });
  }

  return {
    engine, open, close, acquireVisibilityFence,
    sync: () => withEngine(scoped => scoped.sync()),
    state: opts => withEngine(scoped => state(scoped, opts)),
    listMemories: opts => withEngine(scoped => listMemories(scoped, opts)),
    history: memoryId => withEngine(() => history(memoryId)),
    recentChanges: limit => withEngine(() => recentChanges(limit)),
    findReceiptByKey: key => withEngine(() => findReceiptByKey(key)),
    createTurnContext: engine.createTurnContext.bind(engine),
    createUiContext: engine.createUiContext.bind(engine),
    preloadSessionHandles: engine.preloadSessionHandles.bind(engine),
    executeTool: engine.executeTool.bind(engine),
    trustedWrite: engine.trustedWrite.bind(engine),
    trustedUndo: engine.trustedUndo.bind(engine),
    add: input => runWrite('save', input),
    update: input => runWrite('update', input),
    merge: input => runWrite('merge', input),
    retract: input => runWrite('forget', input),
    undo: input => runWrite('undo', input),
    apply, ownerId, errorFor: toApiError,
  };
}
