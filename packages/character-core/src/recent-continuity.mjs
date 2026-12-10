// Select only already-visible, recorded experiences for explicit continuity cues.
// Do not treat a candidate as a resolved reference or a current instruction.
const continuation = /^(?:刚才|刚刚|方才|上次|上一(?:次|个会话|轮)|还记得(?:刚才|刚刚|上次|之前)|我回来了|接着刚才|继续刚才|(?:do you )?remember (?:last time|our last conversation)|(?:the|that) (?:plan|proposal) (?:from earlier|we (?:just )?discussed)|i(?:'m| am) back\b)/iu;
const horizon = 48 * 60 * 60 * 1000;

export function recentContinuity(visibleRows, query, now) {
  if (!continuation.test(query.trim())) return [];
  const end = Date.parse(now);
  if (!Number.isFinite(end)) return [];
  return [...visibleRows].filter(row => {
    const time = Date.parse(row.occurred_at);
    return row.source_kind === 'user_stated' && Number.isFinite(time) && time <= end && end - time <= horizon;
  }).sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at) ||
    (a.event_id < b.event_id ? -1 : a.event_id > b.event_id ? 1 : 0)).slice(0, 2);
}
