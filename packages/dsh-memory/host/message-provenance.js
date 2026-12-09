/**
 * Strict message provenance verification and L0-to-CharacterCore turn adapter.
 *
 * Rules enforced here:
 * - Never infer user authorship from role, prose text, or message ordering alone.
 * - Real DSH 0.2.2-rc.5 Web interactive turns carry `source.kind === 'user'` AND
 *   a non-empty string `source.rpcId`; Headless CLI turns omit `rpcId` and must
 *   not enter S3 as formal interactive human experiences.
 * - Reject runtime-context, compaction checkpoints, history replays, tool outputs,
 *   system messages, subagent sessions, synthetic/plugin/goal messages, paste/role
 *   hazards, secrets, and PII.
 * - Never fabricate event sequence numbers or timestamps.
 */

import { createHash } from 'node:crypto';
import { completedTurns, projectTurns, userFacingTurns } from '../../l0-conversation/src/index.js';
import { assertNoSensitiveText, validateTurn } from '../../character-core/src/extractor-validator.js';
import { identifier } from '../../character-core/src/rules.js';
import { plainMessageText, syntheticFlags } from './session-evidence.js';

export const PROVENANCE_KINDS = Object.freeze({
  VERIFIED_HUMAN_INTERACTIVE: 'verified_human_interactive',
  ASSISTANT_REPLY: 'assistant_reply',
  TOOL_OUTPUT: 'tool_output',
  SYSTEM_MESSAGE: 'system_message',
  RUNTIME_CONTEXT: 'runtime_context',
  COMPACTION_SUMMARY: 'compaction_summary',
  HISTORY_REPLAY: 'history_replay',
  UNVERIFIED_USER_SOURCE: 'unverified_user_source',
});

const CONTROL_CHARS = /[\u0000-\u0008\u000e-\u001f\u007f]/u;
const PASTE_HAZARD = /<\/?(?:document|system|assistant|developer|tool|user)\b|\x60{3}|^\s*(?:>|\| |(?:system|developer|assistant|user|tool)\s*:|#{3,}\s|\[SYSTEM\]|(?:ERROR|WARN|INFO|TRACE|DEBUG)(?:\b|:)|at\s+\S+\s*\(|\d{4}-\d\d-\d\d[T ].*(?:ERROR|WARN|INFO|DEBUG))/imu;
const LEADING_QUOTE = /^["“‘「『]/u;
const NON_USER_BLOCK = /^(?:tool(?:[-_/](?:use|call|result|output))?|function|assistant|model|compact(?:ion)?|summary|thinking|reasoning)$/iu;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function unwrapEventMessage(eventOrMessage) {
  if (!isPlainObject(eventOrMessage)) return { event: null, message: null };
  if (typeof eventOrMessage.type === 'string' && Object.hasOwn(eventOrMessage, 'data')) {
    const data = eventOrMessage.data;
    const message = isPlainObject(data?.message) ? data.message : isPlainObject(data) ? data : null;
    return { event: eventOrMessage, message };
  }
  return { event: null, message: eventOrMessage };
}

function hasValidRpcId(source) {
  return typeof source?.rpcId === 'string'
    && source.rpcId.trim().length > 0
    && source.rpcId.length <= 256
    && !CONTROL_CHARS.test(source.rpcId);
}

function assistantPlainText(message) {
  const content = message?.content;
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return typeof message?.text === 'string' ? message.text.trim() : '';
  return content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
    .trim();
}

export function normalizeEventTimestamp(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return null;
}

export function normalizeWorkspaceId(raw, fallback = 'default') {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length > 0 && identifier(trimmed)) return trimmed;
    if (trimmed.length > 0) {
      const normalized = trimmed.replaceAll('\\', '/').toLowerCase();
      return 'ws-' + createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 16);
    }
  }
  return identifier(fallback) ? fallback : 'default';
}

export function sliceCodePoints(text, maxChars) {
  return Array.from(String(text)).slice(0, maxChars).join('');
}

