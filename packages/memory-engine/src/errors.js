const MESSAGES = Object.freeze({
  ENGINE_NOT_OPEN: 'The memory engine is not open.',
  ENGINE_CLOSED: 'The memory engine is closed.',
  ENGINE_ROOT_IN_USE: 'Another memory engine already owns this root.',
  INVALID_ARGS: 'The arguments do not match the tool contract.',
  NO_TURN_CONTEXT: 'A valid host turn is required.',
  NO_UI_CONTEXT: 'A valid trusted UI context is required.',
  OP_NOT_PERMITTED: 'The host did not permit this write operation.',
  CORE_TIER_FORBIDDEN: 'Session extraction cannot write core memories.',
  SCOPE_FORBIDDEN: 'The requested scope is outside the current workspace.',
  REASON_KIND_MISMATCH: 'The requested reason kind is not supported by the user turn.',
  HANDLE_UNKNOWN: 'The handle is unavailable in this session.',
  STALE_TARGET: 'The write target is no longer current.',
  STALE_REF: 'The reference is no longer current.',
  VISIBILITY_CHANGED: 'Visibility changed during the read. Retry the request.',
  IDEMPOTENCY_CONFLICT: 'The retry key is bound to a different intent.',
  SECRET_DETECTED: 'A credential was detected.',
  QUOTA_EXCEEDED: 'The daily session-extraction quota has been reached.',
  LOCAL_ONLY_BLOCKED: 'Memory tools require a confirmed local model.',
  SENSITIVITY_DOWNGRADE_FORBIDDEN: 'Declassification requires explicit UI authority.',
  UNDO_SUPERSEDED_BY_LATER_CHANGE: 'A later change touched the undo targets.',
  TARGET_CHANGE_NOT_FOUND: 'The undo target is unavailable.',
  SCOPE_MISMATCH: 'Merge targets must share a scope.',
  LEDGER_ERROR: 'The ledger could not complete the operation.',
  KNOWLEDGE_UNAVAILABLE: 'The knowledge source could not complete the operation.',
});

export class EngineError extends Error {
  constructor(code, details) {
    super(MESSAGES[code] ?? code);
    this.name = 'EngineError';
    this.code = code;
    if (details !== undefined) this.details = Object.freeze({ ...details });
  }

  toResult() {
    return { ok: false, code: this.code, ...this.details };
  }
}
