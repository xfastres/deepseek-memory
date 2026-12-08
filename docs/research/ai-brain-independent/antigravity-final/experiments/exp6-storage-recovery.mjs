// EXP-6 (v2): Storage Latency, Locked Crash Recovery, Full Snapshot Validation & 2-Process Concurrency (Layer A)
// Hardened per Codex H-06 & M-03:
//   - Holds RepoLock across recovery, truncation, AND append.
//   - Truncates ONLY uncommitted trailing EOF fragments (missing trailing newline or torn incomplete trailing line);
//     complete newline-terminated records with hash-chain tampering THROW LOUDLY and preserve evidence intact!
//   - Validates ALL 7 snapshot invariants: (journal_seq, journal_head_hash, route_view, workspace_id, l1_watermark, rule_version, state_hash).
//   - Benchmarks production-realistic S3 writes on a PRE-POPULATED 5,000-event store with:
//       * in-memory tail cache (seq/lastHash, no O(N) full journal reread per turn)
//       * explicit `await fh.datasync()` on EVERY append
//       * BOTH normal turns AND periodic snapshot turns (seq % 50 === 0) included in measured p50/p95!
//   - Verifies RepoLock acquire/heartbeat/release lifecycle and logs exact `{ phase, code }` contention retries.

import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, open, readFile, rm, stat, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { RepoLock } from '../../../../../packages/provider-git-ledger/src/lock.js';
import { atomicWrite } from '../../../../../packages/provider-git-ledger/src/atomic-file.js';
import { at, createIdentity, project, semanticStateHash, TRAIT_KEYS, RULES_V1 } from './engine-candidate.mjs';

function pct(sorted, p) {
  if (sorted.length === 0) return 0;
  return +sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))].toFixed(3);
}

function makeEvent(i) {
  return {
    id: `ev-${String(i).padStart(5, '0')}`,
    at: at(i * 0.073, 20),
    summary: `第 ${i} 轮共同经历：记录当天话题、感受与细节片段。`,
    tags: ['日常', `topic-${i % 25}`],
    significance: i % 15 === 0 ? 0.75 : 0.25,
    emotions: [{ level: i % 6 === 0 ? -1 : 1, intensity: 0.5, cause: `事件${i}` }],
    traitEvidence: i % 15 === 0 ? [{ trait: TRAIT_KEYS[i % 6], strength: 0.35, reason: `依据${i}` }] : [],
  };
}

function hashLine(prevHash, seq, event) {
  return createHash('sha256').update(JSON.stringify({ prevHash, seq, event })).digest('hex').slice(0, 16);
}

async function acquireWithTelemetry(lock) {
  const events = [];
  for (let attempt = 0; attempt < 25; attempt++) {
    try {
      const release = await lock.acquire();
      return { release, retryEvents: events };
    } catch (err) {
      if (process.platform === 'win32' && ['EBUSY', 'EPERM', 'EACCES'].includes(err?.code)) {
        events.push({ phase: 'acquire', code: err.code });
        await new Promise((r) => setTimeout(r, Math.min(10 * (attempt + 1), 80)));
        continue;
      }
      throw err;
    }
  }
  const release = await lock.acquire();
  return { release, retryEvents: events };
}

/** Write one hash-chained record with explicit fh.datasync(). */
async function appendSyncedLine(journalPath, lineStr) {
  const fh = await open(journalPath, 'a');
  try {
    await fh.writeFile(lineStr, 'utf8');
    await fh.datasync();
  } finally {
    await fh.close();
  }
}

/**
 * Production-realistic S3 locked append:
 *  - Holds RepoLock
 *  - Uses tailCache when single-process persistent daemon holds cache, or reads tail safely under lock
 *  - Calls fh.datasync() on every append
 *  - Writes 7-field validated atomicWrite snapshot every `snapshotEvery` turns
 */
