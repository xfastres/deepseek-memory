// Turn -> evidence resolution.
//
// The Git ledger refuses an active memory without a real source ref, and a ref
// must carry the Session's own `event_seq`. The UI only knows a turn ordinal,
// so this module maps one onto the exact event that proves the claim: the
// first `user/message` inside that turn. No text is copied and no seq is
// invented — when the event cannot be located the answer is `undefined` and
// the caller must not write.
//
// The lookup is a pure function over `(seq, type)` records, which is exactly
// what `sessionQuery.listEvents()` returns, so it is testable without a Host.

import { createHash } from 'node:crypto';

/** sha256 of the exact quoted text; the ledger stores this instead of a copy. */
export function quoteDigest(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex');
}

const humanOrigins = new Set([
  'user', 'human', 'manual', 'user-input', 'user-rpc', 'web', 'web-ui',
  'browser', 'desktop', 'ui', 'cli', 'terminal', 'keyboard',
]);

export function syntheticFlags(message) {
  const source = message?.source;
  const origin = source?.origin?.kind ?? source?.origin;
  return message?.synthetic === true || message?.goalContinuation === true
    || source?.synthetic === true || source?.plugin != null || source?.form != null
    || (origin != null && (typeof origin !== 'string' || !humanOrigins.has(origin.toLowerCase())))
    || message?.payload?.synthetic === true || message?.payload?.goalContinuation === true;
}

export function isHumanMessage(message) {
  return message?.source?.kind === 'user' && (message.role === undefined || message.role === 'user') && !syntheticFlags(message);
}

/** Exact plain text for quote hashing, before removing document delimiters. */
export function plainMessageText(message) {
  const content = message?.content;
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return typeof message?.text === 'string' ? message.text.trim() : '';
  return content.filter(block => block?.type === 'text' && typeof block.text === 'string'
    && (block.role === undefined || block.role === 'user') && (block.source === undefined || isHumanMessage(block))
    && (block.author === undefined || (block.author?.kind ?? block.author) === 'user')
    && !syntheticFlags(block)).map(block => block.text).join('\n').trim();
}

const eventText = data => plainMessageText(data?.message ?? data);
const syntheticEvent = data => [data, data?.message].some(message => syntheticFlags(message)
  || (message?.source !== undefined && !isHumanMessage(message)));

function ordered(records) {
  return [...records].sort((left, right) => left.seq - right.seq);
}

/**
 * The seq of the first user message inside one turn.
 *
 * @param {Array<{seq: number, type: string}>} records ascending or unordered raw-log records
 * @param {number} turn 1-based ordinal among `turn/start` events, matching the UI
 * @returns {number|undefined} the event seq, or undefined when it is not provable
 */
export function turnUserMessageSeq(records, turn) {
  if (!Array.isArray(records) || !Number.isInteger(turn) || turn < 1) return undefined;
  const events = ordered(records);
  const starts = events.filter((record) => record.type === 'turn/start');
  if (turn > starts.length) return undefined;
  const startSeq = starts[turn - 1].seq;
  const endSeq = turn < starts.length ? starts[turn].seq : Number.POSITIVE_INFINITY;
  const message = events.find((record) => record.type === 'user/message' && record.seq > startSeq && record.seq < endSeq);
  return message === undefined ? undefined : message.seq;
}

/** Build the ledger source ref for a turn, or undefined when it cannot be proved. */
export function buildSourceRef(records, { sessionId, turn }) {
  const seq = turnUserMessageSeq(records, turn);
  if (seq === undefined) return undefined;
  return { session_id: String(sessionId), event_seq: seq, event_type: 'user/message' };
}

/**
 * Bind this module to a live `ctx.sessionQuery`. The returned resolver reads
 * the log through the documented service; it never touches session files.
 */
