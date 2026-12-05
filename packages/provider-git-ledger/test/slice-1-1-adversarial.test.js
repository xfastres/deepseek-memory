import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GitRepo } from '../src/git.js';
import { RepoLock, LedgerLockError } from '../src/lock.js';
import { GitLedgerAdapter } from '../src/adapter.js';
import { ProjectionIndex } from '../src/projection.js';
import { MemoryLedger, LedgerConflictError } from '../src/ledger.js';
import * as schema from '../src/schema.js';
import { addProposal, openLedger, ref, tempDir, writerScript } from './helpers.js';
import { V1Ledger } from './fixtures/v1-open.js';

const past = '2000-01-01T00:00:00.000Z';
const now = '2026-01-01T00:00:00.000Z';
const future = '2100-01-01T00:00:00.000Z';
const ui = { kind: 'trusted-ui', actor: 'user', issued_at: now, reason: 'manual edit', turn_ref: ref(1) };
const unsupported = { name: 'SchemaError', code: 'SCHEMA_VERSION_UNSUPPORTED' };
const conflict = code => ({ name: 'LedgerConflictError', code });
const target = r => ({ memory_id: r.memory_id, expected_base_change_id: r.change_id });
function mutate(change_type, receipt, fields = {}) {
  return addProposal({ change_type, target_memory_id: receipt.memory_id, expected_base_change_id: receipt.change_id,
    content: ['RETRACT', 'UNDO'].includes(change_type) ? undefined : 'changed', ...fields });
}
const merge = (...receipts) => addProposal({ change_type: 'MERGE', targets: receipts.map(target) });
const undo = r => addProposal({ change_type: 'UNDO', target_change_id: r.change_id, content: undefined,
  targets: r.memory_ids.map(memory_id => ({ memory_id, expected_base_change_id: r.change_id })) });
async function repo(t) {
  const tmp = await tempDir();
  t.after(tmp.cleanup);
  return openLedger(tmp.dir, { now: () => new Date(now) });
}
async function commitJson(l, path, object, msg = 'fixture') {
  await writeFile(join(l.root, path), JSON.stringify(object));
  return l.git.commitPaths([path], msg);
}
const cache = (l, key) => join(l.root, 'applied', schema.sha256(key) + '.json');

function withAuthority(l, proposal, options = {}) {
  const authority = l.issueAuthority({ kind: proposal.authorization?.kind ?? 'trusted-ui',
    reason: ui.reason, turnRef: ui.turn_ref, changeType: proposal.change_type, targetChangeId: proposal.target_change_id,
    targetMemoryIds: proposal.targets?.map(t => t.memory_id) ?? (proposal.target_memory_id ? [proposal.target_memory_id] : []),
    ...options });
  return l.apply(proposal, { authority });
}

async function commitChange(l, change, records, message = 'fixture') {
  const files = [[`changes/${change.change_id}.json`, change], ...records.map(r => [`records/${r.memory_id}.json`, r])];
  for (const [path, json] of files) await writeFile(join(l.root, path), JSON.stringify(json));
  return l.git.commitPaths(files.map(([path]) => path), message);
}

test('schema normalizes authorization, nullable privacy and bounded unique relations', () => {
  for (const kind of ['trusted-ui', 'bundle-restore']) {
    const p = schema.validateProposal(addProposal({ source_refs: [], authorization: { ...ui, kind }, slot_key: '  foo  ' }));
    assert.deepEqual(p.authorization, { ...ui, kind });
    assert.equal(p.slot_key, 'foo');
  }
  const unicodeKey = '🌱'.repeat(128);
  assert.equal(schema.validateProposal(addProposal({ slot_key: unicodeKey })).slot_key, unicodeKey);
  for (const fields of [
    { authorization: { ...ui, token: 'must never enter Git' } }, { authorization: [] },
    { authorization: { ...ui, actor: 'root' } }, { authorization: { ...ui, issued_at: 'never' } },
    { authorization: { ...ui, turn_ref: {} } }, { authorization: { ...ui, reason: 'x'.repeat(513) } },
    { authorization: { kind: 'auto-policy' }, source_refs: [] }, { source_kind: 'agent-inference' },
    { source_refs: Array(1) }, { source_refs: 'invalid', authorization: ui },
    { tier: 'invalid' }, { sensitivity: 'public' }, { slot_key: 'a b' }, { slot_key: 'x'.repeat(129) },
    { slot_key: 'a\x00b' }, { related_ids: ['a', 'a'] }, { related_ids: ['../other'] },
    { related_ids: Array.from({length: 21}, (_, i) => String(i)) }, { valid_from: now, valid_to: past },
  ]) assert.throws(() => schema.validateProposal(addProposal(fields)), schema.SchemaError);
  for (const version of [null, 0, 3, 1.5, '2']) {
    assert.throws(() => schema.validateProposal(addProposal({ schema_version: version })), unsupported);
  }
});

test('per-operation schema enforces target cardinality, unique baselines and forbidden fields', () => {
  const pair = { memory_id: 'a', expected_base_change_id: 'base' };
  const incoming = { ADD: addProposal(), MERGE: addProposal({ change_type: 'MERGE', targets: [pair, { ...pair, memory_id: 'b' }] }) };
  for (const op of ['UPDATE', 'RETRACT', 'SUPERSEDE', 'UNDO']) {
    incoming[op] = mutate(op, { memory_id: 'a', change_id: 'base' }, op === 'UNDO' ? { target_change_id: 'base' } : {});
  }
  for (const proposal of Object.values(incoming)) {
    const normalized = schema.validateProposal(proposal);
    assert.deepEqual(schema.validateProposal(normalized), normalized);
  }
  assert.deepEqual(schema.validateProposal(incoming.UNDO).targets, [pair]);
  for (const [op, fields] of Object.entries({
    ADD: ['target_memory_id','expected_base_change_id','targets','target_change_id','resolution_kind'],
    UPDATE: ['targets','target_change_id','resolution_kind'], RETRACT: ['content','targets','target_change_id','resolution_kind'],
    SUPERSEDE: ['targets','target_change_id'], MERGE: ['target_memory_id','expected_base_change_id','target_change_id','resolution_kind'],
    UNDO: ['content','resolution_kind','valid_from','valid_to','slot_key','related_ids','tier','sensitivity','targets'],
  })) {
    for (const field of fields) {
      const values = { targets: [pair], resolution_kind: 'correction', related_ids: [], valid_from: now, valid_to: null,
        slot_key: null, tier: 'detail', sensitivity: null };
      assert.throws(() => schema.validateProposal({ ...incoming[op], [field]: Object.hasOwn(values, field) ? values[field] : 'x' }), schema.SchemaError, op + '/' + field);
    }
  }
  for (const op of ['MERGE', 'UNDO']) {
    const proposal = { ...incoming[op], target_memory_id: undefined, expected_base_change_id: undefined };
    for (const targets of [[], [pair, pair], [pair, { memory_id: 'b', expected_base_change_id: null }],
      Array.from({length: op === 'UNDO' ? 22 : 21}, (_, i) => ({ ...pair, memory_id: String(i) }))]) {
      assert.throws(() => schema.validateProposal({ ...proposal, targets }), schema.SchemaError);
    }
  }
  assert.throws(() => schema.validateProposal({ ...incoming.MERGE, targets: [pair] }), schema.SchemaError);
});

