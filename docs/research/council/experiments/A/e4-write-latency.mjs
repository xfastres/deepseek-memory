// E4: what does one Git-ledger write cost, and how does the in-memory search scale?
// Synthetic content in a temp directory; production ledger and engine search imported read-only.
//
// Run: node --no-warnings docs/research/council/experiments/A/e4-write-latency.mjs

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryLedger } from '../../../../../packages/provider-git-ledger/src/ledger.js';
import { searchMemories } from '../../../../../packages/memory-engine/src/queries.js';
import { filler } from './e3-recall.mjs';

const OWNER = 'U-synthetic';
const dir = await mkdtemp(join(tmpdir(), 'e4-ledger-'));
const ledger = await new MemoryLedger({ root: dir, ownerId: OWNER }).open();
const proposal = i => ({
  idempotency_key: `e4-${i}`, change_type: 'ADD', owner_id: OWNER,
  content: `合成偏好第 ${i} 条：用户喜欢在周${'一二三四五六日'[i % 7]}下午散步`, type: 'preference',
  source_kind: 'user-explicit', source_refs: [{ session_id: 'session-synthetic', event_seq: 10 + i, event_type: 'user/message' }],
  reason: 'synthetic benchmark', actor: 'user', user_confirmed: true,
});

const N = 30;
const times = [];
for (let i = 0; i < N; i += 1) {
  const t = performance.now();
  await ledger.apply(proposal(i));
  times.push(performance.now() - t);
}
times.sort((a, b) => a - b);
const pct = p => times[Math.min(times.length - 1, Math.floor(p * times.length))].toFixed(0);
console.log(`ledger ADD x${N}: p50=${pct(0.5)}ms p90=${pct(0.9)}ms max=${times.at(-1).toFixed(0)}ms`);
await rm(dir, { recursive: true, force: true });

const ctx = { ownerId: OWNER, workspaceId: null };
for (const n of [100, 1000, 5000, 20000]) {
  const records = filler(n).map(m => ({ ...m, owner_id: OWNER, valid_from: '2026-01-01T00:00:00.000Z', valid_to: null }));
  const now = Date.parse('2026-12-08T00:00:00.000Z');
  const t = performance.now();
  const runs = 20;
  let hits = 0;
  for (let i = 0; i < runs; i += 1) {
    hits += searchMemories({ query: '周末 公园', scope: 'all', limit: 8 }, ctx, now, records, r => 'M#' + r.memory_id + '~1').results.length;
  }
  console.log(`engine memory_search linear scan n=${n}: ${((performance.now() - t) / runs).toFixed(1)}ms/query (hits ${hits / runs})`);
}