export function createEvidenceResolver({ sessionQuery }) {
  if (!sessionQuery || typeof sessionQuery.listEvents !== 'function') {
    throw new Error('sessionQuery with listEvents is required');
  }
  const canReadEvents = typeof sessionQuery.readEvent === 'function';

  async function eventData(sessionId, seq) {
    const event = (await sessionQuery.readEvent({ sessionId, seq }))?.target;
    if (!event || (event.seq !== undefined && event.seq !== seq)) throw new Error('session event is unavailable');
    return event.data;
  }

  return {
    /**
     * Resolve one turn to a provable source ref.
     *
     * The ordinal is a guess until the log confirms it: fork, compaction and
     * import can leave `data.turn` non-contiguous. When the service can read
     * an event we confirm the ordinal and, if it is wrong, scan the turn
     * starts for the real one. When nothing confirms, the answer is
     * `undefined` — the caller must not write a memory.
     */
    async resolve({ sessionId, turn }) {
      if (!Number.isInteger(turn) || turn < 1) return undefined;
      const records = await sessionQuery.listEvents(sessionId);
      if (!Array.isArray(records)) return undefined;
      const events = ordered(records);
      const starts = events.filter(record => record.type === 'turn/start');
      if (starts.length === 0) return undefined;
      if (!canReadEvents) {
        return buildSourceRef(events.filter(record => record.type !== 'user/message' || !syntheticEvent(record.data)), { sessionId, turn });
      }
      const ordinal = starts[turn - 1];
      let start = ordinal && (await eventData(sessionId, ordinal.seq))?.turn === turn ? ordinal : undefined;
      if (!start) {
        for (const candidate of starts.slice(0, 500)) {
          if (candidate !== ordinal && (await eventData(sessionId, candidate.seq))?.turn === turn) {
            start = candidate;
            break;
          }
        }
      }
      if (!start) return undefined;
      const end = starts[starts.indexOf(start) + 1]?.seq ?? Infinity;
      for (const message of events) {
        if (message.type !== 'user/message' || message.seq <= start.seq || message.seq >= end) continue;
        const data = await eventData(sessionId, message.seq);
        if (syntheticEvent(data) || syntheticEvent(message.data)) continue;
        const ref = { session_id: sessionId, event_seq: message.seq, event_type: 'user/message' };
        const text = eventText(data);
        return text ? { ...ref, quote_sha256: quoteDigest(text) } : ref;
      }
      return undefined;
    },
    /** Check that every ref still points at a real event of the right type. */
    async verify(refs) {
      const missing = [];
      const seen = new Map();
      for (const ref of refs) {
        let records = seen.get(ref.session_id);
        if (records === undefined) {
          try {
            records = await sessionQuery.listEvents(ref.session_id);
          } catch {
            records = null;
          }
          seen.set(ref.session_id, records);
        }
        if (!Array.isArray(records)) {
          missing.push({ ...ref, reason: 'session-unreadable' });
          continue;
        }
        const target = records.find((record) => record.seq === ref.event_seq);
        if (target === undefined) missing.push({ ...ref, reason: 'event-missing' });
        else if (ref.event_type !== undefined && target.type !== ref.event_type) {
          missing.push({ ...ref, reason: 'event-type-mismatch', actual: target.type });
        } else if (target.type === 'user/message' || typeof ref.quote_sha256 === 'string') {
          let data = target.data;
          if (canReadEvents) {
            try {
              data = await eventData(ref.session_id, ref.event_seq);
            } catch {
              missing.push({ ...ref, reason: 'event-unreadable' });
              continue;
            }
          }
          if (target.type === 'user/message' && (syntheticEvent(data) || syntheticEvent(target.data))) {
            missing.push({ ...ref, reason: 'synthetic-message' });
          } else if (typeof ref.quote_sha256 === 'string' && (canReadEvents || data !== undefined)) {
            const text = eventText(data);
            if (text === '') missing.push({ ...ref, reason: 'quote-unreadable' });
            else if (quoteDigest(text) !== ref.quote_sha256) missing.push({ ...ref, reason: 'quote-mismatch' });
          }
        }
      }
      return missing.length === 0
        ? { verified: true }
        : { verified: false, reason: 'evidence-not-found', missing };
    },
  };
}