test('manifest and record version gates use committed state on open and on every write', async t => {
  const l = await repo(t);
  const path = 'manifest.json';
  const manifest = JSON.parse(await l.git.show('HEAD', path));
  assert.equal(manifest.schema_version, 2);
  for (const extra of [{ schema_version: null }, { schema_version: 3 }, { schema_version: 0 }, { schema_version: 1.5 }, { format_version: 3 }, { owner_id: 'other' }]) {
    const head = await commitJson(l, path, { ...manifest, ...extra });
    await writeFile(join(l.root, path), JSON.stringify(manifest));
    const err = extra.owner_id ? /belongs to owner/ : unsupported;
    await assert.rejects(openLedger(l.root), err);
    await assert.rejects(l.apply(addProposal()), err);
    assert.equal(await l.git.head(), head);
  }
  const { schema_version, ...legacy } = manifest;
  await commitJson(l, path, legacy);
  const a = await l.apply(addProposal());
  const { schema_version: version, ...old } = a.memory;
  assert.equal(version, 2);
  assert.equal(schema.validateMemory(old).schema_version, 1);
  for (const extra of [{ related_ids: [a.memory_id] }, { merged_from_ids: [a.memory_id] }, { merged_from_ids: ['a','a'] },
    { resolution_kind: 'correction' }, { valid_from: future, valid_to: now }, { authorization: null, source_refs: [] }]) {
    assert.throws(() => schema.validateMemory({ ...old, ...extra }), schema.SchemaError);
  }
  await commitJson(l, 'records/' + a.memory_id + '.json', old);
  assert.equal((await l.getMemory(a.memory_id)).schema_version, 1);
  const upgraded = await l.apply(mutate('UPDATE', a));
  assert.equal(JSON.parse(await l.git.show(upgraded.commit, 'records/' + a.memory_id + '.json')).schema_version, 2);
  const head = await commitJson(l, 'records/' + a.memory_id + '.json', { ...old, schema_version: 3 });
  await assert.rejects(l.getMemory(a.memory_id), unsupported);
  await assert.rejects(l.apply(mutate('UPDATE', a)), unsupported);
  assert.equal(await l.git.head(), head);
});

test('UPDATE preserves and selectively clears v2 fields, trusted evidence survives Git reads', async t => {
  const l = await repo(t);
  const fields = { tier: 'core', sensitivity: 'private', authorization: ui, valid_from: past, valid_to: future,
    slot_key: 'project/name', related_ids: ['another'], source_refs: [] };
  const a = await withAuthority(l, addProposal(fields));
  const b = await withAuthority(l, mutate('UPDATE', a, { sensitivity: null, source_refs: [], authorization: ui }));
  const record = await l.getMemory(b.memory_id);
  for (const [key, val] of Object.entries(fields)) assert.deepEqual(record[key], val);
  await assert.rejects(l.apply(mutate('UPDATE', b, { related_ids: [b.memory_id] })), schema.SchemaError);
  const c = await withAuthority(l, mutate('UPDATE', b, { valid_to: null, slot_key: null, related_ids: [], sensitivity: 'normal', authorization: ui }), { allowDeclassify: true });
  assert.equal(c.memory.valid_to, null);
  assert.equal(c.memory.slot_key, null);
  assert.deepEqual(c.memory.related_ids, []);
  assert.equal(c.memory.sensitivity, 'normal');
});

test('strict CAS checks existence first and blocks every inactive mutation', async t => {
  const l = await repo(t);
  const a = await l.apply(addProposal({ valid_from: future }));
  for (const op of ['UPDATE', 'RETRACT', 'SUPERSEDE']) {
    await assert.rejects(l.apply(mutate(op, a, { target_memory_id: 'missing', expected_base_change_id: null })), /does not exist/);
    await assert.rejects(l.apply(mutate(op, a, { expected_base_change_id: null })), conflict('MISSING_BASE_CHANGE_ID'));
    await assert.rejects(l.apply(mutate(op, a, { expected_base_change_id: 'stale' })), conflict('STALE_BASE'));
  }
  const r = await l.apply(mutate('RETRACT', a));
  assert.equal(r.memory.valid_to, future);
  for (const op of ['UPDATE', 'RETRACT', 'SUPERSEDE']) await assert.rejects(l.apply(mutate(op, r)), conflict('TARGET_INACTIVE'));
  const b = await l.apply(addProposal({ valid_from: past, valid_to: past }));
  await assert.rejects(l.apply(merge(b, r)), conflict('TARGET_INACTIVE'));
  assert.equal((await l.apply(mutate('RETRACT', b))).memory.valid_to, past);
});

test('correction retains the old interval, evolution closes without extension or inversion', async t => {
  const l = await repo(t);
  for (const [kind, end, start, want] of [['correction', null, past, null], ['correction', future, past, future],
    ['evolution', null, future, future], [undefined, now, future, now]]) {
    const a = await l.apply(addProposal({ valid_to: end, tier: 'core', sensitivity: 'private', slot_key: 'k', related_ids: ['related'] }));
    await assert.rejects(l.apply(mutate('SUPERSEDE', a, { valid_from: past })), schema.SchemaError);
    const b = await l.apply(mutate('SUPERSEDE', a, { resolution_kind: kind, valid_from: start }));
    const old = await l.getMemory(a.memory_id);
    assert.equal(old.valid_to, want);
    assert.equal(old.resolution_kind, kind ?? 'evolution');
    assert.equal((await l.getChange(b.change_id)).resolution_kind, old.resolution_kind);
    assert.equal(b.memory.resolution_kind, null);
    for (const field of ['tier','sensitivity','slot_key','related_ids']) assert.deepEqual(b.memory[field], a.memory[field]);
    await assert.rejects(l.apply(mutate('UPDATE', { ...a, change_id: b.change_id })), conflict('TARGET_INACTIVE'));
  }
});

test('MERGE validates every target, preserves privacy and commits all records atomically', async t => {
  const l = await repo(t);
  const a = await l.apply(addProposal({ valid_from: past, valid_to: past, slot_key: 'k', tier: 'core', tags: ['x'], related_ids: ['z'] }));
  const b = await l.apply(addProposal({ slot_key: 'k', tags: ['x','y'], entities: ['p'], related_ids: [a.memory_id], sensitivity: 'private', source_refs: [ref(3)] }));
  const p = merge(b,a);
  for (const invalid of [{ sensitivity: 'normal' }, { valid_from: past }, { targets: [target(a), { ...target(b), memory_id: 'missing' }] },
    { targets: [target(a), { ...target(b), expected_base_change_id: 'stale' }] }]) {
    await assert.rejects(l.apply({ ...p, ...invalid }), e => e instanceof schema.SchemaError || e instanceof LedgerConflictError);
    assert.equal(await l.git.head(), b.commit);
  }
  const commit = l.git.commitPaths.bind(l.git);
  l.git.commitPaths = async paths => { await l.git.run(['add','--',...paths]); throw Error('simulated commit failure'); };
  await assert.rejects(l.apply(p), /not committed/);
  assert.equal(await l.git.statusPorcelain(), '');
  l.git.commitPaths = commit;
  const c = await l.apply(p);
  assert.equal((await l.git.run(['rev-parse', c.commit + '^'])).trim(), b.commit);
  assert.deepEqual(c.memory.merged_from_ids, [a.memory_id,b.memory_id].sort());
  assert.deepEqual(c.memory_ids.slice().sort(), [a.memory_id,b.memory_id,c.memory_id].sort());
  assert.deepEqual(c.memories.map(r => r.memory_id), c.memory_ids);
  assert.deepEqual(c.memory.related_ids, ['z']);
  assert.deepEqual(c.memory.tags.slice().sort(), ['x','y']);
  assert.deepEqual(c.memory.entities, ['p']);
  assert.deepEqual(c.memory.source_refs.map(r => r.event_seq).sort((x,y) => x-y), [3,42]);
  assert.equal(c.memory.sensitivity, 'private');
  assert.equal(c.memory.tier, 'core');
  assert.equal(c.memory.slot_key, 'k');
  for (const [id, end] of [[a.memory_id,past],[b.memory_id,now]]) {
    const old = await l.getMemory(id);
    assert.deepEqual([old.last_change_id,old.superseded_by_id,old.status,old.resolution_kind,old.valid_to],
      [c.change_id,c.memory_id,'superseded','evolution',end]);
  }
  assert.deepEqual((await l.pendingOutbox()).at(-1).memory_ids, c.memory_ids);
  assert.deepEqual((await l.apply(mutate('UPDATE', c))).memory.merged_from_ids, c.memory.merged_from_ids);
});