/**
 * Validate plain text against CharacterCore's span, hazard, secret, and PII rules.
 * Returns admitted span metadata or an explicit rejection reason.
 */
export function extractAdmittedSpans(rawText) {
  if (typeof rawText !== 'string') return { ok: false, reason: 'empty-text', text: '', spans: [] };
  const text = rawText.trim();
  const codePointLength = Array.from(text).length;
  if (codePointLength === 0) return { ok: false, reason: 'empty-text', text: '', spans: [] };
  if (codePointLength > 8192 || text.length > 32_768) return { ok: false, reason: 'text-too-long', text: '', spans: [] };
  if (CONTROL_CHARS.test(text)) return { ok: false, reason: 'control-chars', text: '', spans: [] };
  const normalized = text.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/gu, '');
  if (PASTE_HAZARD.test(normalized)) return { ok: false, reason: 'paste-or-role-hazard', text: '', spans: [] };
  if (LEADING_QUOTE.test(text.trimStart())) return { ok: false, reason: 'quoted-text-excluded', text: '', spans: [] };
  try {
    assertNoSensitiveText(text);
  } catch {
    return { ok: false, reason: 'secret-or-pii', text: '', spans: [] };
  }
  const quoteText = sliceCodePoints(text, 160);
  return {
    ok: true,
    reason: null,
    text,
    spans: [{ start_offset: 0, end_offset: text.length }],
    quoteSpan: { start_offset: 0, end_offset: quoteText.length },
  };
}

/**
 * Strictly classify a DSH L0 event or message by verified provenance.
 */
