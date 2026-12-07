import { DatabaseSync } from 'node:sqlite';
import { stat, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { CharacterCore, project, semanticStateHash } from '../src/index.js';
import { makeDraft } from '../src/extractor-validator.js';
import { canonical } from '../src/rules.js';
import { encodeJournalRow, journalRow } from '../src/store.js';
import { emptyL1 } from '../src/l1-sync.js';
import { add, episode, fixed, turn, view } from '../fixtures/synthetic.js';

const percentiles = samples => {
  const sorted = [...samples].sort((a, b) => a - b);
  return { n: samples.length, p50: sorted[Math.ceil(samples.length * 0.5) - 1],
    p95: sorted[Math.ceil(samples.length * 0.95) - 1], max: sorted.at(-1) };
};
const base = await mkdtemp(join(tmpdir(), 'ai-brain-storage-'));
const directory = join(base, 's3');
const dbPath = join(base, 'sqlite.db');
const telemetry = [];
const startRows = 5000, samples = 100;
let db, store;
try {
  store = await CharacterCore.open(directory, { bornAt: fixed, lock: { onRetry: event => telemetry.push(event) } });
  const identity = await store.identity(), journal = join(directory, 'journal.jsonl');
  db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE event (seq INTEGER PRIMARY KEY, body TEXT NOT NULL)');
  const insert = db.prepare('INSERT INTO event VALUES (?, ?)');
  const load = () => db.prepare('SELECT body FROM event ORDER BY seq').all().map(row => JSON.parse(row.body));
  const drafts = Array.from({ length: startRows + samples }, (_, index) => {
    const summary = 'Synthetic storage evidence sample ' + index;
    const input = turn(summary);
    const item = episode(input, summary);
    return makeDraft(item, input, 'owner:seed-' + index, fixed, {
      provider: 'trusted-host', model: 'deterministic-host', prompt_version: 'owner-events@1', calibration_version: null,
    });
  });
  let previous = identity.birth_hash;
  const rows = drafts.map((draft, index) => {
    const row = journalRow(draft, index + 1, previous, identity.birth_hash);
    previous = row.hash;
    return row;
  });
  const seed = rows.slice(0, startRows);
  await writeFile(journal, seed.map(row => encodeJournalRow(row) + '\n').join(''), { flush: true });
  db.exec('BEGIN IMMEDIATE');
  for (const row of seed) insert.run(row.seq, canonical(row));
  db.exec('COMMIT');

  const cold = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    const core = await CharacterCore.open(directory);
    const reopened = performance.now();
    const state = await core.state(view);
    const finished = performance.now();
    const baseline = performance.now();
    const sqliteState = project(identity, load(), emptyL1(), view).state;
    const sqliteMs = performance.now() - baseline;
    if (state.semantic_state_hash !== semanticStateHash(sqliteState)) throw new Error('unequal replay state');
    cold.push({ s3ValidateMs: reopened - start, s3ProjectMs: finished - reopened, s3TotalMs: finished - start, sqliteSelectAndProjectMs: sqliteMs });
  }
  await store.state(view);
  const s3 = [], sqlite = [];
  for (let i = 0; i < samples; i++) {
    let time = performance.now();
    const index = i + startRows;
    await add(store, drafts[index].payload.summary, { text: drafts[index].payload.summary, key: 'seed-' + index });
    s3.push(performance.now() - time);
    time = performance.now();
    db.exec('BEGIN IMMEDIATE');
    insert.run(rows[index].seq, canonical(rows[index]));
    db.exec('COMMIT');
    sqlite.push(performance.now() - time);
  }
  const fileSize = async file => stat(file).then(info => info.size, () => 0);
  console.log(JSON.stringify({ os: process.platform, node: process.version, seedRows: startRows, sampleRows: samples,
    s3Bytes: await fileSize(journal), sqliteBytes: await fileSize(dbPath), sqliteWalBytes: await fileSize(dbPath + '-wal'),
    cold, s3AllMs: percentiles(s3), s3OrdinaryMs: percentiles(s3.filter((_, i) => (i + 1) % 50 !== 0)),
    s3CheckpointMs: s3.filter((_, i) => (i + 1) % 50 === 0), sqliteWalFullMs: percentiles(sqlite), telemetry }, null, 2));
} finally {
  db?.close();
  await store?.close();
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
}