test('UNDO restores parent snapshots for every operation and gives restored records fresh CAS ids', async t => {
  const l = await repo(t);
  const a = await withAuthority(l, addProposal({ valid_from: future, authorization: ui, sensitivity: 'private', tier: 'core', related_ids: ['rel'] }));
  const addedUndo = await l.apply(mutate('UNDO', a, { target_change_id: a.change_id }));
  assert.equal(addedUndo.memory.status, 'retracted');
  assert.equal(addedUndo.memory.valid_to, future);
  for (const op of ['UPDATE','RETRACT','SUPERSEDE','MERGE']) {
    const b = await withAuthority(l, addProposal({ authorization: ui, valid_from: past, related_ids: ['rel'], sensitivity: 'private', tags: ['keep'] }));
    const originals = [b];
    if (op === 'MERGE') originals.push(await l.apply(addProposal()));
    const c = await l.apply(op === 'MERGE' ? merge(...originals) : mutate(op, b));
    const u = await withAuthority(l, undo(c));
    assert.equal((await l.git.run(['rev-parse', u.commit + '^'])).trim(), c.commit);
    for (const original of originals) assert.deepEqual(await l.getMemory(original.memory_id), { ...original.memory, updated_at: now, last_change_id: u.change_id });
    if (['MERGE','SUPERSEDE'].includes(op)) assert.equal((await l.getMemory(c.memory_id)).status, 'retracted');
    if (op !== 'MERGE') assert.equal(u.memory_id, b.memory_id);
    const ch = await l.getChange(u.change_id);
    assert.equal(ch.reverts_change_id, c.change_id);
    assert.equal(u.reverts_change_id, c.change_id);
    for (const field of ['affected_memory_ids','target_memory_ids','base_change_ids','before_records','after_records']) {
      assert.equal(ch[field].length, c.memory_ids.length);
    }
    assert.deepEqual(u.memory_ids.slice().sort(), c.memory_ids.slice().sort());
  }
});

test('UNDO uses the exact Git diff and refuses partial sets, stale baselines and later edits', async t => {
  const l = await repo(t);
  const a = await l.apply(addProposal());
  const b = await l.apply(addProposal());
  const m = await l.apply(merge(a,b));
  const p = undo(m);
  await assert.rejects(l.apply({ ...p, target_change_id: 'missing' }), conflict('TARGET_CHANGE_NOT_FOUND'));
  for (const targets of [p.targets.slice(1), [...p.targets,{ memory_id: 'extra', expected_base_change_id: 'base' }]]) {
    await assert.rejects(l.apply({ ...p, targets }), conflict('UNDO_TARGETS_MISMATCH'));
  }
  const later = await l.apply(mutate('UPDATE', m));
  await assert.rejects(l.apply(p), conflict('STALE_BASE'));
  await assert.rejects(l.apply({ ...p, targets: p.targets.map(t => t.memory_id === m.memory_id ? target(later) : t) }), conflict('UNDO_SUPERSEDED_BY_LATER_CHANGE'));
  assert.equal(await l.git.head(), later.commit);
});

test('deleted receipts replay once across competing writers and rebuild from trailerless history', async t => {
  const l = await repo(t);
  const p = addProposal({ idempotency_key: 'private key string', content: 'private content string' });
  const a = await l.apply(p);
  const msg = await l.git.run(['log','-1','--format=%B']);
  assert.ok(msg.includes('idempotency_key_sha256: ' + schema.sha256(p.idempotency_key)));
  assert.ok(!msg.includes(p.idempotency_key) && !msg.includes(p.content));
  await rm(cache(l,p.idempotency_key));
  const receipt = await l.receiptFor(p.idempotency_key);
  assert.equal(receipt.commit, a.commit);
  assert.deepEqual(receipt.memory_ids, [a.memory_id]);
  await assert.rejects(readFile(cache(l,p.idempotency_key)), {code:'ENOENT'});
  const other = await openLedger(l.root);
  const retries = await Promise.all([l.apply(p), other.apply(p)]);
  for (const r of retries) assert.equal(r.status, 'replayed');
  assert.deepEqual(JSON.parse(await readFile(cache(l,p.idempotency_key))), receipt);
  assert.equal(await l.git.head(), a.commit);

  // Import a v1 change with neither a trailer nor affected_memory_ids.
  const legacy = { change_id: 'v1', change_type: 'SUPERSEDE', target_memory_id: 'old', result_memory_id: 'new',
    owner_id: p.owner_id, created_at: now, idempotency_key: 'legacy' };
  const hash = await commitChange(l, legacy, ['old','new'].map(memory_id => ({ ...a.memory, memory_id,
    last_change_id: 'v1', status: memory_id === 'old' ? 'superseded' : 'active' })));
  const spoof = 'idempotency_key_sha256: ' + schema.sha256('legacy');
  await commitJson(l, 'changes/foreign.json', { ...legacy, change_id: 'foreign', owner_id: 'other' }, spoof);
  assert.equal((await l.receiptFor('legacy')).commit, hash);
  const foreignKey = addProposal({ idempotency_key: 'other-key' });
  const bogusTrailer = 'idempotency_key_sha256: ' + schema.sha256(foreignKey.idempotency_key);
  const finalHead = await commitChange(l, { ...legacy, change_type: 'UPDATE', target_memory_id: 'new',
    change_id: 'wrong-key', idempotency_key: 'different-key' }, [{ ...a.memory, memory_id: 'new', last_change_id: 'wrong-key' }], bogusTrailer);
  assert.equal(await l.receiptFor(foreignKey.idempotency_key), undefined);
  assert.equal(await l.receiptFor('unknown'), undefined);
  const rebuilt = await l.rebuildReceipts();
  assert.deepEqual(rebuilt, { head: finalHead, rebuilt: 3 });
  assert.equal((await readFile(join(l.root,'applied','.rebuilt-head'),'utf8')).trim(), finalHead);
  assert.deepEqual(JSON.parse(await readFile(cache(l,'legacy'))).memory_ids, ['new','old']);
  assert.equal((await readdir(join(l.root,'applied'))).length, 4);
});

