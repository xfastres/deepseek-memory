import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createLedgerService } from '../host/ledger-service.js';
import { LedgerLockError, RepoLock } from '../../provider-git-ledger/src/lock.js';

test('visibility fence blocks another RepoLock writer until outbound dispatch releases it', async t => {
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

  const contender = new RepoLock(root, { timeoutMs: 30, pollMs: 2 });
  await assert.rejects(contender.acquire(), error => error instanceof LedgerLockError);

  await fence.release();
  const next = await new RepoLock(root, { timeoutMs: 500 }).acquire();
  await next();
});