export function classifyMessageProvenance(eventOrMessage, { inheritedEventCount = 0, sessionOrigin = null } = {}) {
  const { event, message } = unwrapEventMessage(eventOrMessage);
  const seq = event?.seq;
  const eventType = event?.type;
  const surfaceOp = event?.surfaceOp;

  if (sessionOrigin === 'subagent') {
    return { kind: PROVENANCE_KINDS.UNVERIFIED_USER_SOURCE, admitted: false, reason: 'subagent-session' };
  }
  if (Number.isInteger(seq) && Number.isInteger(inheritedEventCount) && seq < inheritedEventCount) {
    return { kind: PROVENANCE_KINDS.HISTORY_REPLAY, admitted: false, reason: 'inherited-history-replay' };
  }
  if (eventType === 'tool/result') {
    return { kind: PROVENANCE_KINDS.TOOL_OUTPUT, admitted: false, reason: 'tool-result-event' };
  }
  if (eventType === 'assistant/message') {
    return { kind: PROVENANCE_KINDS.ASSISTANT_REPLY, admitted: false, reason: 'assistant-message' };
  }
  if (!message) {
    return { kind: PROVENANCE_KINDS.UNVERIFIED_USER_SOURCE, admitted: false, reason: 'missing-message' };
  }

  const role = message.role;
  const source = isPlainObject(message.source) ? message.source : null;
  const sourceKind = typeof source?.kind === 'string' ? source.kind : null;

  if (isPlainObject(surfaceOp) && surfaceOp.op === 'replace') {
    return { kind: PROVENANCE_KINDS.COMPACTION_SUMMARY, admitted: false, reason: 'surface-replace-compaction' };
  }
  if (sourceKind === 'compact-checkpoint' || sourceKind === 'compaction' || source?.compactionId != null) {
    return { kind: PROVENANCE_KINDS.COMPACTION_SUMMARY, admitted: false, reason: 'compaction-summary' };
  }
  if (sourceKind === 'runtime-context' || source?.form === 'snapshot') {
    return { kind: PROVENANCE_KINDS.RUNTIME_CONTEXT, admitted: false, reason: 'runtime-context' };
  }
  if (sourceKind === 'replay' || sourceKind === 'session-reference') {
    return { kind: PROVENANCE_KINDS.HISTORY_REPLAY, admitted: false, reason: 'history-replay-source' };
  }
  if (role === 'tool' || sourceKind === 'tool') {
    return { kind: PROVENANCE_KINDS.TOOL_OUTPUT, admitted: false, reason: 'tool-output' };
  }
  if (role === 'system' || role === 'developer' || sourceKind === 'system') {
    return { kind: PROVENANCE_KINDS.SYSTEM_MESSAGE, admitted: false, reason: 'system-message' };
  }
  if (role === 'assistant' || sourceKind === 'model' || sourceKind === 'assistant') {
    return { kind: PROVENANCE_KINDS.ASSISTANT_REPLY, admitted: false, reason: 'assistant-reply' };
  }

  if (eventType !== undefined && eventType !== 'user/message') {
    return { kind: PROVENANCE_KINDS.UNVERIFIED_USER_SOURCE, admitted: false, reason: `non-user-event:${eventType}` };
  }
  if (event && surfaceOp !== undefined && surfaceOp !== 'append') {
    return { kind: PROVENANCE_KINDS.UNVERIFIED_USER_SOURCE, admitted: false, reason: 'non-append-surface-op' };
  }
  if (role !== undefined && role !== 'user') {
    return { kind: PROVENANCE_KINDS.UNVERIFIED_USER_SOURCE, admitted: false, reason: `unexpected-role:${role}` };
  }
  if (!source || sourceKind !== 'user') {
    return {
      kind: PROVENANCE_KINDS.UNVERIFIED_USER_SOURCE,
      admitted: false,
      reason: sourceKind ? `non-user-source:${sourceKind}` : 'missing-source',
    };
  }
  if (syntheticFlags(message) || (event && syntheticFlags(event.data))) {
    return { kind: PROVENANCE_KINDS.UNVERIFIED_USER_SOURCE, admitted: false, reason: 'synthetic-or-plugin-flagged' };
  }
  if (Array.isArray(message.content) && message.content.some(block => NON_USER_BLOCK.test(String(block?.type ?? '')))) {
    return { kind: PROVENANCE_KINDS.UNVERIFIED_USER_SOURCE, admitted: false, reason: 'non-user-content-block' };
  }
  if (!hasValidRpcId(source)) {
    return { kind: PROVENANCE_KINDS.UNVERIFIED_USER_SOURCE, admitted: false, reason: 'missing-interactive-rpc-id' };
  }

  const rawText = plainMessageText(message);
  const spanCheck = extractAdmittedSpans(rawText);
  if (!spanCheck.ok) {
    return { kind: PROVENANCE_KINDS.UNVERIFIED_USER_SOURCE, admitted: false, reason: spanCheck.reason };
  }

  return {
    kind: PROVENANCE_KINDS.VERIFIED_HUMAN_INTERACTIVE,
    admitted: true,
    reason: null,
    rpcId: source.rpcId.trim(),
    text: spanCheck.text,
    spans: spanCheck.spans,
    quoteSpan: spanCheck.quoteSpan,
  };
}

/**
 * Convert one authoritative L0 completed turn into a validated CharacterCore turn payload.
 * Uses packages/l0-conversation/src/index.js so L0 turn boundaries and inherited prefixes
 * follow the repository's single L0 contract.
 */
