import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, appendFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { CharacterStore, journalRow } from './packages/character-core/src/store.js';
const options = { lock: { ttlMs: 100, timeoutMs: 5000, pollMs: 1 } };
async function fresh(t) {
  const root = await mkdtemp(join(tmpdir(), 's3-lock-check-'));
  const store = new CharacterStore(root, options);
  t.after(async () => { await store.close(); await rm(root, { recursive: true, force: true }); });
  await store.initialize({ bornName: 'Synthetic' }, () => {});
  return {root,store};
}
async function append(store,key) {
  return store.withStore(async (cache,lock) => {
    const row = journalRow({ idempotency_key: key, kind: 'storage-fixture' }, cache.events.length + 1, cache.events.at(-1)?.hash ?? cache.root.birth_hash, cache.root.birth_hash);
    await store.append(cache,lock,[row]);
    return row;
  });
}
function run(script,args) {
  const child = spawn(process.execPath,['--input-type=module','-e',script,...args],{stdio:['ignore','ignore','inherit']});
  return new Promise((resolve,reject) => {child.on('error',reject);child.on('exit',code=>resolve(code));});
}
const storeURL = new URL('./packages/character-core/src/store.js',import.meta.url).href;
const lockURL = new URL('./packages/provider-git-ledger/src/lock.js',import.meta.url).href;

test('original S3 store with hardened lock: one identity, two real child processes, 200 durable journal rows, cold reopen', async t => {
  const {root,store} = await fresh(t);
  const identity = await store.readSidecar('identity.json');
  const script = `import { CharacterStore,journalRow } from ${JSON.stringify(storeURL)};
    const [root,id]=process.argv.slice(1);
    const store=new CharacterStore(root,{lock:{ttlMs:100,timeoutMs:5000,pollMs:1}});
    await store.initialize({},()=>{});
    for(let i=0;i<100;i++) await store.withStore(async(cache,lock)=>{
      const row=journalRow({idempotency_key:id+':'+i,kind:'storage-fixture'},cache.events.length+1,cache.events.at(-1)?.hash??cache.root.birth_hash,cache.root.birth_hash);
      await store.append(cache,lock,[row]);
    });
    await store.close();`;
  const workers = await Promise.allSettled([run(script,[root,'A']),run(script,[root,'B'])]);
  assert.deepEqual(workers,[{status:'fulfilled',value:0},{status:'fulfilled',value:0}]);
  await store.close();
  const reopened = new CharacterStore(root,options);
  const current = await reopened.initialize({},()=>{});
  assert.deepEqual(current,identity);
  await reopened.withStore(cache=>{
    assert.equal(cache.events.length,200);
    assert.equal(cache.byKey.size,200);
    assert.equal(cache.byId.size,200);
    for(let i=0;i<200;i++) assert.equal(cache.events[i].seq,i+1);
  });
  await reopened.close();
  assert.ok((await readdir(root)).includes('.ledger-lock.sqlite'));
});

test('original S3 store with hardened lock: crashed owner and torn tail recover, complete corruption is refused', async t => {
  const {root,store} = await fresh(t);
  const row = await append(store,'first');
  const journal = join(root,'journal.jsonl');
  const good = await readFile(journal);
  const script = `import { RepoLock } from ${JSON.stringify(lockURL)};import { appendFile } from 'node:fs/promises';import {join} from 'node:path';
    const root=process.argv[1];await new RepoLock(root,{ttlMs:100}).acquire();await appendFile(join(root,'journal.jsonl'),'torn partial');process.exit(23);`;
  assert.equal(await run(script,[root]),23);
  assert.ok((await readFile(journal)).length>good.length);
  const reopened=new CharacterStore(root,options);
  await reopened.initialize({},()=>{});
  assert.deepEqual(await readFile(journal),good);
  const second=await append(reopened,'second');
  assert.equal(second.prev_hash,row.hash);
  assert.equal(second.seq,2);
  await reopened.close();
  await appendFile(journal,'{"corrupt":true}\n');
  const damaged=await readFile(journal);
  const refused=new CharacterStore(root,options);
  await assert.rejects(refused.initialize({},()=>{}),/journal corrupt at line 3/);
  assert.deepEqual(await readFile(journal),damaged);
  await refused.close();
});

test('original S3 store with hardened lock: archive is a verified read-only copy, not another active role', async t => {
  const {root,store} = await fresh(t);
  await append(store,'first');
  const destination=root+'-archive';
  t.after(()=>rm(destination,{recursive:true,force:true}));
  const manifest=await store.createArchive(destination);
  assert.equal(manifest.seq,1);
  assert.deepEqual(await store.checkImport(destination),{status:'identical',shared_seq:1});
  await append(store,'second');
  assert.deepEqual(await store.checkImport(destination),{status:'older-backup',shared_seq:1});
  const archived=new CharacterStore(destination,options);
  await assert.rejects(archived.initialize({},()=>{}),/archive is read-only/);
  await store.close();
});