test('competing CAS updates commit once, same-key first writes converge', async t => {
  const l = await repo(t);
  const other = await openLedger(l.root);
  const p = addProposal();
  const [a,b] = await Promise.all([l.apply(p),other.apply(p)]);
  assert.equal(a.commit,b.commit);
  const results = await Promise.allSettled([l.apply(mutate('UPDATE',a)),other.apply(mutate('UPDATE',b))]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.code, 'STALE_BASE');
});

test('UNDO receipt survives complete loss of applied/ and a restart at a later HEAD', async t => {
  const l = await repo(t);
  const a = await l.apply(addProposal());
  const b = await l.apply(mutate('SUPERSEDE', a));
  const p = undo(b);
  const u = await withAuthority(l, p);
  const later = await l.apply(addProposal());
  const receipt = await l.receiptFor(p.idempotency_key);
  const restarted = await openLedger(l.root);
  await rm(join(l.root, 'applied'), { recursive: true });
  assert.deepEqual(await restarted.receiptFor(p.idempotency_key), receipt);
  const replay = await restarted.apply(p);
  assert.equal(replay.commit, u.commit);
  assert.equal(replay.status, 'replayed');
  assert.equal(replay.redacted, true);
  assert.deepEqual(replay.memory, u.memory);
  assert.equal(replay.memories.find(m => m.memory_id === b.memory_id).redacted, true);
  assert.deepEqual(JSON.parse(await readFile(cache(l, p.idempotency_key))), receipt);
  await rm(join(l.root, 'applied'), { recursive: true });
  assert.deepEqual(await restarted.rebuildReceipts(), { rebuilt: 4, head: later.commit });
  assert.equal(await l.git.head(), later.commit);
});

test('a v1 SUPERSEDE disk receipt replays both original records', async t => {
  const l = await repo(t);
  const a = await l.apply(addProposal());
  const p = mutate('SUPERSEDE', a);
  const b = await l.apply(p);
  const receipt = await l.receiptFor(p.idempotency_key);
  const { memory_ids, ...v1 } = receipt;
  await writeFile(cache(l,p.idempotency_key), JSON.stringify(v1));
  assert.deepEqual(await l.receiptFor(p.idempotency_key), receipt);
  const replay = await l.apply(p);
  assert.deepEqual(replay.memory, b.memory);
  assert.equal(replay.commit, b.commit);
  assert.equal(replay.status, 'replayed');
  assert.equal(replay.memories.find(m => m.memory_id === a.memory_id).redacted, true);
});

test('retry after Git commits but before local files are published repairs the head outbox once', async t => {
  const l = await repo(t);
  const a = await l.apply(addProposal());
  const p = mutate('UPDATE', a);
  const b = await l.apply(p);
  const outbox = join(l.root, 'outbox', b.change_id + '.json');
  await rm(outbox);
  await rm(cache(l, p.idempotency_key));
  await writeFile(join(l.root, 'outbox', '.published-head'), a.commit);
  assert.equal((await l.apply(p)).commit, b.commit);
  assert.deepEqual(JSON.parse(await readFile(outbox)).memory_ids, [a.memory_id]);
  assert.equal((await readFile(join(l.root,'outbox','.published-head'), 'utf8')).trim(), b.commit);
  await l.ackOutbox(b.change_id);
  await rm(cache(l, p.idempotency_key));
  assert.equal((await l.apply(p)).status, 'replayed');
  await assert.rejects(readFile(outbox), {code: 'ENOENT'});
});

test('MERGE caps metadata unions, resolves conflicting slots and honors explicit empty overrides', async t => {
  const l = await repo(t);
  function fields(prefix) {
    const list = size => Array.from({ length: size }, (_, i) => prefix + i);
    return { slot_key: prefix, tags: list(20), entities: list(50), related_ids: list(20) };
  }
  const a = await l.apply(addProposal(fields('a')));
  const b = await l.apply(addProposal(fields('b')));
  const m = await l.apply(merge(a, b));
  assert.equal(m.memory.slot_key, null);
  assert.deepEqual(m.memory.tags, a.memory.tags);
  assert.deepEqual(m.memory.entities, a.memory.entities);
  assert.deepEqual(m.memory.related_ids, a.memory.related_ids);
  const c = await l.apply(addProposal({ tier: 'core', slot_key: 'unique' }));
  const cleared = await l.apply({ ...merge(m, c), tags: [], entities: [], related_ids: [], slot_key: null, tier: 'detail' });
  for (const key of ['tags', 'entities', 'related_ids']) assert.deepEqual(cleared.memory[key], []);
  assert.equal(cleared.memory.slot_key, null);
  assert.equal(cleared.memory.tier, 'detail');
});

test('MERGE preserves workspace, common type and metadata that happens to look like an ID', async t => {
  const l = await repo(t);
  const a = await l.apply(addProposal({ scope: 'project-a' }));
  const b = await l.apply(addProposal({ scope: 'project-a', tags: [a.memory_id], entities: [a.memory_id], related_ids: [a.memory_id] }));
  const other = await l.apply(addProposal({ scope: 'project-b' }));
  await assert.rejects(l.apply(merge(a, other)), conflict('SCOPE_MISMATCH'));
  await assert.rejects(l.apply({ ...merge(a,b), scope: 'global', authorization: ui }), conflict('SCOPE_ESCALATION'));
  const m = await l.apply({ ...merge(a,b), type: undefined });
  assert.equal(m.memory.scope, 'project-a');
  assert.equal(m.memory.type, 'preference');
  assert.deepEqual(m.memory.tags, [a.memory_id]);
  assert.deepEqual(m.memory.entities, [a.memory_id]);
  assert.deepEqual(m.memory.related_ids, []);
  const fact = await l.apply(addProposal({ scope: 'project-a', type: 'goal' }));
  assert.equal((await l.apply({ ...merge(m, fact), type: undefined })).memory.type, 'fact');
});

for (const op of ['UPDATE', 'SUPERSEDE']) {
  test(op + ' requires current evidence or authorization and explicit authority to broaden visibility', async t => {
    const l = await repo(t);
    const a = await withAuthority(l, addProposal({ source_refs: [], sensitivity: 'private', scope: 'project', authorization: ui, affect: 1 }));
    assert.ok(!Object.hasOwn(JSON.parse(await l.git.show(a.commit, 'records/' + a.memory_id + '.json')), 'affect'));
    await assert.rejects(l.apply(mutate(op, a, { source_refs: undefined })), schema.SchemaError);
    for (const denied of [{}, { actor: 'agent', authorization: ui }, { user_confirmed: false, authorization: ui },
      { authorization: { kind: 'auto-policy' } }, { authorization: { kind: 'bundle-restore' } }]) {
      await assert.rejects(l.apply(mutate(op, a, { ...denied, sensitivity: 'normal' })), conflict('SENSITIVITY_DOWNGRADE_FORBIDDEN'));
      await assert.rejects(l.apply(mutate(op, a, { ...denied, scope: 'global' })), conflict('SCOPE_ESCALATION'));
    }
    const withRefs = await l.apply(mutate(op, a, { affect: 'ignored' }));
    assert.equal(withRefs.memory.authorization, null);
    assert.equal(withRefs.memory.sensitivity, 'private');
    assert.ok(!Object.hasOwn(withRefs.memory, 'affect'));
    let r = await withAuthority(l, mutate(op, withRefs, { authorization: ui, source_refs: [], sensitivity: 'normal', scope: 'global' }),
      { allowScopeChange: true, allowDeclassify: true });
    assert.equal(r.memory.sensitivity, 'normal');
    assert.equal(r.memory.scope, 'global');
    const fresh = await withAuthority(l, addProposal({ sensitivity: 'private', scope: 'project', authorization: ui, source_refs: [] }));
    r = await withAuthority(l, mutate(op, fresh, { authorization: ui, source_refs: [] }));
    assert.deepEqual(r.memory.authorization, ui);
    r = await withAuthority(l, mutate(op, r, { authorization: { kind: 'explicit-turn' }, sensitivity: 'normal', scope: 'global' }),
      { allowScopeChange: true, allowDeclassify: true });
    assert.equal(r.memory.sensitivity, 'normal');
    assert.equal(r.memory.scope, 'global');
    assert.deepEqual((await l.getMemory(a.memory_id, { commit: a.commit })).authorization, ui);
  });
}

