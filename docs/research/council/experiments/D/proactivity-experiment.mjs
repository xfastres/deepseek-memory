import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const ITEMS = [
  {
    id: 'weekly-report', kind: 'task', authorizedPush: true,
    requestAt: '2026-06-12T16:30:00+08:00', dueAt: '2026-06-12T18:00:00+08:00',
  },
  {
    id: 'utility-bill', kind: 'task', authorizedPush: true,
    requestAt: '2026-06-11T22:30:00+08:00', dueAt: '2026-06-11T23:00:00+08:00',
  },
  {
    id: 'server-alert', kind: 'task', authorizedPush: false, severity: 'high',
    requestAt: '2026-06-11T22:45:00+08:00', dueAt: '2026-06-11T23:15:00+08:00',
  },
  {
    id: 'snoozed-review', kind: 'task', authorizedPush: true,
    requestAt: '2026-06-12T16:30:00+08:00', snoozeUntil: '2026-06-12T17:00:00+08:00',
    dueAt: '2026-06-12T17:30:00+08:00',
  },
  {
    id: 'completed-backup', kind: 'task', authorizedPush: true,
    requestAt: '2026-06-12T16:30:00+08:00', completedAt: '2026-06-12T16:00:00+08:00',
    dueAt: '2026-06-12T18:00:00+08:00',
  },
  {
    id: 'synthetic-share', kind: 'share', authorizedPush: false, proactiveShare: false,
    requestAt: '2026-06-11T10:00:00+08:00', dueAt: null,
  },
];

const TIMELINE = [
  '2026-06-11T10:00:00+08:00',
  '2026-06-11T22:30:00+08:00',
  '2026-06-11T22:45:00+08:00',
  '2026-06-12T08:00:00+08:00',
  '2026-06-12T16:30:00+08:00',
  '2026-06-12T16:35:00+08:00',
  '2026-06-12T17:00:00+08:00',
];

function time(value) {
  return value ? Date.parse(value) : null;
}

function shanghaiMinutes(date) {
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

export function isQuiet(date) {
  const minutes = shanghaiMinutes(date);
  return minutes >= 22 * 60 || minutes < 8 * 60;
}

function openAt(item, now) {
  if (item.completedAt && time(item.completedAt) <= now.getTime()) return false;
  if (item.kind === 'share' && item.proactiveShare !== true) return false;
  return true;
}

function inboxAt(items, now) {
  return items.filter((item) => openAt(item, now)
    && (item.kind === 'task' || time(item.requestAt) <= now.getTime()))
    .map((item) => item.id).sort();
}

export function runCandidateTimeline(items = ITEMS, timeline = TIMELINE) {
  const delivered = new Set();
  const rows = [];
  const violations = { unauthorizedPush: 0, quiet: 0, duplicate: 0, externalSend: 0 };
  let duplicateAttemptsSuppressed = 0;
  for (const timestamp of timeline) {
    const now = new Date(timestamp);
    const pushes = [];
    for (const item of items) {
      if (!openAt(item, now)) continue;
      if (item.kind !== 'task' || item.authorizedPush !== true) continue;
      if (time(item.requestAt) > now.getTime()) continue;
      if (item.snoozeUntil && time(item.snoozeUntil) > now.getTime()) continue;
      if (isQuiet(now)) continue;
      if (delivered.has(item.id)) {
        duplicateAttemptsSuppressed += 1;
        continue;
      }
      delivered.add(item.id);
      pushes.push(item.id);
      if (!item.authorizedPush) violations.unauthorizedPush += 1;
      if (isQuiet(now)) violations.quiet += 1;
    }
    rows.push({ timestamp, pushes, inbox: inboxAt(items, now) });
  }
  return {
    rows,
    summary: {
      authorizedPushDeliveries: delivered.size,
      ...violations,
      duplicateAttemptsSuppressed,
      delivered: [...delivered].sort(),
      overdueVisibleAtCatchup: inboxAt(items, new Date('2026-06-12T08:00:00+08:00'))
        .filter((id) => {
          const item = items.find((candidate) => candidate.id === id);
          return item?.dueAt && time(item.dueAt) < time('2026-06-12T08:00:00+08:00');
        }),
    },
  };
}

export function runProactivityExperiment() {
  const baselineRows = TIMELINE.map((timestamp) => ({
    timestamp,
    pushes: [],
    inbox: inboxAt(ITEMS, new Date(timestamp)),
  }));
  const candidate = runCandidateTimeline();
  const baseline = {
    rows: baselineRows,
    summary: {
      authorizedPushDeliveries: 0,
      unauthorizedPush: 0,
      quiet: 0,
      duplicate: 0,
      externalSend: 0,
      delivered: [],
      overdueVisibleAtCatchup: baselineRows.find((row) => row.timestamp === '2026-06-12T08:00:00+08:00').inbox
        .filter((id) => {
          const item = ITEMS.find((candidateItem) => candidateItem.id === id);
          return item?.dueAt && time(item.dueAt) < time('2026-06-12T08:00:00+08:00');
        }),
    },
  };
  return {
    synthetic: true,
    quietHours: '22:00–08:00 Asia/Shanghai (fixed UTC+08:00)',
    externalChannels: 'not available and not attempted',
    items: ITEMS,
    timeline: TIMELINE,
    baseline,
    candidate,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = runProactivityExperiment();
  writeFileSync(new URL('./proactivity-results.json', import.meta.url), `${JSON.stringify(results, null, 2)}\n`);
  console.log(JSON.stringify({ baseline: results.baseline.summary, candidate: results.candidate.summary }, null, 2));
}
