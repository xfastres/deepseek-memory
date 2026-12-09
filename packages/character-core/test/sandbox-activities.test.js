import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, cp, rm, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CharacterCore } from '../src/index.js';
import { add, candidate, control, repository, turn } from '../fixtures/synthetic.js';
const child = promisify(execFile);
const runner = fileURLToPath(new URL('../bin/sandbox-activity.mjs', import.meta.url));
const rootDir = fileURLToPath(new URL('../../..', import.meta.url));
const now = () => new Date().toISOString();
const today = () => now().slice(0,10);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const open = directory => CharacterCore.open(directory, { enableSandboxActivities: true });
async function setup(t) {
  const { core, path } = await repository(t, { enableSandboxActivities: true });
  const api = core.sandboxActivities('A');
  const time = now();
  const source = await add(core, 'Night sky discussion', { time }, { tags: ['Astronomy'] });
  return { core, path, api, source, time };
}
test('S3 sandbox: interest → owner grant → real bundled read → diary → restart → withdrawal', async t => {
  const { core, path, api, source, time } = await setup(t);
  const identity = await core.identity();
  const et = turn('We talked about our astronomy diagram', {time});
  await core.appendOwnerEvent(et, candidate(et, 'appraisal', { episode_id: source,
    emotions: [{label:'好奇',valence_tier:0, arousal_tier:2,cause_text:'Our synthetic astronomy diagram',cause_kind:'event'}] }), 'sky-mood');
  const p = await api.schedule(source);
  assert.equal(p.topic, 'astronomy');
  assert.equal(p.status, 'planned');
  assert.equal((await api.schedule(source)).id,p.id);
  assert.equal(await api.readDiary(today()), null);
  const diary = await api.writeDiary(today());
  assert.equal(diary.plans.length,1); assert.equal(diary.receipts.length,0);
  assert.ok(diary.recorded_experiences.some(e=>e.id===source));
  assert.ok(diary.simulated_feelings.some(e=>e.cause===source));
  assert.ok(diary.inferences.some(e=>e.plan===p.id));
  await assert.rejects(api.run(p.id), /permission/);
  await api.control(p.id, 'grant');
  await api.control(p.id, 'pause');
  await assert.rejects(api.run(p.id), /paused/);
  await api.control(p.id, 'resume');
  await assert.rejects(api.run(p.id), /permission/);
  await api.control(p.id, 'grant');
  const run=await child(process.execPath, [runner,path,'A','run',p.id]);
  const receipt=JSON.parse(run.stdout);
  const bytes=await readFile(new URL('../reading/astronomy.txt',import.meta.url));
  assert.equal(receipt.sha256,sha(bytes)); assert.equal(receipt.bytes,bytes.length);
  assert.equal(receipt.tool,'bundled-reading-only');
  await core.close();
  const resumed=await open(path);
  const later=resumed.sandboxActivities('A');
  assert.deepEqual(await resumed.identity(),identity);
  assert.deepEqual(await later.run(p.id),receipt); // idempotent receipt, no second published effect
  const after=await later.readDiary(today());
  assert.equal(after.plans.length,0); assert.equal(after.receipts.length,1);
  assert.equal(after.receipts[0].sha256,receipt.sha256);
  assert.notEqual(after.revision,diary.revision);
  const hostDiary = (await resumed.readVisibleDiaries({workspaceId:'A',routeView:'local'}))[0];
  assert.equal(hostDiary.completed_activities.length,1);
  assert.equal(hostDiary.completed_activities[0].id,receipt.id);
  assert.equal(hostDiary.completed_activities[0].kind,'receipt-backed');
  assert.ok(!JSON.stringify(hostDiary).includes(receipt.sha256));
  assert.deepEqual(await resumed.readVisibleDiaries({workspaceId:'A',routeView:'remote'}),[]);
  assert.equal((await resumed.recall('Night sky',{workspaceId:'A'})).some(x=>x.id===source),true);
  await control(resumed,'withdraw-original',source,'retract',null,{time:now()});
  assert.deepEqual(await later.list(),[]); await assert.rejects(later.run(p.id),/unavailable/);
  const scrubbed=await later.readDiary(today());
  const hostScrubbed=(await resumed.readVisibleDiaries({workspaceId:'A',routeView:'local'}))[0];
  assert.deepEqual(hostScrubbed.completed_activities,[]);
  assert.ok(!hostScrubbed.source_event_ids.includes(source));
  for(const k of ['recorded_experiences','simulated_feelings','inferences','plans','receipts']) assert.deepEqual(scrubbed[k],[]);
  assert.equal((await resumed.recall('Night sky',{workspaceId:'A'})).length,0);
  assert.ok(!JSON.stringify(await resumed.exportDossier({workspaceId:'A'})).includes(receipt.sha256));
  await resumed.close();
  const raw=(await readFile(join(path,'journal.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(raw.filter(r=>r.type==='sandbox_activity' && r.payload.op==='receipt').length,1);
  assert.ok(raw.filter(r=>r.type.startsWith('sandbox_')).every(r=>r.sensitivity==='local_only'));
});
test('closed by default, unsupported interests, scope separation, cancellation and no phantom effect',async t=>{
  const {core,path,api,source}=await setup(t);
  const off=await CharacterCore.open(path);
  assert.throws(()=>off.sandboxActivities('A'),/disabled/); await off.close();
  const generic=await add(core,'Other topic',{time:now()},{tags:['embroidery']});
  assert.equal(await api.schedule(generic),null);
  await assert.rejects(core.sandboxActivities('B').schedule(source), /unavailable/);
  const p=await api.schedule(source); await api.control(p.id,'grant'); await api.control(p.id,'cancel');
  await assert.rejects(api.control(p.id,'grant'),/cancelled/); await assert.rejects(api.run(p.id),/cancelled/);
  assert.equal((await api.writeDiary(today())).receipts.length,0);
});
test('two independent workers publish one receipt from one permission',async t=>{
  const {path,api,source}=await setup(t);const p=await api.schedule(source);await api.control(p.id,'grant');
  const results=await Promise.all(Array.from({length:2},()=>child(process.execPath,[runner,path,'A','run',p.id])));
  assert.deepEqual(JSON.parse(results[0].stdout),JSON.parse(results[1].stdout));
  const rows=(await readFile(join(path,'journal.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(rows.filter(r=>r.type==='sandbox_activity'&&r.payload.op==='receipt').length,1);
});
test('real ENOENT produces failure, no invented receipt; restart and regrant permits recovery',async t=>{
  const {path, api,source}=await setup(t);const p=await api.schedule(source);await api.control(p.id,'grant');
  const copy=await mkdtemp(join(tmpdir(),'s3-reader-build-')); t.after(()=>rm(copy,{recursive:true,force:true}));
  for(const dir of ['character-core','memory-engine','provider-git-ledger']){
    await cp(join(rootDir,'packages',dir),join(copy,'packages',dir),{recursive:true});
  }
  await unlink(join(copy,'packages','character-core','reading','astronomy.txt'));
  const failed=await child(process.execPath,[join(copy,'packages','character-core','bin','sandbox-activity.mjs'),path,'A','run',p.id])
    .then(()=>false,e=>e.code!==0); assert.equal(failed,true);
  assert.equal((await api.list())[0].status,'failed'); assert.equal((await api.writeDiary(today())).receipts.length,0);
  await api.control(p.id,'retry'); await assert.rejects(api.run(p.id),/permission/); await api.control(p.id,'grant');
  assert.match((await api.run(p.id)).sha256,/^[0-9a-f]{64}$/);
});
test('process death after actual read consumes grant; reopen cannot invent a receipt or auto-replay',async t=>{
  const {path,api,source}=await setup(t); const p=await api.schedule();assert.equal(p.source,source);await api.control(p.id,'grant');
  const fixture=fileURLToPath(new URL('../fixtures/sandbox-reader-crash.mjs',import.meta.url));
  await assert.rejects(child(process.execPath,['--import',pathToFileURL(fixture).href,runner,path,'A','run',p.id]), e=>e.code===23);
  assert.equal((await api.list())[0].status,'indeterminate');
  await assert.rejects(api.run(p.id),/indeterminate/); await assert.rejects(api.control(p.id,'grant'),/indeterminate/);
  assert.equal((await api.writeDiary(today())).receipts.length,0);
  await api.control(p.id,'retry'); await assert.rejects(api.run(p.id),/permission/); await api.control(p.id,'grant');
  assert.equal((await api.run(p.id)).bytes,158);
});
test('unavailable terminal control never resurrects a prior grant; unrelated diary origins survive',async t=>{
  const {core,path,api,source}=await setup(t);
  const other=await add(core,'Unrelated local discussion',{time:now()},{tags:['Nature']});
  const p=await api.schedule(source); await api.control(p.id,'grant'); await api.control(p.id,'revoke');
  const raw=(await readFile(join(path,'journal.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  const terminal=raw.find(r=>r.type==='sandbox_activity'&&r.payload.op==='revoke');
  await control(core,'withdraw-revoke',terminal.event_id,'retract',null,{sensitivity:'local_only',time:now()});
  assert.deepEqual(await api.list(),[]); await assert.rejects(api.run(p.id),/unavailable/);
  await api.writeDiary(today());
  await control(core,'withdraw-origin',source,'retract',null,{time:now()});
  const diary=await api.readDiary(today());
  assert.deepEqual(diary.recorded_experiences.map(e=>e.id),[other]); assert.deepEqual(diary.receipts,[]);
  assert.deepEqual(diary.inferences,[]); assert.deepEqual(diary.plans,[]);
});
test('a new L1 watermark after RETRACT and UNDO restores the source but not a prior single-use grant',async t=>{
  const {core,api}=await setup(t);
  const A='a'.repeat(40),B='b'.repeat(40),C='c'.repeat(40);
  const sync=(from_head,head,changes)=>core.reconcileL1({from_head,head,changes,l1_sync_status:'synced'});
  await sync(null,A,[]);
  const source=await add(core,'SQLite fixture',{time:now()},{tags:['sqlite']},{facts:['synthetic_fact']});
  const p=await api.schedule(source);await api.control(p.id,'grant');
  await sync(A,B,[{l1_change_id:'stop',op:'RETRACT',affected_memory_ids:['synthetic_fact'],commit_sha:B}]);
  assert.deepEqual(await api.list(),[]);await assert.rejects(api.run(p.id),/unavailable/);
  await sync(B,C,[{l1_change_id:'undo',op:'UNDO',affected_memory_ids:['synthetic_fact'],undo_change_id:'stop',commit_sha:C}]);
  assert.equal((await api.list())[0].authorized,false);
  await assert.rejects(api.run(p.id),/permission/);
  await api.control(p.id,'grant');assert.equal((await api.run(p.id)).bytes,174);
});
test('host-only records cannot enter through ordinary candidate APIs or leave through remote surfaces',async t=>{
  const {core,api,source}=await setup(t);
  const input=turn('Synthetic input for schema checks',{time:now()});
  const {validateCandidate}=await import('../src/extractor-validator.js');
  for(const type of ['sandbox_activity','sandbox_diary']){
    const row=candidate(input,type,{});
    assert.throws(()=>validateCandidate(row,input));
    await assert.rejects(core.appendOwnerEvent(input,row,'arbitrary-row'));
  }
  const p=await api.schedule(source);await api.control(p.id,'grant');const receipt=await api.run(p.id);await api.writeDiary(today());
  const out=JSON.stringify([await core.compile('astronomy',{workspaceId:'A'}),await core.exportDossier({workspaceId:'A'})]);
  assert.ok(!out.includes(receipt.sha256) && !out.includes(p.id) && !out.includes('bundled-reading-only'));
});