test('v1 format fence advances in the mutation commit, rolls back on failure and gates cached replay', async t => {
  const l = await repo(t);
  const p = addProposal();
  const initial = JSON.parse(await l.git.show('HEAD', 'manifest.json'));
  assert.equal(initial.format_version, 2);
  const v1 = new V1Ledger({ root: l.root, ownerId: l.ownerId });
  await assert.rejects(v1.open(), /format 2 is not supported by this ledger \(1\)/);
  const legacy = { ...initial, format_version: 1, schema_version: 1, lineage: 'keep' };
  const base = await commitJson(l, 'manifest.json', legacy);
  await v1.open();
  const old = await openLedger(l.root);
  assert.deepEqual(await old.listMemories(), []);
  const commit = old.git.commitPaths.bind(old.git);
  old.git.commitPaths = async () => { throw Error('simulated commit failure'); };
  await assert.rejects(old.apply(p), /not committed/);
  assert.deepEqual(JSON.parse(await readFile(join(l.root, 'manifest.json'))), legacy);
  assert.equal(await old.git.statusPorcelain(), '');
  old.git.commitPaths = commit;
  const a = await old.apply(p);
  assert.equal((await l.git.run(['rev-parse', a.commit + '^'])).trim(), base);
  assert.deepEqual(JSON.parse(await l.git.show(a.commit, 'manifest.json')), { ...legacy, format_version: 2, schema_version: 2 });
  await assert.rejects(v1.open(), /format 2 is not supported by this ledger \(1\)/);
  for (const invalid of [{ format_version: 3 }, { schema_version: 3 }, { format_version: 1.5 }, { format_version: 0 }]) {
    await commitJson(l, 'manifest.json', { ...initial, ...invalid });
    await assert.rejects(old.apply(p), unsupported);
    await assert.rejects(old.receiptFor(p.idempotency_key), unsupported);
  }
});

for (const hide of ['RETRACT', 'private', 'initial private', 'RETRACT itself', 'SUPERSEDE', 'scope change']) {
  test('ledger and adapter redact replay after ' + hide, async t => {
    const tmp = await tempDir();
    t.after(tmp.cleanup);
    const p = addProposal({ content: 'sensitive fixture', ...(hide === 'initial private' ? { sensitivity: 'private' } : {}) });
    let retry = p;
    const adapter = new GitLedgerAdapter({ dataDir: tmp.dir, ownerId: p.owner_id, indexPath: () => ':memory:',
      evidence: async () => ({ sourceRefs: p.source_refs, idempotencyKey: retry.idempotency_key }) });
    t.after(() => adapter.dispose());
    const body = { id: 'space' };
    const request = { content: p.content, category: 'fact', source: 'user' };
    const { ledger } = await adapter.space(body);
    const a = await ledger.apply(p);
    if (hide !== 'initial private') {
      const visible = await ledger.apply(mutate('UPDATE', a, { content: 'updated fixture' }));
      assert.equal((await ledger.apply(p)).memory.content, 'updated fixture');
      const transitions = {
        private: mutate('UPDATE', visible, { sensitivity: 'private' }),
        'scope change': mutate('UPDATE', visible, { scope: 'workspace-secret', content: 'restricted fixture' }),
        SUPERSEDE: mutate('SUPERSEDE', visible),
      };
      const transition = transitions[hide] ?? mutate('RETRACT', visible);
      await ledger.apply(transition);
      if (hide === 'RETRACT itself') retry = transition;
    }
    const replay = await ledger.apply(retry);
    const { memory_id, last_change_id, status, sensitivity, scope } = await ledger.getMemory(a.memory_id);
    const view = { memory_id, last_change_id, status, sensitivity, scope, redacted: true };
    assert.deepEqual(replay.memory, view);
    assert.deepEqual(replay.memories, [view]);
    for (const result of [replay, await adapter.remember(body, request)]) {
      assert.equal(result.redacted, true);
      assert.ok(!Object.hasOwn(result, 'content'));
      assert.ok(!JSON.stringify(result).includes('fixture'));
    }
  });
}

for (const recovery of ['restart', 'unrelated write', 'rebuild receipts']) {
  test('projection recovers unpublished RETRACT after ' + recovery, async t => {
    const l = await repo(t);
    const watermark = join(l.root, 'outbox', '.published-head');
    assert.equal((await readFile(watermark, 'utf8')).trim(), await l.git.head());
    const a = await l.apply(addProposal());
    const db = join(l.root, 'projection.sqlite');
    const initial = new ProjectionIndex(l, db);
    try {
      await initial.replay();
      assert.equal(initial.list().length, 1);
    } finally { initial.close(); }
    // Interrupt at publication: the Git commit exists and its row was never written.
    l.publishOutbox = async () => { throw Error('outbox unavailable'); };
    await assert.rejects(l.apply(mutate('RETRACT', a)), /outbox unavailable/);
    const retracted = await l.getMemory(a.memory_id);
    assert.equal(retracted.status, 'retracted');
    assert.equal((await readFile(watermark, 'utf8')).trim(), a.commit);
    await assert.rejects(readFile(join(l.root, 'outbox', retracted.last_change_id + '.json')), { code: 'ENOENT' });
    const restarted = await openLedger(l.root);
    const expected = [retracted.last_change_id];
    if (recovery === 'rebuild receipts') {
      await restarted.rebuildReceipts();
      assert.equal((await readFile(watermark, 'utf8')).trim(), a.commit);
    }
    if (recovery === 'unrelated write') expected.push((await restarted.apply(addProposal())).change_id);
    const index = new ProjectionIndex(restarted, db);
    try {
      assert.deepEqual(await index.replay(), expected);
      assert.ok(!index.list().some(row => row.memory_id === a.memory_id));
      assert.equal(index.get(a.memory_id).status, 'retracted');
      assert.deepEqual(await restarted.pendingOutbox(), []);
    } finally { index.close(); }
  });
}

