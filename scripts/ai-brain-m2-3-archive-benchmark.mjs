// Synthetic warm S3 archive benchmark; no DSH host, external service or model.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CharacterCore } from '../packages/character-core/src/index.js';
import { add } from '../packages/character-core/fixtures/synthetic.js';

const path = await mkdtemp(join(tmpdir(), 'm23-diary-bench-'));
let core;
try {
  core = await CharacterCore.open(path, { bornAt: '2025-01-01T00:00:00.000Z' });
  const view = {
    workspaceId: 'A', routeView: 'local', timeZone: 'Asia/Shanghai',
    now: '2026-02-05T00:00:00.000Z', limit: 14,
  };
  const { timeZone, now } = view;
  await core.reconcileDailyDiary('A', { timeZone, now: '2025-01-01T12:00:00.000Z', maxDays: 1 });
  for (let i = 0; i < 100; i++) {
    await add(core, 'Synthetic date record ' + i, {
      time: new Date(Date.UTC(2025, 0, 1 + i, 12)).toISOString(),
    }, {}, { source_kind: 'user_stated' });
  }
  let dates = 0;
  for (let i = 0; i < 15; i++) {
    const result = await core.reconcileDailyDiary('A', { timeZone, now, maxDays: 32 });
    dates += result.created;
    if (!result.pending) break;
  }
  const page = await core.readDiaryWorkbench(view);
  const old = { ...view, day: '2025-01-10', before: page.archive.nextBefore };
  if (dates !== 400 || !page.archive.nextBefore || !(await core.readDiaryWorkbench(old)).diary) {
    throw new Error('Benchmark fixture did not create the expected archive');
  }
  const durations = [];
  for (let i = 0; i < 50; i++) {
    const start = performance.now();
    await core.readDiaryWorkbench(i % 2 ? view : old);
    durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  console.log(JSON.stringify({
    runtime: process.version, platform: process.platform, dates, episodes: 100,
    samples: durations.length, mode: 'warm in-process S3; not DSH UI or HTTP latency',
    p50Ms: durations[24], p95Ms: durations[47],
  }, null, 2));
} finally {
  try { await core?.close(); }
  finally { await rm(path, { recursive: true, force: true }); }
}