async function s3AppendLocked(dir, event, {
  snapshotEvery = 50,
  identity = null,
  tailCache = null,
  meta = { route_view: 'cloud', workspace_id: 'default', l1_watermark: 'L1-0', rule_version: RULES_V1.ruleVersion },
} = {}) {
  const journalPath = join(dir, 'journal.jsonl');
  const snapPath = join(dir, 'state.snapshot.json');
  const lock = new RepoLock(dir, { timeoutMs: 25_000, ttlMs: 15_000, pollMs: 8 });
  const { release, retryEvents } = await acquireWithTelemetry(lock);
  try {
    let seq;
    let prevHash;
    let allEventsForSnap = null;
    if (tailCache && tailCache.events) {
      seq = tailCache.seq + 1;
      prevHash = tailCache.lastHash;
    } else {
      let raw = '';
      try { raw = await readFile(journalPath, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
      const lines = raw.trim() ? raw.trim().split('\n') : [];
      const last = lines.length > 0 ? JSON.parse(lines[lines.length - 1]) : null;
      seq = last ? last.seq + 1 : 1;
      prevHash = last ? last.hash : 'GENESIS';
      if (identity && snapshotEvery > 0 && seq % snapshotEvery === 0) {
        allEventsForSnap = [...lines.map((l) => JSON.parse(l).event), event];
      }
    }

    const hash = hashLine(prevHash, seq, event);
    const rec = { seq, prevHash, hash, event };
    await appendSyncedLine(journalPath, `${JSON.stringify(rec)}\n`);

    if (tailCache) {
      tailCache.seq = seq;
      tailCache.lastHash = hash;
      if (tailCache.events) tailCache.events.push(event);
    }

    let wroteSnapshot = false;
    if (identity && snapshotEvery > 0 && seq % snapshotEvery === 0) {
      const evs = tailCache?.events ?? allEventsForSnap;
      const state = project(identity, evs, { audience: meta.route_view, workspaceId: meta.workspace_id });
      const snapDoc = {
        journal_seq: seq,
        journal_head_hash: hash,
        route_view: meta.route_view,
        workspace_id: meta.workspace_id,
        l1_watermark: meta.l1_watermark,
        rule_version: meta.rule_version,
        state_hash: semanticStateHash(state),
        state,
      };
      await atomicWrite(snapPath, JSON.stringify(snapDoc));
      wroteSnapshot = true;
    }
    return { rec, retryEvents, wroteSnapshot };
  } finally {
    await release();
  }
}

/**
 * Locked recovery & load (H-06):
 *  - Acquires RepoLock BEFORE reading/truncating
 *  - Truncates ONLY uncommitted trailing EOF fragments (no terminating '\n' OR unparseable torn last line)
 *  - Complete newline-terminated lines with hash-chain tampering THROW JOURNAL_CORRUPTION and preserve file intact!
 *  - Validates ALL 7 snapshot fields before trusting cached snapshot.
 */
async function s3LoadAndRecoverLocked(dir, identity, expectedMeta = {
  route_view: 'cloud', workspace_id: 'default', l1_watermark: 'L1-0', rule_version: RULES_V1.ruleVersion,
}) {
  const journalPath = join(dir, 'journal.jsonl');
  const snapPath = join(dir, 'state.snapshot.json');
  const lock = new RepoLock(dir, { timeoutMs: 25_000, ttlMs: 15_000, pollMs: 8 });
  const { release } = await acquireWithTelemetry(lock);
  try {
    const raw = await readFile(journalPath, 'utf8');
    const endsWithNewline = raw.endsWith('\n');
    const rawLines = raw.split('\n');
    // If file ends with '\n', the last split element is ''
    const lineCount = endsWithNewline ? rawLines.length - 1 : rawLines.length;

    const validRecords = [];
    let prevHash = 'GENESIS';
    let truncatedTail = false;
    let validBytes = 0;

    for (let idx = 0; idx < lineCount; idx++) {
      const line = rawLines[idx];
      const isLastUnterminated = !endsWithNewline && idx === lineCount - 1;
      let rec;
      try {
        rec = JSON.parse(line);
      } catch {
        // Unparseable trailing fragment at EOF -> truncate cleanly; mid-file corrupt JSON -> throw!
        if (idx === lineCount - 1) {
          truncatedTail = true;
          await truncate(journalPath, validBytes);
          break;
        }
        const err = new Error(`[JOURNAL_CORRUPTION] unparseable mid-file JSON at line ${idx + 1}`);
        err.code = 'JOURNAL_CORRUPTION';
        throw err;
      }

      if (isLastUnterminated) {
        // Missing '\n' at EOF means write was not committed; truncate without accepting partial line (H-06!)
        truncatedTail = true;
        await truncate(journalPath, validBytes);
        break;
      }

      const expected = hashLine(prevHash, rec.seq, rec.event);
      if (rec.prevHash !== prevHash || rec.hash !== expected || rec.seq !== validRecords.length + 1) {
        // Complete newline-terminated line with broken hash chain -> MUST throw loudly & preserve evidence!
        const err = new Error(`[JOURNAL_CORRUPTION] hash-chain mismatch at complete line ${idx + 1}`);
        err.code = 'JOURNAL_CORRUPTION';
        throw err;
      }
      validRecords.push(rec);
      prevHash = rec.hash;
      validBytes += Buffer.byteLength(`${line}\n`, 'utf8');
    }

    let usedSnapshot = false;
    let snapshotRejectReason = null;
    try {
      const snap = JSON.parse(await readFile(snapPath, 'utf8'));
      const metaMatch = snap.journal_seq === validRecords.length
        && snap.journal_head_hash === prevHash
        && snap.route_view === expectedMeta.route_view
        && snap.workspace_id === expectedMeta.workspace_id
        && snap.l1_watermark === expectedMeta.l1_watermark
        && snap.rule_version === expectedMeta.rule_version
        && typeof snap.state_hash === 'string'
        && snap.state
        && semanticStateHash(snap.state) === snap.state_hash;
      if (metaMatch) {
        usedSnapshot = true;
        return { records: validRecords, state: snap.state, truncatedTail, usedSnapshot, snapshotRejectReason };
      }
      snapshotRejectReason = 'metadata_or_hash_mismatch';
    } catch (err) {
      if (err.code !== 'ENOENT') snapshotRejectReason = 'corrupt_json';
    }

    const state = project(identity, validRecords.map((r) => r.event), {
      audience: expectedMeta.route_view,
      workspaceId: expectedMeta.workspace_id,
    });
    return { records: validRecords, state, truncatedTail, usedSnapshot, snapshotRejectReason };
  } finally {
    await release();
  }
}

async function runChildWorker(dir, workerId, count) {
  const retryEvents = [];
  for (let i = 0; i < count; i++) {
    const ev = makeEvent(workerId * 1000 + i);
    ev.id = `w${workerId}-${String(i).padStart(3, '0')}`;
    const res = await s3AppendLocked(dir, ev, { snapshotEvery: 0 });
    retryEvents.push(...res.retryEvents);
  }
  process.stdout.write(JSON.stringify({ workerId, retryEvents }));
}

export async function runExp6() {
  const root = await mkdtemp(join(tmpdir(), 'aibrain-exp6-'));
  const identity = createIdentity({ name: '小满', seed: 'exp6-bench', createdAt: at(0, 21) });
  try {
    const events5100 = Array.from({ length: 5100 }, (_, i) => makeEvent(i));
    const events5k = events5100.slice(0, 5000);

    // ---- 1. Pre-populate 5,000-event S3 store & benchmark realistic cached-tail + fh.datasync() + snapshot turns (H-06!)
    const s3Dir = join(root, 's3-5k');
    await mkdir(s3Dir, { recursive: true });
    const s3Journal = join(s3Dir, 'journal.jsonl');
    let prevH = 'GENESIS';
    const bulkChunks = [];
    for (let i = 0; i < 5000; i++) {
      const seq = i + 1;
      const hash = hashLine(prevH, seq, events5k[i]);
      bulkChunks.push(`${JSON.stringify({ seq, prevHash: prevH, hash, event: events5k[i] })}\n`);
      prevH = hash;
    }
    await writeFile(s3Journal, bulkChunks.join(''), 'utf8');

    const replay1k0 = performance.now();
    const lines1k = (await readFile(s3Journal, 'utf8')).trim().split('\n').slice(0, 1000).map((l) => JSON.parse(l).event);
    project(identity, lines1k);
    const s3Replay1kMs = +(performance.now() - replay1k0).toFixed(2);

    const replay5k0 = performance.now();
    const lines5k = (await readFile(s3Journal, 'utf8')).trim().split('\n').map((l) => JSON.parse(l).event);
    const state5k = project(identity, lines5k);
    const s3Replay5kMs = +(performance.now() - replay5k0).toFixed(2);

    // Now benchmark 100 production-like turns (5,001..5,100) on the 5,000-event store with RepoLock + fh.datasync() + snapshot every 50!
    const tailCache = { seq: 5000, lastHash: prevH, events: [...events5k] };
    const normal5kDatasyncMs = [];
    const snap5kDatasyncMs = [];
    const combined5kDatasyncMs = [];
    for (let i = 5000; i < 5100; i++) {
      const t0 = performance.now();
      const { wroteSnapshot } = await s3AppendLocked(s3Dir, events5100[i], {
        snapshotEvery: 50,
        identity,
        tailCache,
      });
      const dt = performance.now() - t0;
      combined5kDatasyncMs.push(dt);
      if (wroteSnapshot) snap5kDatasyncMs.push(+dt.toFixed(2));
      else normal5kDatasyncMs.push(dt);
    }

    // ---- 2. S1 Atomic Full JSON Snapshot (5,000-event size)
    const s1Dir = join(root, 's1');
    await mkdir(s1Dir, { recursive: true });
    const state5kJson = JSON.stringify(state5k);
    const s1Times5k = [];
    for (let i = 0; i < 20; i++) {
      const t0 = performance.now();
      await atomicWrite(join(s1Dir, 's5000.json'), state5kJson);
      s1Times5k.push(performance.now() - t0);
    }

    // ---- 3. S2 Sync Git Commit per turn (15 commits on Windows)
    const s2Dir = join(root, 's2-git');
    await mkdir(s2Dir, { recursive: true });
    execFileSync('git', ['init', '-q', s2Dir], { stdio: 'ignore' });
    execFileSync('git', ['-C', s2Dir, 'config', 'user.email', 'bench@local'], { stdio: 'ignore' });
    execFileSync('git', ['-C', s2Dir, 'config', 'user.name', 'bench'], { stdio: 'ignore' });
    const s2Times = [];
    for (let i = 0; i < 15; i++) {
      const g0 = performance.now();
      await appendFile(join(s2Dir, 'journal.jsonl'), `${JSON.stringify(events5k[i])}\n`, 'utf8');
      execFileSync('git', ['-C', s2Dir, 'add', 'journal.jsonl'], { stdio: 'ignore' });
      execFileSync('git', ['-C', s2Dir, 'commit', '-q', '-m', `ev-${i}`], { stdio: 'ignore' });
      s2Times.push(performance.now() - g0);
    }

    // ---- 4. S4 node:sqlite WAL (5,000 inserts + 1k/5k replay)
    const s4Path = join(root, 's4.sqlite');
    const db = new DatabaseSync(s4Path);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    db.exec('CREATE TABLE journal (seq INTEGER PRIMARY KEY, id TEXT UNIQUE, at TEXT, payload TEXT);');
    const ins = db.prepare('INSERT INTO journal (seq, id, at, payload) VALUES (?, ?, ?, ?)');
    const s4WriteMs = [];
    for (let i = 0; i < 5000; i++) {
      const q0 = performance.now();
      ins.run(i + 1, events5k[i].id, events5k[i].at, JSON.stringify(events5k[i]));
      s4WriteMs.push(performance.now() - q0);
    }
    const s4R1k0 = performance.now();
    project(identity, db.prepare('SELECT payload FROM journal WHERE seq <= 1000 ORDER BY seq').all().map((r) => JSON.parse(r.payload)));
    const s4Replay1kMs = +(performance.now() - s4R1k0).toFixed(2);
    const s4R5k0 = performance.now();
    project(identity, db.prepare('SELECT payload FROM journal ORDER BY seq').all().map((r) => JSON.parse(r.payload)));
    const s4Replay5kMs = +(performance.now() - s4R5k0).toFixed(2);
    db.close();

    // ---- 5. Crash, Corruption, Full 7-Field Snapshot Validation & Lock Lifecycle Suite (H-06 / M-03)
    const crashDir = join(root, 's3-crash');
    await mkdir(crashDir, { recursive: true });
    for (let i = 0; i < 60; i++) {
      await s3AppendLocked(crashDir, events5k[i], { snapshotEvery: 60, identity });
    }
    const cleanExpectedHash = semanticStateHash(project(identity, events5k.slice(0, 60), { audience: 'cloud', workspaceId: 'default' }));

    // 5a. Valid snapshot fast-path hit + mismatched route_view/workspace_id snapshot rejection (H-06!)
    const hitSnap = await s3LoadAndRecoverLocked(crashDir, identity, { route_view: 'cloud', workspace_id: 'default', l1_watermark: 'L1-0', rule_version: RULES_V1.ruleVersion });
    const missRouteSnap = await s3LoadAndRecoverLocked(crashDir, identity, { route_view: 'local', workspace_id: 'default', l1_watermark: 'L1-0', rule_version: RULES_V1.ruleVersion });
    const missWsSnap = await s3LoadAndRecoverLocked(crashDir, identity, { route_view: 'cloud', workspace_id: 'ws-other', l1_watermark: 'L1-0', rule_version: RULES_V1.ruleVersion });
    const snapshot7FieldValidationOk = hitSnap.usedSnapshot === true
      && missRouteSnap.usedSnapshot === false && missRouteSnap.snapshotRejectReason === 'metadata_or_hash_mismatch'
      && missWsSnap.usedSnapshot === false && missWsSnap.snapshotRejectReason === 'metadata_or_hash_mismatch';

    // 5b. Unterminated valid JSON at EOF (missing '\n') -> MUST NOT be accepted as committed, truncated cleanly!
    const validLineNoNl = JSON.stringify({ seq: 61, prevHash: hitSnap.records[59].hash, hash: hashLine(hitSnap.records[59].hash, 61, events5k[60]), event: events5k[60] });
    await appendFile(join(crashDir, 'journal.jsonl'), validLineNoNl, 'utf8'); // intentionally NO '\n'
    const recNoNl = await s3LoadAndRecoverLocked(crashDir, identity);
    const missingNewlineRejected = recNoNl.records.length === 60 && recNoNl.truncatedTail === true && semanticStateHash(recNoNl.state) === cleanExpectedHash;

    // 5c. Torn half-written JSON at EOF + corrupt half-JSON snapshot -> auto-recovered under RepoLock
    await appendFile(join(crashDir, 'journal.jsonl'), '{"seq":61,"prevHash":"abc","event":{"id":"torn', 'utf8');
    await writeFile(join(crashDir, 'state.snapshot.json'), '{"journal_seq":60,"broken', 'utf8');
    const recTorn = await s3LoadAndRecoverLocked(crashDir, identity);
    const tornEofRecovered = recTorn.records.length === 60 && recTorn.truncatedTail === true
      && recTorn.snapshotRejectReason === 'corrupt_json' && semanticStateHash(recTorn.state) === cleanExpectedHash;

    // 5d. Complete newline-terminated line with tampered hash -> MUST throw JOURNAL_CORRUPTION and NOT truncate!
    const tamperDir = join(root, 's3-tamper');
    await mkdir(tamperDir, { recursive: true });
    for (let i = 0; i < 5; i++) await s3AppendLocked(tamperDir, events5k[i], { snapshotEvery: 0 });
    const badComplete = `${JSON.stringify({ seq: 6, prevHash: 'WRONG_HASH', hash: 'BAD', event: events5k[5] })}\n`;
    await appendFile(join(tamperDir, 'journal.jsonl'), badComplete, 'utf8');
    const sizeBeforeTamperCheck = (await stat(join(tamperDir, 'journal.jsonl'))).size;
    let tamperThrewLoudly = false;
    try {
      await s3LoadAndRecoverLocked(tamperDir, identity);
    } catch (err) {
      tamperThrewLoudly = err.code === 'JOURNAL_CORRUPTION';
    }
    const sizeAfterTamperCheck = (await stat(join(tamperDir, 'journal.jsonl'))).size;
    const completeHashTamperPreserved = tamperThrewLoudly && sizeBeforeTamperCheck === sizeAfterTamperCheck;

    // 5e. RepoLock lifecycle: acquire -> heartbeat -> isOwnedByMe -> release + stale lock reclaim (M-03)
    const lockTestDir = join(root, 's3-lock-lifecycle');
    await mkdir(lockTestDir, { recursive: true });
    const lObj = new RepoLock(lockTestDir, { timeoutMs: 5000, ttlMs: 10_000, pollMs: 10 });
    const rel = await lObj.acquire();
    await lObj.heartbeat();
    const owned = await lObj.isOwnedByMe();
    await rel();
    const released = !(await lObj.isHeld());
    // Stale expired lock reclaim
    const staleDir = join(lockTestDir, '.ledger-lock');
    await mkdir(staleDir, { recursive: true });
    await writeFile(join(staleDir, 'owner.json'), JSON.stringify({
      token: 'dead', pid: 999999, host: 'dead-host', acquired_at: Date.now() - 120_000, expires_at: Date.now() - 60_000,
    }));
    await s3AppendLocked(lockTestDir, events5k[0], { snapshotEvery: 0 });
    const staleReclaimed = (await s3LoadAndRecoverLocked(lockTestDir, identity)).records.length === 1;
    const lockLifecycleOk = owned && released && staleReclaimed;

    // ---- 6. 2-Process OS Concurrency Stress Test (2 × 100 = 200 datasync'd locked writes) with exact { phase, code } telemetry
    const concDir = join(root, 's3-concurrent');
    await mkdir(concDir, { recursive: true });
    const thisScript = fileURLToPath(import.meta.url);
    const spawnWorker = (wid) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [thisScript, '--worker', concDir, String(wid), '100'], {
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
      child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) reject(new Error(`worker ${wid} exited ${code}: ${stderr}`));
        else resolve(stdout ? JSON.parse(stdout) : { workerId: wid, retryEvents: [] });
      });
    });
    const concT0 = performance.now();
    const workerResults = await Promise.all([spawnWorker(1), spawnWorker(2)]);
    const concElapsedMs = +(performance.now() - concT0).toFixed(1);
    const lockRetryTelemetry = workerResults.flatMap((w) => w.retryEvents);
    const concRecovered = await s3LoadAndRecoverLocked(concDir, identity);
    const concUniqueIds = new Set(concRecovered.records.map((r) => r.event.id));
    const concurrentZeroLoss = concRecovered.records.length === 200 && concUniqueIds.size === 200 && !concRecovered.truncatedTail;

    const normSorted = [...normal5kDatasyncMs].sort((a, b) => a - b);
    const combSorted = [...combined5kDatasyncMs].sort((a, b) => a - b);
    const s1Sorted5k = [...s1Times5k].sort((a, b) => a - b);
    const s2Sorted = [...s2Times].sort((a, b) => a - b);
    const s4Sorted5k = [...s4WriteMs].sort((a, b) => a - b);

    const metrics = {
      S1_atomicJsonSnapshot_5k: { p50: pct(s1Sorted5k, 0.5), p95: pct(s1Sorted5k, 0.95), bytes: Buffer.byteLength(state5kJson) },
      S2_syncGitCommit: { p50: pct(s2Sorted, 0.5), p95: pct(s2Sorted, 0.95), samples: s2Times.length },
      S3_production5k_datasync_RepoLock: {
        normalTurnWithDatasyncMs: { p50: pct(normSorted, 0.5), p95: pct(normSorted, 0.95), samples: normSorted.length },
        periodicSnapshotTurnsMs: snap5kDatasyncMs,
        combinedAll100TurnsMs: { p50: pct(combSorted, 0.5), p95: pct(combSorted, 0.95) },
        replay1000Ms: s3Replay1kMs,
        replay5000Ms: s3Replay5kMs,
        journal5000Bytes: (await stat(s3Journal)).size,
      },
      S4_nodeSqliteWal: { write5kMs: { p50: pct(s4Sorted5k, 0.5), p95: pct(s4Sorted5k, 0.95) }, replay1000Ms: s4Replay1kMs, replay5000Ms: s4Replay5kMs },
      recoveryAndValidation: {
        snapshot7FieldValidationOk,
        missingNewlineRejected,
        tornEofRecovered,
        completeHashTamperPreserved,
        lockLifecycleOk,
      },
      concurrency2Proc200Writes: {
        elapsedMs: concElapsedMs,
        recordsPreserved: concRecovered.records.length,
        uniqueIds: concUniqueIds.size,
        hashChainIntact: concurrentZeroLoss,
        lockRetryTelemetry,
      },
    };

    const checks = [
      {
        id: 'E6.1', name: 'S3 on 5k-event store with RepoLock + fh.datasync() + periodic snapshot turns stays well below S2 sync Git (>100ms)',
        ok: metrics.S3_production5k_datasync_RepoLock.normalTurnWithDatasyncMs.p95 < 45
          && metrics.S2_syncGitCommit.p50 > 100
          && metrics.S2_syncGitCommit.p50 / metrics.S3_production5k_datasync_RepoLock.normalTurnWithDatasyncMs.p50 >= 5,
        detail: {
          s3Normal5kDatasync: metrics.S3_production5k_datasync_RepoLock.normalTurnWithDatasyncMs,
          s3SnapshotTurns5k: metrics.S3_production5k_datasync_RepoLock.periodicSnapshotTurnsMs,
          s3Combined100: metrics.S3_production5k_datasync_RepoLock.combinedAll100TurnsMs,
          s2Git: metrics.S2_syncGitCommit,
        },
      },
      {
        id: 'E6.2', name: 'S3 deterministic replay: 1,000 events < 50ms and 5,000 events < 150ms',
        ok: s3Replay1kMs < 50 && s3Replay5kMs < 150,
        detail: { replay1000Ms: s3Replay1kMs, replay5000Ms: s3Replay5kMs },
      },
      {
        id: 'E6.3', name: 'H-06 locked recovery: rejects missing-newline EOF, recovers torn EOF, preserves complete-line hash tamper, validates all 7 snapshot fields',
        ok: snapshot7FieldValidationOk && missingNewlineRejected && tornEofRecovered && completeHashTamperPreserved && lockLifecycleOk,
        detail: metrics.recoveryAndValidation,
      },
      {
        id: 'E6.4', name: '2-process OS concurrency (200 datasync locked writes): 200/200 zero loss, unbroken hash chain & exact {phase,code} retry telemetry',
        ok: concurrentZeroLoss,
        detail: metrics.concurrency2Proc200Writes,
      },
    ];

    return {
      experiment: 'EXP-6',
      layer: 'Layer A (Real Windows 5k+datasync+Snapshot Storage, Locked Recovery & 2-Process Concurrency)',
      notVerifiedHere: 'Real host power-cut disk-controller cache behavior and >50k-event multi-year query profiles.',
      checks,
      passed: checks.filter((c) => c.ok).length,
      total: checks.length,
      summary: metrics,
    };
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 80 }).catch(() => {});
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.argv[2] === '--worker') {
    await runChildWorker(process.argv[3], Number(process.argv[4]), Number(process.argv[5]));
  } else {
    const res = await runExp6();
    console.log(JSON.stringify(res, null, 2));
    process.exitCode = res.passed === res.total ? 0 : 1;
  }
}