test('receipt recovery ignores truncated, swapped, forged and unreachable cache entries and prunes orphans', async t => {
  const l = await repo(t);
  const p = addProposal();
  const a = await l.apply(p);
  const b = await l.apply(addProposal());
  const good = await l.receiptFor(p.idempotency_key);
  const dangling = (await l.git.run(['commit-tree', a.commit + '^{tree}', '-m', 'unreachable snapshot'])).trim();
  for (const bad of ['{', 'null', JSON.stringify({ ...good, commit: dangling }),
    JSON.stringify({ ...good, commit: b.commit }), JSON.stringify({ ...good, memory_ids: [b.memory_id] }),
    JSON.stringify({ ...good, commit: b.commit, change_id: b.change_id, memory_id: b.memory_id })]) {
    await writeFile(cache(l,p.idempotency_key), bad);
    assert.deepEqual(await l.receiptFor(p.idempotency_key), good);
    assert.equal((await l.apply(p)).memory_id, a.memory_id);
    assert.deepEqual(JSON.parse(await readFile(cache(l,p.idempotency_key))), good);
  }
  const obsolete = cache(l,'obsolete');
  await writeFile(obsolete, JSON.stringify(good));
  assert.equal(await l.receiptFor('obsolete'), undefined);
  await l.rebuildReceipts();
  await assert.rejects(readFile(obsolete), { code: 'ENOENT' });
});

test('change blobs outrank trailers and duplicate keys fail closed even on disk cache hits', async t => {
  const l = await repo(t);
  const p = addProposal();
  const a = await l.apply(p);
  const change = await l.getChange(a.change_id);
  const key = 'actual-key';
  const h = await commitChange(l, { ...change, change_id: 'second', idempotency_key: key }, [{ ...a.memory, last_change_id: 'second' }],
    'idempotency_key_sha256: ' + schema.sha256('wrong-key'));
  assert.equal((await l.receiptFor(key)).commit, h);
  await commitChange(l, { ...change, change_id: 'third' }, [{ ...a.memory, last_change_id: 'third' }]);
  for (const run of [() => l.receiptFor(p.idempotency_key), () => l.apply(p), () => l.rebuildReceipts()]) {
    await assert.rejects(run(), conflict('DUPLICATE_IDEMPOTENCY_KEY'));
  }
});

test('malformed same-owner change identities fail closed before publishing a row', async t => {
  for (const override of [{ change_id: 'different' }, { result_memory_id: 'bad id' },
    { affected_memory_ids: ['bad id'] }, { reverts_change_id: 'bad id' }]) {
    const l = await repo(t);
    const a = await l.apply(addProposal());
    await commitJson(l, 'changes/invalid.json', { ...await l.getChange(a.change_id), change_id: 'invalid', idempotency_key: 'bad', ...override });
    for (const run of [() => l.receiptFor('bad'), () => l.rebuildReceipts(), () => l.pendingOutbox()]) {
      await assert.rejects(run(), LedgerConflictError);
    }
    assert.deepEqual((await readdir(join(l.root,'outbox'))).filter(n => n.endsWith('.json')), [a.change_id + '.json']);
  }
});

test('listMemories rejects record identity and owner mismatches', async t => {
  const l = await repo(t);
  const a = await l.apply(addProposal());
  for (const field of ['memory_id', 'owner_id']) {
    await commitJson(l, 'records/' + a.memory_id + '.json', { ...a.memory, [field]: 'different' });
    await assert.rejects(l.listMemories(), LedgerConflictError);
  }
});

test('bootstrap refuses staged or untracked files, cleans failed init and requires a committed manifest', async t => {
  const tmp = await tempDir();
  t.after(tmp.cleanup);
  for (const root of [tmp.dir, join(tmp.dir, 'missing')]) {
    const unopened = new MemoryLedger({ root, ownerId: addProposal().owner_id });
    for (const run of [() => unopened.apply(addProposal()), () => unopened.rebuildReceipts()]) {
      await assert.rejects(run(), { name: 'LedgerConflictError', message: 'memory repository is not initialized; call open() first' });
    }
  }
  const git = new GitRepo(tmp.dir);
  await git.init();
  const l = new MemoryLedger({ root: tmp.dir, ownerId: addProposal().owner_id, git });
  for (const run of [() => l.apply(addProposal()), () => l.rebuildReceipts()]) await assert.rejects(run(), /not initialized/);
  await writeFile(join(tmp.dir,'unrelated'), 'preserve me');
  await git.run(['add','unrelated']);
  await assert.rejects(l.open(), /staged changes/);
  assert.equal((await git.run(['diff','--cached','--name-only'])).trim(), 'unrelated');
  await git.run(['rm','--cached','unrelated']);
  await assert.rejects(l.open(), LedgerConflictError);
  assert.equal(await readFile(join(tmp.dir,'unrelated'),'utf8'), 'preserve me');
  await rm(join(tmp.dir,'unrelated'));
  const commit = git.commitPaths.bind(git);
  git.commitPaths = async paths => { await git.run(['add','--',...paths]); throw Error('init failed'); };
  await assert.rejects(l.open(), /init failed/);
  assert.equal(await git.statusPorcelain(), '');
  git.commitPaths = commit;
  await l.open();
  const manifest = await readFile(join(l.root,'manifest.json'));
  await git.run(['rm','manifest.json']);
  await git.run(['commit','-m','remove manifest']);
  await writeFile(join(l.root,'manifest.json'), manifest);
  await assert.rejects(l.open(), { name: 'SchemaError', message: 'memory repository manifest is missing' });
});

test('quote hashes are scalar and numeric bounds apply at proposal validation', () => {
  assert.throws(() => schema.validateSourceRef({ ...ref(1), quote_sha256: ['a'.repeat(64)] }), schema.SchemaError);
  for (const fields of [{ confidence: null }, { importance: null }, { confidence: NaN }, { confidence: Infinity }, { confidence: -0.1 }, { confidence: 1.1 },
    { importance: 0 }, { importance: 6 }, { importance: 1.5 }]) assert.throws(() => schema.validateProposal(addProposal(fields)), schema.SchemaError);
});

test('inconsistent quotes or event types cannot be combined by UPDATE or MERGE', async t => {
  const l = await repo(t);
  const source = { ...ref(1), quote_sha256: 'a'.repeat(64) };
  const a = await l.apply(addProposal({ source_refs: [source] }));
  for (const changed of [{ quote_sha256: 'b'.repeat(64) }, { event_type: 'another' }]) {
    const refs = [{ ...source, ...changed }];
    const b = await l.apply(addProposal({ source_refs: refs }));
    for (const p of [mutate('UPDATE', a, { source_refs: refs }), merge(a,b), merge(b,a)]) {
      await assert.rejects(l.apply(p), { name: 'EvidenceConflictError' });
    }
    assert.equal(await l.git.head(), b.commit);
  }
});

test('UNDO rejects changes introduced by a multi-parent commit', async t => {
  const l = await repo(t);
  const base = await l.git.head();
  const a = await l.apply(addProposal());
  const side = (await l.git.run(['commit-tree', base + '^{tree}', '-p', base, '-m', 'side'])).trim();
  const merged = (await l.git.run(['commit-tree', a.commit + '^{tree}', '-p', base, '-p', side, '-m', 'merge'])).trim();
  await l.git.run(['update-ref','HEAD',merged,a.commit]);
  await writeFile(join(l.root,'outbox','.published-head'), merged);
  await assert.rejects(l.apply(undo(a)), conflict('UNDO_AMBIGUOUS_PARENT'));
});

test('expired writer cannot overwrite or roll back the successor’s working tree', async t => {
  const l = await repo(t);
  const a = await l.apply(addProposal());
  let clock = 1000;
  l.lock.now = () => clock;
  l.lock.ttlMs = 100;
  const winner = new RepoLock(l.root, { now: () => clock, ttlMs: 1000 });
  const path = join(l.root, 'records', a.memory_id + '.json');
  l.verifyEvidence = async () => {
    clock += 500;
    await winner.acquire();
    await writeFile(path, 'successor in progress');
    return { verified: true };
  };
  try {
    await assert.rejects(l.apply(mutate('UPDATE', a)), LedgerLockError);
    assert.equal(await readFile(path,'utf8'), 'successor in progress');
    assert.equal(await winner.isOwnedByMe(), true);
    assert.equal(await l.git.head(), a.commit);
  } finally { await winner.release(); }
});

