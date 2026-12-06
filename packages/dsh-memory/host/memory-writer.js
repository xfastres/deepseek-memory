import { canonicalJson, sha256 } from '../../provider-git-ledger/src/schema.js';

export class WriteGateError extends Error {
  constructor({ status, error, code, category }) {
    super(code ?? error);
    this.name = 'WriteGateError';
    Object.assign(this, { status, error, code, category });
  }
}

// The engine also derives this key when callers supply only a call ID.
export function turnWriteKey({ ownerId, workspaceId, sessionId, requestId }, callId) {
  return 'memory-engine:' + sha256(canonicalJson([ownerId, workspaceId, sessionId, requestId, callId ?? null]));
}

export function createMemoryWriter({ service, capacity = 100, now = () => new Date() }) {
  const receipts = new Map();

  function remember(result, { op, sessionId = null, status = result.status, redacted = false } = {}) {
    const changeId = result.change_id ?? result.changeId;
    if (!changeId || receipts.has(changeId)) return;
    receipts.set(changeId, Object.freeze({
      id: changeId, op: op ?? result.op, status, changeId,
      memoryId: result.memory_id ?? result.memoryId ?? null,
      sessionId, undoable: true, redacted, notice: result.notice ?? null,
      at: result.committed_at ?? now().toISOString(),
    }));
    if (receipts.size > capacity) receipts.delete(receipts.keys().next().value);
  }

  function markUndone(changeId) {
    const entry = receipts.get(changeId);
    if (entry?.undoable) receipts.set(changeId, Object.freeze({ ...entry, undoable: false }));
  }

  // Always return the engine's model-safe result verbatim. A private save and
  // a private duplicate intentionally look identical here. Only Git can tell
  // the host whether there is a change available to undo.
  async function writeFromTurn({ args, turnContext, callId, idempotencyKey }) {
    const result = await service.executeTool('memory_write', args, turnContext, { callId, idempotencyKey });
    if (!result.ok || result.code === 'NOOP_UNCHANGED' || result.code === 'PRIVATE_NOOP') return result;
    try {
      const key = idempotencyKey ?? turnWriteKey(turnContext, callId);
      const committed = await service.findReceiptByKey(key);
      if (committed) remember({ ...committed, notice: result.notice }, {
        op: result.op, status: result.status, sessionId: turnContext.sessionId,
        redacted: result.redacted === true || result.sensitivity === 'private',
      });
    } catch {
      // A post-commit receipt lookup cannot alter the response seen by the model.
    }
    return result;
  }

  async function fromUi({ uiContext, workspaceId, allowDeclassify, allowScopeChange }, invoke) {
    try {
      await service.open();
      uiContext ??= service.createUiContext({ workspaceId, allowDeclassify, allowScopeChange });
      const result = await invoke(uiContext);
      if (!result.ok) throw new WriteGateError(service.errorFor(result));
      remember(result, { sessionId: uiContext.sessionId, redacted: result.memory?.sensitivity === 'private' });
      return result;
    } catch (error) {
      throw error instanceof WriteGateError ? error : new WriteGateError(service.errorFor(error));
    }
  }

  // Trusted UI writes return the structured engine result on success and throw
  // a WriteGateError with the HTTP mapping on refusal. The context carries
  // authority. Optional settings cannot widen a supplied context.
  function writeFromUi({ input, expectedBaseChangeId, expectedBaseChangeIds, idempotencyKey, ...context }) {
    return fromUi(context, uiContext => service.trustedWrite(uiContext, input, {
      expectedBaseChangeId, expectedBaseChangeIds, idempotencyKey,
    }));
  }

  async function undo({ targetChangeId, reason, idempotencyKey, ...context }) {
    const result = await fromUi(context, uiContext => service.trustedUndo(uiContext, targetChangeId, { reason, idempotencyKey }));
    markUndone(targetChangeId);
    return result;
  }

  return {
    writeFromTurn, writeFromUi, undo,
    recordUiReceipt(result, op, targetChangeId) {
      if (result.status === 'committed' || result.status === 'replayed') {
        remember(result, { op, redacted: result.memory?.sensitivity === 'private' });
        if (op === 'undo') markUndone(targetChangeId);
      }
    },
    recentReceipts(limit = capacity) {
      const count = Number.isInteger(limit) ? Math.max(0, Math.min(capacity, limit)) : capacity;
      return [...receipts.values()].reverse().slice(0, count);
    },
  };
}