export function buildCharacterTurnFromL0({
  session,
  events,
  turnNumber,
  inheritedEventCount = 0,
  workspaceId,
  sensitivity = 'normal',
  domain = 'mixed',
  minOccurredAt = null,
}) {
  if (!isPlainObject(session) || typeof session.id !== 'string' || !identifier(session.id)) {
    return { admitted: false, reason: 'invalid-session-id', classifications: [] };
  }
  if (session.origin === 'subagent') {
    return { admitted: false, reason: 'subagent-session', classifications: [] };
  }
  if (!Array.isArray(events) || !Number.isInteger(turnNumber) || turnNumber < 1) {
    return { admitted: false, reason: 'invalid-l0-input', classifications: [] };
  }

  let projected;
  try {
    projected = projectTurns({ session, events, inheritedEventCount });
  } catch (error) {
    return { admitted: false, reason: `l0-projection-error:${error.message}`, classifications: [] };
  }

  const eligible = completedTurns(userFacingTurns(projected));
  const targetTurn = eligible.find(item => item.turn === turnNumber);
  if (!targetTurn) {
    return { admitted: false, reason: 'turn-not-completed-or-not-found', classifications: [] };
  }
  if (!Number.isSafeInteger(targetTurn.end_seq) || targetTurn.end_seq < 1) {
    return { admitted: false, reason: 'invalid-turn-end-seq', classifications: [] };
  }

  const classifications = [];
  const admittedMessages = [];
  let primaryUser = null;
  let lastSeq = 0;

  for (const event of targetTurn.events) {
    if (!['user/message', 'assistant/message', 'tool/result'].includes(event.type)) continue;
    const verdict = classifyMessageProvenance(event, {
      inheritedEventCount,
      sessionOrigin: session.origin ?? null,
    });
    classifications.push({ seq: event.seq, type: event.type, kind: verdict.kind, admitted: verdict.admitted, reason: verdict.reason });

    if (verdict.kind === PROVENANCE_KINDS.VERIFIED_HUMAN_INTERACTIVE && verdict.admitted) {
      if (!Number.isSafeInteger(event.seq) || event.seq < 1 || event.seq <= lastSeq || event.seq > targetTurn.end_seq) {
        return { admitted: false, reason: 'invalid-user-event-seq', classifications };
      }
      const messageRecord = {
        session_id: session.id,
        event_seq: event.seq,
        speaker: 'user',
        host_source: 'human_interactive',
        text: verdict.text,
        allowed_spans: verdict.spans,
      };
      admittedMessages.push(messageRecord);
      primaryUser ??= {
        eventSeq: event.seq,
        rpcId: verdict.rpcId,
        message: messageRecord,
        quoteSpan: verdict.quoteSpan,
      };
      lastSeq = event.seq;
      continue;
    }

    if (verdict.kind === PROVENANCE_KINDS.ASSISTANT_REPLY && event.type === 'assistant/message') {
      if (!Number.isSafeInteger(event.seq) || event.seq <= lastSeq || event.seq > targetTurn.end_seq) continue;
      const assistantMsg = isPlainObject(event.data?.message) ? event.data.message : event.data;
      const spanCheck = extractAdmittedSpans(assistantPlainText(assistantMsg));
      if (!spanCheck.ok) continue;
      admittedMessages.push({
        session_id: session.id,
        event_seq: event.seq,
        speaker: 'assistant',
        host_source: 'assistant_reply',
        text: spanCheck.text,
        allowed_spans: spanCheck.spans,
      });
      lastSeq = event.seq;
    }
  }

  if (!primaryUser) {
    const firstUserReject = classifications.find(item => item.type === 'user/message')?.reason ?? 'no-verified-human-message';
    return { admitted: false, reason: firstUserReject, classifications };
  }

  const rawTime = normalizeEventTimestamp(targetTurn.ended_at ?? targetTurn.started_at);
  if (!rawTime) {
    return { admitted: false, reason: 'invalid-turn-timestamp', classifications };
  }
  const occurredAt = minOccurredAt && rawTime < minOccurredAt ? minOccurredAt : rawTime;
  const resolvedWorkspace = normalizeWorkspaceId(workspaceId ?? session.workspaceId ?? session.cwd, 'default');

  const rawTurn = {
    session_id: session.id,
    turn_seq: targetTurn.end_seq,
    reason: 'completed',
    scope: 'workspace',
    workspace_id: resolvedWorkspace,
    sensitivity,
    domain,
    occurred_at: occurredAt,
    messages: admittedMessages,
  };

  try {
    const validatedTurn = validateTurn(rawTurn);
    return {
      admitted: true,
      reason: null,
      turn: validatedTurn,
      turnNumber: targetTurn.turn,
      primaryUser,
      classifications,
    };
  } catch (error) {
    return {
      admitted: false,
      reason: `turn-validation-failed:${error.message}`,
      classifications,
    };
  }
}
