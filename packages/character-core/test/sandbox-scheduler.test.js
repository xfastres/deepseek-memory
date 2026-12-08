import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CharacterCore } from '../src/index.js';
import { repository, add, at, fixed } from '../fixtures/synthetic.js';

const scheduler = fileURLToPath(new URL('../bin/sandbox-scheduler.mjs', import.meta.url));
const control = fileURLToPath(new URL('../bin/sandbox-activity.mjs', import.meta.url));
const readCrash = fileURLToPath(new URL('../fixtures/sandbox-reader-crash.mjs', import.meta.url));
const child = promisify(execFile);
const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'TMPDIR', 'TMP', 'TEMP']
  .flatMap(key => process.env[key] === undefined ? [] : [[key, process.env[key]]]));
const childOptions = { env, windowsHide: true, timeout: 12_000 };
const args = (directory, count) => [scheduler, '--synthetic', directory, 'A', '--ticks=' + count, '--interval-ms=100'];

async function seed(t) {
  const path = await mkdtemp(join(tmpdir(), 's3-scheduler-'));
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const core = await CharacterCore.open(path, { bornAt: fixed, enableSandboxActivities: true });
  try {
    await add(core, 'Synthetic sky notes', { time: at(1) }, { tags: ['astronomy'] });
    return { path, identity: await core.identity() };
  } finally {
    await core.close(); // The scheduler will have no chat process to rely on.
  }
}
async function runTicks(path, count = 1, prefix = []) {
  const { stdout } = await child(process.execPath, [...prefix, ...args(path, count)], childOptions);
  return stdout.trim().split('\n').map(JSON.parse);
}
async function owner(path, op, id) {
  const { stdout } = await child(process.execPath, [control, path, 'A', op, ...(id ? [id] : [])], childOptions);
  return JSON.parse(stdout);
}
async function rows(path) {
  return (await readFile(join(path, 'journal.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
}
const operation = (records, op) => records.filter(row => row.type === 'sandbox_activity' && row.payload.op === op);

test('a journal tick plans a supported task without inventing authority', async t => {
  const { core } = await repository(t, { enableSandboxActivities: true });
  const tasks = core.sandboxActivities('A');
  const source = await add(core, 'Sky notes', { time: at(1) }, { tags: ['astronomy'] });
  const tick = await tasks.tick();
  assert.equal(tick.state, 'waiting-authorization');
  assert.equal((await tasks.list())[0].source, source);
  assert.equal((await tasks.list())[0].authorized, false);
  assert.equal((await tasks.tick()).task_id, tick.task_id);
});

test('independent timer works with no chat, honors pause/resume, then reads only after explicit grant', { timeout: 20_000 }, async t => {
  const { path, identity } = await seed(t);
  const [planned] = await runTicks(path);
  assert.equal(planned.state, 'waiting-authorization');
  assert.equal(operation(await rows(path), 'grant').length, 0);
  await owner(path, 'grant', planned.task_id);
  await owner(path, 'pause', planned.task_id);
  assert.deepEqual((await runTicks(path, 2)).map(row => row.state), ['paused', 'paused']);
  assert.equal(operation(await rows(path), 'start').length, 0);
  await owner(path, 'resume', planned.task_id);
  assert.equal((await runTicks(path))[0].state, 'waiting-authorization');

  const worker = spawn(process.execPath, args(path, 40), { ...childOptions, stdio: ['ignore', 'pipe', 'pipe'] });
  const exit = once(worker, 'exit');
  let errors = '';
  worker.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  let granted = false;
  let actual;
  try {
    for await (const line of createInterface({ input: worker.stdout })) {
      const tick = JSON.parse(line);
      if (tick.state === 'waiting-authorization' && !granted) {
        await owner(path, 'grant', planned.task_id); // a second OS process changes the persisted grant
        granted = true;
      }
      if (tick.state === 'executed') {
        assert.equal(actual, undefined);
        actual = tick;
        if (process.platform !== 'win32') {
          worker.kill('SIGTERM');
          break;
        }
        // Windows cannot emulate a graceful POSIX signal; let its bounded loop finish.
      }
    }
    assert.deepEqual(await exit, [0, null], errors);
    assert.ok(granted && actual);
  } finally {
    if (worker.exitCode === null && worker.signalCode === null) {
      worker.kill();
      await exit.catch(() => {});
    }
  }
  const expected = await readFile(new URL('../reading/astronomy.txt', import.meta.url));
  assert.equal(actual.receipt.bytes, expected.length);
  assert.equal(actual.receipt.sha256, createHash('sha256').update(expected).digest('hex'));
  assert.equal(actual.receipt.tool, 'bundled-reading-only');
  assert.equal((await runTicks(path))[0].state, 'done');
  const events = await rows(path);
  assert.equal(operation(events, 'plan').length, 1);
  assert.equal(operation(events, 'start').length, 1);
  assert.equal(operation(events, 'start')[0].payload.started_by, 'scheduler');
  assert.equal(operation(events, 'receipt').length, 1);
  const diary = await owner(path, 'read-diary', actual.day);
  assert.ok(diary, 'a completed scheduler read automatically becomes visible in the daily diary');
  assert.equal(diary.receipts[0].sha256, actual.receipt.sha256);
  assert.equal(diary.inferences[0].kind, 'interest-suggestion');
  assert.deepEqual(diary.simulated_feelings, []);
  assert.deepEqual(diary.plans, []);
  const cold = await CharacterCore.open(path);
  try { assert.deepEqual(await cold.identity(), identity); }
  finally { await cold.close(); }
  t.diagnostic(JSON.stringify({ worker_pid: worker.pid, recorded_attempts: 1, recorded_receipts: 1,
    no_chat: true, survived_explicit_restart: true, bytes: actual.receipt.bytes, sha256: actual.receipt.sha256 }));
});

test('cancelled or revoked work is not executed by an independent scheduler process', { timeout: 12_000 }, async t => {
  const { path } = await seed(t);
  const [p] = await runTicks(path);
  await owner(path, 'grant', p.task_id);
  await owner(path, 'revoke', p.task_id);
  assert.equal((await runTicks(path))[0].state, 'waiting-authorization');
  await owner(path, 'grant', p.task_id);
  await owner(path, 'cancel', p.task_id);
  assert.deepEqual((await runTicks(path, 2)).map(row => row.state), ['cancelled', 'cancelled']);
  const events = await rows(path);
  assert.equal(operation(events, 'plan').length, 1);
  assert.equal(operation(events, 'start').length, 0);
  assert.equal(operation(events, 'receipt').length, 0);
});

test('two actual scheduler processes share one persisted daily authority and one receipt', { timeout: 16_000 }, async t => {
  const { path } = await seed(t);
  const [p] = await runTicks(path);
  await owner(path, 'grant', p.task_id);
  const [a, b] = await Promise.all([runTicks(path), runTicks(path)]);
  assert.deepEqual([a[0].state, b[0].state].sort(), ['done', 'executed']);
  const events = await rows(path);
  assert.equal(operation(events, 'start').length, 1);
  assert.equal(operation(events, 'receipt').length, 1);
});

test('reader crash stays indeterminate; explicit retry and regrant cannot refund the scheduler daily budget', { timeout: 17_000 }, async t => {
  const { path } = await seed(t);
  const [p] = await runTicks(path);
  await owner(path, 'grant', p.task_id);
  await assert.rejects(runTicks(path, 1, ['--import', pathToFileURL(readCrash).href]), error => error.code === 23);
  assert.equal((await runTicks(path))[0].state, 'indeterminate');
  assert.equal(await owner(path, 'read-diary', p.day), null);
  await owner(path, 'retry', p.task_id);
  assert.equal((await runTicks(path))[0].state, 'waiting-authorization');
  await owner(path, 'grant', p.task_id);
  assert.equal((await runTicks(path))[0].state, 'budget-exhausted');
  const events = await rows(path);
  assert.equal(operation(events, 'start').length, 1);
  assert.equal(operation(events, 'start')[0].payload.started_by, 'scheduler');
  assert.equal(operation(events, 'receipt').length, 0);
  assert.equal((await owner(path, 'run', p.task_id)).bytes, 158, 'explicit operator run still works');
});

test('scheduler CLI requires explicit synthetic opt-in, an existing store and finite bounds', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'scheduler-opt-in-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const absent = join(dir, 'not-created');
  await assert.rejects(child(process.execPath, [scheduler, absent, 'A'], childOptions), error => error.code === 2);
  await assert.rejects(child(process.execPath, args(absent, 1), childOptions), /existing synthetic character store/u);
  await assert.rejects(child(process.execPath, args(absent, 121), childOptions), error => error.code === 2);
  await assert.rejects(lstat(absent), { code: 'ENOENT' });
});

test('reopen after a durable scheduled receipt seals the missing daily diary without another read', { timeout: 17_000 }, async t => {
  const { path } = await seed(t);
  const [p] = await runTicks(path);
  await owner(path, 'grant', p.task_id);
  const fixture = fileURLToPath(new URL('../fixtures/sandbox-after-receipt-crash.mjs', import.meta.url));
  await assert.rejects(runTicks(path, 1, ['--import', pathToFileURL(fixture).href]), error => error.code === 24);
  assert.equal(await owner(path, 'read-diary', p.day), null);
  const pre = await rows(path);
  assert.equal(operation(pre, 'receipt').length, 1);
  assert.equal(operation(pre, 'start').length, 1);
  assert.equal((await runTicks(path))[0].state, 'done');
  const after = await rows(path);
  assert.equal(operation(after, 'receipt').length, 1);
  assert.equal(operation(after, 'start').length, 1);
  assert.equal(after.filter(row => row.type === 'sandbox_diary').length, 1);
  const diary = await owner(path, 'read-diary', p.day);
  assert.equal(diary.receipts[0].sha256, operation(pre, 'receipt')[0].payload.result.sha256);
  await runTicks(path);
  assert.equal((await rows(path)).filter(row => row.type === 'sandbox_diary').length, 1);
});
