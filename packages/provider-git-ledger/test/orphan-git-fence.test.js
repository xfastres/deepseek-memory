import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, open, readFile, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { LedgerLockError, RepoLock } from '../src/lock.js';
import { GitRepo } from '../src/git.js';
import { addProposal, openLedger } from './helpers.js';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'ledger-git-fence-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  return root;
}

test('an orphaned OS child keeps the pending mutation fence closed after its owner exits on every platform', async t => {
  const root = await fixture(t);
  await new GitRepo(root).init();
  const moduleURL = new URL('../src/lock.js', import.meta.url).href;
  const program = `
    import { spawn } from 'node:child_process';
    import { RepoLock } from ${JSON.stringify(moduleURL)};
    const root = process.argv[1];
    const lock = new RepoLock(root, { ttlMs: 1 });
    await lock.acquire();
    await lock.withGitMutation(async () => {
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        detached: true, stdio: 'ignore', windowsHide: true,
      });
      child.unref();
      process.stdout.write(JSON.stringify({ childPid: child.pid }), () => process.exit(0));
      await new Promise(() => {});
    });
  `;
  const owner = spawn(process.execPath, ['--input-type=module', '-e', program, root], {
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let stdout = '';
  let stderr = '';
  owner.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  owner.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const watchdog = setTimeout(() => owner.kill(), 8000);
  const status = await new Promise((resolve, reject) => {
    owner.once('error', reject);
    owner.once('close', resolve);
  }).finally(() => clearTimeout(watchdog));
  assert.equal(status, 0, stderr);
  const childPid = JSON.parse(stdout).childPid;
  assert.ok(Number.isSafeInteger(childPid) && childPid > 0);
  try {
    assert.doesNotThrow(() => process.kill(childPid, 0), 'the detached child remains alive after owner exit');
    const contender = new RepoLock(root, { now: () => Date.now() + 60_000, timeoutMs: 30, pollMs: 2 });
    await assert.rejects(contender.acquire(), error =>
      error instanceof LedgerLockError && error.details?.holder?.git_mutation_pending === true);
  } finally {
    try { process.kill(childPid); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
});

test('an unresolved fence blocks takeover while a real Git child outlives its owner', { skip: process.platform !== 'linux' }, async t => {
  const root = await fixture(t);
  await new GitRepo(root).init();
  const fifo = join(root, 'fixture-input');
  await promisify(execFile)('mkfifo', [fifo], { timeout: 3000 });
  // Hold the pipe open outside the dying owner; Git performs only an idle read.
  const input = await open(fifo, constants.O_RDWR);
  const moduleURL = new URL('../src/lock.js', import.meta.url).href;
  const program = `
    import { spawn } from 'node:child_process';
    import { once } from 'node:events';
    import { RepoLock } from ${JSON.stringify(moduleURL)};
    const root = process.argv[1];
    const lock = new RepoLock(root, { ttlMs: 1 });
    await lock.acquire();
    await lock.withGitMutation(async () => {
      const child = spawn('git', ['cat-file', '--batch'], {
        cwd: root, stdio: [0, 'ignore', 'ignore'],
        env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
      });
      await once(child, 'spawn');
      child.unref();
      process.stdout.write(JSON.stringify({ childPid: child.pid }), () => process.exit(0));
      await new Promise(() => {});
    });
  `;
  let childPid;
  try {
    const owner = spawn(process.execPath, ['--input-type=module', '-e', program, root], {
      stdio: [input.fd, 'pipe', 'pipe'], windowsHide: true,
    });
    let stdout = '', stderr = '';
    owner.stdout.on('data', chunk => { stdout += chunk; });
    owner.stderr.on('data', chunk => { stderr += chunk; });
    const watchdog = setTimeout(() => owner.kill(), 8000);
    const status = await new Promise((resolve, reject) => {
      owner.once('error', reject);
      owner.once('close', resolve);
    }).finally(() => clearTimeout(watchdog));
    assert.equal(status, 0, stderr);
    childPid = JSON.parse(stdout).childPid;
    assert.ok(Number.isSafeInteger(childPid) && childPid > 0);
    assert.doesNotThrow(() => process.kill(childPid, 0));
    const stat = await readFile('/proc/' + childPid + '/stat', 'utf8');
    assert.match(stat, /^\d+ \(git\) [RDST]/u, 'the same Git process is still alive, not a zombie');
    const contender = new RepoLock(root, { now: () => Date.now() + 60_000, timeoutMs: 30, pollMs: 2 });
    await assert.rejects(contender.acquire(), error =>
      error instanceof LedgerLockError && error.details?.holder?.git_mutation_pending === true);
  } finally {
    await input.close();
    if (childPid !== undefined) {
      try { process.kill(childPid); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
  }
});

test('a settled Git mutation clears its marker, but a live mutation cannot be released early', async t => {
  const root = await fixture(t);
  const lock = new RepoLock(root);
  const release = await lock.acquire();
  try {
    const result = await lock.withGitMutation(async () => {
      assert.equal((await lock.readHolder()).git_mutation_pending, true);
      await assert.rejects(release(), error => error instanceof LedgerLockError && error.details?.phase === 'release.git-mutation');
      assert.equal(await lock.isOwnedByMe(), true);
      return 'settled';
    });
    assert.equal(result, 'settled');
    assert.equal((await lock.readHolder()).git_mutation_pending, undefined);
    await assert.rejects(lock.withGitMutation(async () => { throw new Error('synthetic command failed'); }), /synthetic command failed/);
    assert.equal((await lock.readHolder()).git_mutation_pending, undefined);
  } finally { await release(); }
  const next = await new RepoLock(root).acquire();
  await next();
});


test('real Git ref publication and shared worktree synchronization run inside the mutation fence', async t => {
  const root = await fixture(t);
  const ledger = await openLedger(root);
  const callGit = ledger.git.run.bind(ledger.git);
  const exposed = new Set();
  ledger.git.run = async (args, options) => {
    if (['update-ref', 'checkout'].includes(args[0])) {
      assert.equal((await ledger.lock.readHolder()).git_mutation_pending, true);
      exposed.add(args[0]);
    }
    return callGit(args, options);
  };
  const receipt = await ledger.apply(addProposal({ idempotency_key: 'real-git-fenced-publication' }));
  assert.deepEqual([...exposed].sort(), ['checkout', 'update-ref']);
  assert.equal(receipt.status, 'committed');
  assert.equal(await ledger.git.head(), receipt.commit);
  assert.equal(await ledger.git.statusPorcelain(), '');
  assert.equal(await ledger.lock.readHolder(), undefined);
});
