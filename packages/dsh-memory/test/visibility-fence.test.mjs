import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createLedgerService } from '../host/ledger-service.js';

const lockModule = new URL('../../provider-git-ledger/src/lock.js', import.meta.url).href;

async function childLockAttempt(root, timeoutMs) {
  const source = `import { RepoLock, LedgerLockError } from ${JSON.stringify(lockModule)};
    const root = process.argv[1];
    const timeoutMs = Number(process.argv[2]);
    try {
      const release = await new RepoLock(root, { timeoutMs, pollMs: 2 }).acquire();
      await release();
      process.stdout.write('acquired');
    } catch (error) {
      if (error instanceof LedgerLockError) process.stdout.write('blocked');
      else { process.stderr.write(error.stack ?? String(error)); process.exitCode = 1; }
    }`;
  const child = spawn(process.execPath, ['--input-type=module', '-e', source, root, String(timeoutMs)], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  assert.equal(code, 0, stderr);
  return stdout;
}

test('visibility fence blocks an independent OS-process writer until outbound dispatch releases it', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-visibility-fence-'));
  const service = createLedgerService({ root, keepOpen: true });
  t.after(async () => {
    await service.close().catch(() => {});
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
  });

  await service.open();
  const fence = await service.acquireVisibilityFence();
  assert.equal(typeof fence.release, 'function');
  assert.equal(typeof fence.head, 'string');

  assert.equal(await childLockAttempt(root, 50), 'blocked');

  await fence.release();
  assert.equal(await childLockAttempt(root, 1000), 'acquired');
});