test('an independent process commits while the first writer pauses after its pre-write heartbeat', async t => {
  const l = await repo(t);
  const a = await l.apply(addProposal());
  const heartbeat = l.lock.heartbeat.bind(l.lock);
  l.lock.heartbeat = async () => {
    l.lock.ttlMs = 300;
    return heartbeat();
  };
  const run = l.git.run.bind(l.git);
  let winner;
  l.git.run = async (args, options) => {
    if (args[0] === 'update-ref') {
      // The candidate commit already exists in isolation. The child waits for
      // the real lease to expire and publishes a competing update to the same ID.
      assert.equal(await l.git.statusPorcelain(), '');
      const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(writerScript()), l.root,
        l.ownerId, 'winner', 'child record', '0', '15000', a.memory_id, a.change_id], { timeout: 30000 });
      winner = JSON.parse(stdout);
    }
    return run(args, options);
  };
  const losing = mutate('UPDATE', a, { content: 'expired writer' });
  await assert.rejects(l.apply(losing), e => e.name === 'GitError' && /cannot lock ref/.test(e.stderr));
  assert.equal(winner.status, 'committed');
  assert.equal(await l.git.head(), winner.commit);
  assert.equal(await l.receiptFor(losing.idempotency_key), undefined);
  const path = 'records/' + a.memory_id + '.json';
  const bytes = await l.git.show(winner.commit, path);
  assert.equal(JSON.parse(bytes).content, 'child record');
  assert.equal(await readFile(join(l.root, path), 'utf8'), bytes);
  assert.equal(await l.git.statusPorcelain(), '');
  assert.deepEqual((await readdir(join(l.root, '.git'))).filter(p => p.startsWith('ledger-index-')), []);
});

test('release leaves an expired lease for its reclaimer', async t => {
  const tmp = await tempDir();
  t.after(tmp.cleanup);
  let clock = 1;
  const lock = new RepoLock(tmp.dir, { now: () => clock, ttlMs: 100 });
  const release = await lock.acquire();
  const before = await lock.readHolder();
  clock = before.expires_at;
  await release();
  assert.deepEqual(await lock.readHolder(), before);
  const successor = new RepoLock(tmp.dir, { now: () => clock });
  const finish = await successor.acquire();
  try { assert.notEqual((await successor.readHolder()).token, before.token); }
  finally { await finish(); }
});

test('a published Git commit skips shared index and worktree sync after lease loss', async t => {
  const l = await repo(t);
  const expectedHead = await l.git.head();
  const path = 'manifest.json';
  const before = await l.git.show(expectedHead, path);
  const after = schema.canonicalJson({ ...JSON.parse(before), marker: 'published' });
  const commit = await l.git.commitPaths([path], 'isolated publication', { expectedHead, files: [[path, after]],
    beforeSync: () => false });
  assert.equal(commit, await l.git.head());
  assert.equal(await l.git.show(commit, path), after);
  assert.equal(await l.git.run(['show', ':' + path]), before);
  assert.equal(await readFile(join(l.root, path), 'utf8'), before);
});

test('credentials are bound to an instance, operation, targets and one successful commit', async t => {
  const l = await repo(t);
  for (const options of [{}, { changeType: 'UPDATE' }, { changeType: 'UNDO' },
    { changeType: 'ADD', targetMemoryIds: ['extra'] }, { changeType: 'ADD', allowScopeChange: 'yes' }]) {
    assert.throws(() => l.issueAuthority({ kind: 'trusted-ui', ...options }), schema.SchemaError);
  }
  const peer = await openLedger(l.root);
  for (const kind of ['trusted-ui', 'bundle-restore']) {
    const proposal = addProposal({ source_refs: [], authorization: { kind } });
    const authority = l.issueAuthority({ kind, changeType: 'ADD' });
    await assert.rejects(l.apply(proposal), /source_ref|authority/);
    await assert.rejects(l.apply({ ...proposal, source_refs: [ref(1)] }), /authority/);
    await assert.rejects(l.apply(proposal, { authority: JSON.parse(JSON.stringify(authority)) }), /authority/);
    await assert.rejects(peer.apply(proposal, { authority }), /authority/);
    await assert.rejects(l.apply({ ...proposal, authorization: { kind, actor: 'agent' } }, { authority }), /conflicts/);
    await assert.rejects(l.apply(mutate('UPDATE', { memory_id: 'a', change_id: 'base' }, { authorization: { kind } }), { authority }), /operation and targets/);
    const attempts = await Promise.allSettled([l.apply(proposal, { authority }), l.apply(proposal, { authority })]);
    const committed = attempts[0].value;
    assert.equal(committed.status, 'committed');
    assert.match(attempts[1].reason.message, /consumed/);
    assert.deepEqual((await l.getChange(committed.change_id)).authorization, { kind, actor: 'user', issued_at: now });
  }
  const a = await l.apply(addProposal({ scope: 'project-a' }));
  const b = await l.apply(addProposal({ scope: 'project-a' }));
  const m = { ...merge(a,b), source_refs: [] };
  await assert.rejects(l.apply(m), /current source_refs/);
  await assert.rejects(withAuthority(l, m, { targetMemoryIds: [a.memory_id, 'other'] }), /operation and targets/);
  assert.equal((await withAuthority(l, m, { targetMemoryIds: [b.memory_id, a.memory_id] })).status, 'committed');
});

for (const op of ['UPDATE', 'SUPERSEDE']) {
  test(op + ' binds cross-workspace consent to the exact record', async t => {
    const l = await repo(t);
    const a = await l.apply(addProposal({ scope: 'project-a' }));
    const p = mutate(op, a, { scope: 'project-b', authorization: { kind: 'explicit-turn' } });
    await assert.rejects(l.apply(p), conflict('SCOPE_ESCALATION'));
    await assert.rejects(withAuthority(l, p, { allowScopeChange: true, targetMemoryIds: ['other'] }), /operation and targets/);
    for (const options of [{}, { allowScopeChange: true, actor: 'agent' }, { allowScopeChange: true, userConfirmed: false }]) {
      await assert.rejects(withAuthority(l, p, options), conflict('SCOPE_ESCALATION'));
    }
    assert.equal((await withAuthority(l, p, { allowScopeChange: true })).memory.scope, 'project-b');
  });
}

test('MERGE checks consent against all inputs including a secondary private target', async t => {
  const l = await repo(t);
  const a = await l.apply(addProposal({ scope: 'project-a' }));
  const b = await l.apply(addProposal({ scope: 'project-a', sensitivity: 'private' }));
  const p = { ...merge(a,b), scope: 'project-b', sensitivity: 'normal' };
  await assert.rejects(withAuthority(l, p, { allowScopeChange: true }), conflict('SENSITIVITY_DOWNGRADE_FORBIDDEN'));
  await assert.rejects(withAuthority(l, p, { allowDeclassify: true }), conflict('SCOPE_ESCALATION'));
  const result = await withAuthority(l, p, { allowScopeChange: true, allowDeclassify: true });
  assert.equal(result.memory.scope, 'project-b');
  assert.equal(result.memory.sensitivity, 'normal');
});

