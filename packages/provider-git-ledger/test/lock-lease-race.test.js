import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RepoLock, LedgerLockError, LOCK_DIR, LOCK_OWNER } from '../src/lock.js';

async function isolated(t) {
  const root = await fs.mkdtemp(join(tmpdir(), 'ledger-lease-race-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

async function deadOwner(root) {
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    `import { RepoLock } from ${JSON.stringify(new URL('../src/lock.js', import.meta.url).href)};
     await new RepoLock(process.argv[1], { now: () => 1000, ttlMs: 10 }).acquire();`, root],
    { stdio: ['ignore', 'ignore', 'inherit'] });
  await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error('owner child exit ' + code)));
  });
}

const lockOptions = now => ({ now, ttlMs: 10, timeoutMs: 0, pollMs: 1 });

test('expired live owner cannot be displaced, and can renew and release', async t => {
  const root = await isolated(t);
  let clock = 1000;
  const owner = new RepoLock(root, lockOptions(() => clock));
  const release = await owner.acquire();
  clock = 1011;
  const waiter = new RepoLock(root, lockOptions(() => clock));
  await assert.rejects(waiter.acquire(), LedgerLockError);
  await owner.heartbeat();
  assert.equal(await owner.isOwnedByMe(), true);
  clock = 1022;
  await release();
  const next = await waiter.acquire();
  await next();
});

test('release paused after ownership check cannot delete a successor', async t => {
  const root = await isolated(t);
  let clock = 1000;
  const entered = deferred(), resume = deferred();
  const owner = new RepoLock(root, { ...lockOptions(() => clock), fsOps: {
    ...fs, async rm(path, ...args) {
      if (path === join(root, LOCK_DIR)) { entered.resolve(); await resume.promise; }
      return fs.rm(path, ...args);
    },
  }});
  const release = await owner.acquire();
  const releasing = release();
  await entered.promise;
  clock = 1011;
  const waiter = new RepoLock(root, lockOptions(() => clock));
  let stolen;
  try { stolen = await waiter.acquire(); } catch (e) { assert.ok(e instanceof LedgerLockError); }
  finally { resume.resolve(); await releasing; }
  if (stolen) {
    assert.equal(await waiter.isOwnedByMe(), true, 'old release deleted successor directory');
    await stolen();
  }
  assert.equal(stolen, undefined, 'live process must not lose its lock');
  const next = await waiter.acquire(); await next();
});

test('delayed dead-owner reclaimer cannot move the next generation', async t => {
  const root = await isolated(t);
  await deadOwner(root);
  const entered = deferred(), resume = deferred();
  const delayed = new RepoLock(root, { ...lockOptions(() => 2000), fsOps: {
    ...fs, async rename(from, to) {
      if (from === join(root, LOCK_DIR)) { entered.resolve(); await resume.promise; }
      return fs.rename(from, to);
    },
  }});
  const pending = delayed.acquire().then(release => ({ release }), error => ({ error }));
  await entered.promise;
  const winner = new RepoLock(root, lockOptions(() => 2000));
  let successor;
  try { successor = await winner.acquire(); } catch (e) { assert.ok(e instanceof LedgerLockError); }
  finally { resume.resolve(); }
  const result = await pending;
  // An unguarded contender can acquire while the delayed reclaimer is paused.
  // The gate must instead force the contender to wait for reclamation to finish.
  if (successor) await successor();
  if (result.release) await result.release();
  assert.equal(successor, undefined, 'second reclaimer crossed the gate');
  assert.ok(result.release, 'first reclaimer did not recover the dead child lock');
  const next = await winner.acquire(); await next();
});

test('missing or foreign ownership stays blocked even after expiry', async t => {
  const root = await isolated(t);
  const dir = join(root, LOCK_DIR);
  await fs.mkdir(dir);
  const waiter = new RepoLock(root, lockOptions(() => Date.now() + 60000));
  await assert.rejects(waiter.acquire(), LedgerLockError);
  await fs.writeFile(join(dir, LOCK_OWNER), JSON.stringify({ token: 'foreign', host: hostname() + '-foreign', pid: 999999, expires_at: 1 }));
  await assert.rejects(waiter.acquire(), LedgerLockError);
});

test('concurrent releases cannot remove a new generation', async t => {
  const root = await isolated(t);
  const owner = new RepoLock(root);
  const release = await owner.acquire();
  await Promise.all([release(), release()]);
  const winner = new RepoLock(root);
  const next = await winner.acquire();
  await release();
  assert.equal(await winner.isOwnedByMe(), true);
  await next();
});

test('two real child processes serialize 200 writes with no lost counter entries', async t => {
  const root = await isolated(t);
  const counterPath = join(root, 'counter.json');
  await fs.writeFile(counterPath, JSON.stringify({ count: 0, writes: [] }));
  const run = id => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./lock-stress-child.mjs', import.meta.url)), root, counterPath, id, '100'], { stdio: ['ignore', 'ignore', 'inherit'] });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error('writer child exit ' + code)));
  });
  const workers = await Promise.allSettled([run('A'), run('B')]);
  for (const worker of workers) if (worker.status === 'rejected') throw worker.reason;
  const result = JSON.parse(await fs.readFile(counterPath, 'utf8'));
  assert.equal(result.count, 200);
  assert.equal(result.writes.length, 200);
  assert.equal(new Set(result.writes).size, 200);
});
