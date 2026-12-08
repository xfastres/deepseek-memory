import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CharacterCore } from '../src/index.js';
import { CharacterStore } from '../src/store.js';
import { add, at, candidate, repository, turn, view } from '../fixtures/synthetic.js';

function worker(...args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../fixtures/worker.mjs', import.meta.url)), ...args],
      { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let errors = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
    child.once('error', reject);
    child.once('close', exit => resolve({ exit, errors }));
  });
}

test('one birth, append-only formal rename, same-input idempotency and divergent lineage refusal', async t => {
  const { core, path } = await repository(t, { bornName: 'Orion' });
  const original = await core.identity();
  const input = turn('I formally rename you Lyra', { workspaceId: null });
  const rename = candidate(input, 'rename_character', { display_name: 'Lyra' });
  const id = await core.appendOwnerEvent(input, rename, 'rename');
  assert.equal(await core.appendOwnerEvent(input, rename, 'rename'), id);
  await assert.rejects(core.appendOwnerEvent(input, { ...rename, payload: { display_name: 'Lyra' }, source_kind: 'user_stated' }, 'rename'), /conflict/);
  await assert.rejects(CharacterCore.open(path, { bornName: 'Other' }), /active character/);
  assert.equal((await core.state(view)).identity.display_name, 'Lyra');
  assert.deepEqual(await core.identity(), original);
  const reopened = await CharacterCore.open(path);
  assert.deepEqual(await reopened.state(view), await core.state(view));
  const archive = join(path, 'archive');
  assert.equal((await core.createArchive(archive)).seq, 1);
  assert.equal((await core.checkImport(archive)).status, 'identical');
  await assert.rejects(CharacterCore.open(archive), /archive is read-only/);

  const backup = join(path, 'test-backup');
  for (const name of ['identity.json', 'journal.jsonl']) await cp(join(path, name), join(backup, name));
  assert.equal((await core.checkImport(backup)).status, 'identical');
  await add(core, 'branchA');
  assert.equal((await core.checkImport(backup)).status, 'older-backup');
  const alternate = await CharacterCore.open(backup);
  await add(alternate, 'branchB');
  await assert.rejects(core.checkImport(backup), /divergent lineage/);
  await alternate.close();
});

test('separate OS writers commit 200 durable rows to one hash chain with no loss', { timeout: 45_000 }, async t => {
  const { path, core } = await repository(t);
  const outcomes = await Promise.all([worker('write', path, 'left', '100'), worker('write', path, 'right', '100')]);
  for (const { exit, errors } of outcomes) assert.equal(exit, 0, errors);
  const before = await core.state(view);
  assert.equal(before.substantive_idx, 200);
  const reopened = await CharacterCore.open(path);
  assert.equal((await reopened.exportDossier(view)).episodes.length, 200);
  assert.deepEqual(await reopened.state(view), before);
});

test('a default role writer crash recovers within the cold-open budget', { timeout: 10_000 }, async t => {
  const path = await mkdtemp(join(tmpdir(), 'character-cold-open-'));
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const seed = await CharacterCore.open(path, { bornAt: '2026-01-01T00:00:00.000Z' });
  const identity = await seed.identity();
  await add(seed, 'survives');
  await seed.close();
  const journal = join(path, 'journal.jsonl');
  const intact = await readFile(journal);
  const crashed = await worker('torn', path);
  assert.equal(crashed.exit, 23, crashed.errors);
  assert.ok((await readFile(journal)).length > intact.length);
  const reopened = await CharacterCore.open(path, { lock: { timeoutMs: 4500 } });
  try {
    assert.deepEqual(await reopened.identity(), identity);
    assert.deepEqual(await readFile(journal), intact);
    await add(reopened, 'after-restart');
    assert.equal((await reopened.state(view)).substantive_idx, 2);
  } finally {
    await reopened.close();
  }
});

test('diagnostic age alone cannot supersede a live role lock holder', async t => {
  const path = await mkdtemp(join(tmpdir(), 'character-live-owner-'));
  t.after(() => rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }));
  const store = new CharacterStore(path);
  await store.initialize({ bornAt: '2026-01-01T00:00:00.000Z' }, () => {});
  try {
    await store.withStore(async () => {
      await assert.rejects(CharacterCore.open(path, {
        lock: { timeoutMs: 100, now: () => Date.now() + 60_000, pollMs: 5 },
      }), /locked by another writer/);
    });
  } finally {
    await store.close();
  }
  const after = await CharacterCore.open(path);
  await after.close();
});

test('a crashed holder leaves a torn EOF, and a complete damaged line preserves the incident bytes', async t => {
  const { path, core } = await repository(t, { lock: { ttlMs: 75, timeoutMs: 6000 } });
  const journal = join(path, 'journal.jsonl');
  await add(core, 'survives');
  const good = await readFile(journal);
  const killed = await worker('torn', path, '75');
  assert.equal(killed.exit, 23, killed.errors);
  assert.ok((await readFile(journal)).length > good.length);
  const reopened = await CharacterCore.open(path, { lock: { ttlMs: 75, timeoutMs: 6000 } });
  assert.deepEqual(await readFile(journal), good);
  assert.equal((await reopened.state(view)).substantive_idx, 1);
  await add(reopened, 'next');
  const corrupted = (await readFile(journal, 'utf8')).replace('survives', 'changed');
  await writeFile(journal, corrupted);
  const bytes = await readFile(journal);
  await assert.rejects(CharacterCore.open(path), /journal corrupt at line 1/);
  await assert.rejects(add(reopened, 'should-fail'), /journal corrupt/);
  assert.deepEqual(await readFile(journal), bytes);
  await writeFile(journal, Buffer.concat([good, Buffer.from('{\n')]));
  await assert.rejects(CharacterCore.open(path), /journal corrupt at line 2/);
  assert.equal((await readFile(journal)).at(-1), 10);
  await reopened.close();
});

test('checkpoint validates all seven provenance fields, the payload hash and L1 health', async t => {
  const { core, path } = await repository(t, { snapshotEvery: 2 });
  await add(core, 'one');
  await add(core, 'two');
  const head = 'a'.repeat(40);
  await core.reconcileL1({ from_head: null, head, l1_sync_status: 'synced', changes: [] }, at());
  const options = { ...view, l1Head: head };
  const original = await core.checkpoint(options);
  assert.equal((await core.loadSnapshot(options)).reused, true);
  const snapshot = join(path, 'state.snapshot.json');
  for (const field of ['journal_seq', 'journal_head_hash', 'route_view', 'workspace_id', 'l1_watermark',
    'rule_version', 'semantic_state_hash', 'state']) {
    await writeFile(snapshot, JSON.stringify({ ...original, [field]: 'changed' }));
    const replayed = await core.loadSnapshot(options);
    assert.equal(replayed.reused, false, field);
    assert.deepEqual(replayed.state, original.state);
  }
  await writeFile(snapshot, JSON.stringify(original));
  assert.equal((await core.loadSnapshot({ ...options, l1Head: 'b'.repeat(40) })).reused, false);
});