test('UNDO checks resurrection, declassification and audience on every restored record', async t => {
  const l = await repo(t);
  for (const [fields, op, options, code] of [
    [{ sensitivity: 'private' }, 'UPDATE', { allowDeclassify: true }, 'SENSITIVITY_DOWNGRADE_FORBIDDEN'],
    [{ scope: 'workspace-secret' }, 'UPDATE', { allowScopeChange: true }, 'SCOPE_ESCALATION'],
    [{}, 'RETRACT', {}, 'UNDO_AUTHORITY_REQUIRED'],
  ]) {
    const a = await l.apply(addProposal({ sensitivity: 'normal' }));
    const b = await l.apply(mutate(op, a, fields));
    const p = { ...undo(b), authorization: { kind: 'explicit-turn' } };
    await assert.rejects(l.apply(p), conflict(code));
    await assert.rejects(withAuthority(l, p, { ...options, targetChangeId: 'other' }), /operation and targets/);
    await assert.rejects(withAuthority(l, p, { ...options, userConfirmed: false }), conflict(code));
    if (op === 'UPDATE') await assert.rejects(withAuthority(l, p), conflict(code));
    const u = await withAuthority(l, p, { ...options, targetMemoryIds: undefined });
    assert.deepEqual(u.memory, { ...a.memory, last_change_id: u.change_id });
  }
});

test('ADD and SUPERSEDE normalize their own evidence and reject unsafe sequence numbers', async t => {
  const l = await repo(t);
  const a = await l.apply(addProposal());
  for (const proposal of [addProposal(), mutate('SUPERSEDE', a)]) {
    for (const seq of [-0, Number.MAX_SAFE_INTEGER + 1]) {
      await assert.rejects(l.apply({ ...proposal, source_refs: [ref(seq)] }), schema.SchemaError);
    }
    await assert.rejects(l.apply({ ...proposal, source_refs: [ref(1), { ...ref(1), event_type: 'different' }] }),
      { name: 'EvidenceConflictError' });
    await assert.rejects(l.apply({ ...proposal, source_refs: [] }), schema.SchemaError);
  }
  const replacement = await withAuthority(l, mutate('SUPERSEDE', a, { source_refs: [] }));
  assert.deepEqual(replacement.memory.source_refs, []);
});

test('publication recovers a commit even if Git throws immediately after update-ref', async t => {
  const l = await repo(t);
  const p = addProposal({ source_refs: [] });
  const authority = l.issueAuthority({ kind: 'trusted-ui', changeType: 'ADD' });
  const run = l.git.run.bind(l.git);
  l.git.run = async (args, options) => {
    const result = await run(args, options);
    if (args[0] === 'update-ref') throw Error('post-publication failure');
    return result;
  };
  const a = await l.apply(p, { authority });
  assert.equal(a.status, 'committed');
  assert.equal(a.commit, await l.git.head());
  assert.equal(await l.git.statusPorcelain(), '');
  assert.deepEqual(JSON.parse(await readFile(cache(l, p.idempotency_key))), (await l.pendingOutbox())[0]);
  for (const path of ['outbox/.published-head', 'applied/.rebuilt-head']) {
    assert.equal((await readFile(join(l.root, path), 'utf8')).trim(), a.commit);
  }
  await assert.rejects(l.apply(p, { authority }), /consumed/);
});

test('first v2 projection replay repairs a v1 RETRACT committed before outbox publication', async t => {
  const tmp = await tempDir();
  t.after(tmp.cleanup);
  const l = await new V1Ledger({ root: tmp.dir, ownerId: 'v1-owner' }).open();
  const active = { memory_id: 'v1-memory', last_change_id: 'v1-add', owner_id: l.ownerId, content: 'visible',
    layer: 'L1', type: 'fact', scope: 'global', source_kind: 'user-explicit', status: 'active', confidence: 1,
    tags: [], entities: [], importance: 3, source_refs: [ref(1)], valid_from: now, created_at: now, updated_at: now };
  const change = { owner_id: l.ownerId, target_memory_id: active.memory_id, result_memory_id: active.memory_id,
    change_id: 'v1-add', change_type: 'ADD', idempotency_key: 'v1-add' };
  const added = await commitChange(l, change, [active]);
  const db = join(l.root, 'projection.sqlite');
  const initial = new ProjectionIndex(l, db);
  try { initial.indexRecord(active, added); } finally { initial.close(); }
  await commitChange(l, { ...change, change_id: 'v1-retract', change_type: 'RETRACT', idempotency_key: 'v1-retract' },
    [{ ...active, status: 'retracted', last_change_id: 'v1-retract', valid_to: now }]);
  assert.deepEqual(await readdir(join(l.root, 'outbox')), []);
  const upgraded = await openLedger(tmp.dir, { ownerId: l.ownerId });
  const index = new ProjectionIndex(upgraded, db);
  try {
    assert.equal(index.count(), 1);
    assert.deepEqual(await index.replay(), ['v1-add', 'v1-retract']);
    assert.equal(index.get(active.memory_id).status, 'retracted');
    assert.equal(index.count(), 0);
    assert.deepEqual(await upgraded.pendingOutbox(), []);
  } finally { index.close(); }
});

test('a MERGE receipt cannot omit a changed record or misattribute its last change', async t => {
  for (const fault of ['omitted', 'wrong last_change_id']) {
    const l = await repo(t);
    const a = await l.apply(addProposal());
    const b = await l.apply(addProposal());
    const m = await l.apply(merge(a,b));
    const change = await l.getChange(m.change_id);
    const forged = { ...change, change_id: 'bad-merge', idempotency_key: 'bad-merge' };
    const records = m.memories.map(r => ({ ...r, last_change_id: forged.change_id }));
    if (fault === 'omitted') forged.affected_memory_ids = forged.affected_memory_ids.slice(1);
    else records[0].last_change_id = 'wrong';
    await commitChange(l, forged, records);
    await assert.rejects(l.pendingOutbox(), fault === 'omitted' ? /does not match commit diff/ : /does not identify its change/);
    await assert.rejects(readFile(l.outboxPath(forged.change_id)), { code: 'ENOENT' });
  }
});

test('list and UNDO reject every malformed records path in the Git tree and diff', async t => {
  const l = await repo(t);
  const a = await l.apply(addProposal());
  const id = 'bad path';
  const change = { ...await l.getChange(a.change_id), change_id: 'malformed', idempotency_key: 'malformed' };
  await commitChange(l, change, [{ ...a.memory, memory_id: id, last_change_id: change.change_id }]);
  const check = error => error instanceof LedgerConflictError && error.details.path === 'records/bad path.json';
  await assert.rejects(l.listMemories(), check);
  await assert.rejects(l.apply({ ...undo(a), target_change_id: change.change_id }), check);
});

test('lease refresh publishes complete owner records to concurrent readers', async t => {
  const tmp = await tempDir();
  t.after(tmp.cleanup);
  const lock = new RepoLock(tmp.dir);
  const release = await lock.acquire();
  try {
    const token = (await lock.readHolder()).token;
    await Promise.all([
      (async () => { for (let i = 0; i < 30; i++) await lock.heartbeat(); })(),
      (async () => { for (let i = 0; i < 120; i++) assert.equal((await lock.readHolder()).token, token); })(),
    ]);
  } finally { await release(); }
});
