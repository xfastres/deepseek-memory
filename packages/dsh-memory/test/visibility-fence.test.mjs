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

test('overlapping readers use distinct leases on the same repo fence',async t=>{
  const root=await mkdtemp(join(tmpdir(),'dsh-visibility-overlap-'));
  const service=createLedgerService({root,keepOpen:true});
  let first,second,pending;
  t.after(async()=>{
    await first?.release();
    const result=await pending;
    await (second??result?.lease)?.release();
    await service.close();
    await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:25});
  });
  await service.open();
  first=await service.acquireVisibilityFence();
  let settled=false;
  pending=service.acquireVisibilityFence().then(
    lease=>{settled=true;return {lease};},
    error=>{settled=true;return {error};},
  );
  // The independent child cannot get in until the first reader releases.
  assert.equal(await childLockAttempt(root,50),'blocked');
  assert.equal(settled,false,'a second reader must wait, not reject or borrow the first lease');
  await first.release();
  const next=await pending;
  assert.ifError(next.error);
  second=next.lease;
  assert.equal(second.head,first.head);
  await first.release();
  assert.equal(await childLockAttempt(root,50),'blocked','an old release cannot unlock the next lease');
  await second.release();
  assert.equal(await childLockAttempt(root,1000),'acquired');
});
