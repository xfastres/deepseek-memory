import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { add, control, repository } from '../fixtures/synthetic.js';
import { calendarDay, nextCalendarDay } from '../src/diary-workbench.js';

const stamp = s => s + ':00.000Z';
const today = stamp('2026-03-25T12:00');
const zone = 'Asia/Shanghai';
const local = { workspaceId: 'A', routeView: 'local', now: today, timeZone: zone };

test('calendar dates follow the role zone, including a 23-hour calendar day', () => {
  assert.equal(calendarDay(stamp('2026-03-05T15:59'), zone), '2026-03-05');
  assert.equal(calendarDay(stamp('2026-03-05T16:01'), zone), '2026-03-06');
  assert.equal(calendarDay(stamp('2026-03-09T03:59'), 'America/New_York'), '2026-03-08');
  assert.equal(calendarDay(stamp('2026-03-09T04:00'), 'America/New_York'), '2026-03-09');
  assert.equal(nextCalendarDay('2024-02-28'), '2024-02-29');
  assert.throws(() => calendarDay(today, 'Nowhere/Nowhere'));
});

test('durable bounded date recovery, Shanghai boundary, idempotency, archive past 14 and live withdrawal', async t => {
  const {core, path} = await repository(t, { bornName: 'Atlas' });
  const init = stamp('2026-03-01T13:00');
  const run = (now, maxDays = 6) => core.reconcileDailyDiary('A', { timeZone: zone, now, maxDays });
  assert.equal((await run(init)).created, 0);
  const before = await add(core, 'Old maps', {time:stamp('2026-03-05T15:59')}, {}, {source_kind:'user_stated'});
  await add(core, 'New maps', {time:stamp('2026-03-05T16:01')}, {}, {source_kind:'user_stated'});
  await add(core, 'Private maps', {time:stamp('2026-03-05T16:02'),sensitivity:'private'});
  await add(core, 'Other workspace', {time:stamp('2026-03-05T16:03'),workspaceId:'B'});
  for (let d=9; d<=24; d++) {
    if (d===11) continue;
    const stampDay='2026-03-'+String(d).padStart(2,'0');
    await add(core,'Activity on '+stampDay,{time:stamp(stampDay+'T12:00')});
  }
  for (let i=0; i<4; i++) assert.equal((await run(today)).created, 6);
  assert.equal((await run(today)).created, 0);
  let page = await core.readDiaryWorkbench({...local,limit:14,day:'2026-03-05'});
  assert.equal(page.character.name, 'Atlas');
  assert.equal(page.today, '2026-03-25', 'today follows the persisted workspace calendar zone');
  const identity = await core.identity();
  assert.deepEqual(page.character.values, identity.constitution.values);
  assert.deepEqual(page.character.voiceGuides, identity.constitution.voice_guides);
  assert.ok(Array.isArray(page.character.personalityChanges));
  assert.equal(page.archive.days.length, 14);
  assert.equal(page.archive.days[0].day, '2026-03-24');
  assert.match(page.diary.paragraphs.join(' '), /Old maps/);
  assert.doesNotMatch(page.diary.paragraphs.join(' '), /New maps/);
  assert.equal(page.diary.backfilled, true);
  assert.equal(page.diary.recordedAt, today);
  assert.ok(page.diary.sources.some(x=>x.id===before));
  const after = await core.readDiaryWorkbench({...local,before:page.archive.nextBefore,day:'2026-03-06'});
  assert.equal(after.archive.days.length, 3);
  assert.equal(after.archive.nextBefore, null);
  assert.equal(after.archive.days.at(-1).day,'2026-03-05');
  assert.match(after.diary.paragraphs.join(' '), /New maps/);
  assert.doesNotMatch(JSON.stringify(after), /Private maps|Other workspace/);
  const quiet = await core.readDiaryWorkbench({...local,day:'2026-03-07'});
  assert.equal(quiet.diary,null);
  assert.ok(!quiet.archive.days.some(row=>row.day==='2026-03-07'));
  await control(core, 'withdraw-maps', before, 'retract', null, {time:stamp('2026-03-25T11:00')});
  page = await core.readDiaryWorkbench({...local,day:'2026-03-05'});
  assert.doesNotMatch(JSON.stringify(page), /Old maps/);
  assert.equal(page.diary,null);
  assert.deepEqual(await core.readVisibleDiaries(local), [], 'reading-archive backfill must not enter prompts');
  await assert.rejects(() => core.readDiaryWorkbench({...local,routeView:'remote'}));
  await assert.rejects(() => core.readDiaryWorkbench({...local,day:'2026-02-31'}));
  await assert.rejects(() => core.readDiaryWorkbench({...local,limit:10000}));
  const history = (await readFile(join(path,'journal.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(history.filter(row=>row.type==='sandbox_diary').length,24);
  assert.ok(!history.filter(row=>row.type==='sandbox_diary').some(row=>JSON.stringify(row.payload).includes('maps')), 'no persisted duplicate prose or raw experience');
});

test('an archive date is not proof of experience; correction changes reading without retaining old prose', async t => {
  const {core,path} = await repository(t, {bornAt:stamp('2026-03-01T00:00')});
  const id = await add(core,'old assumption',{time:stamp('2026-03-08T10:00')},{},{source_kind:'user_stated'});
  await core.reconcileDailyDiary('A',{day:'2026-03-08',now:stamp('2026-03-08T12:00'),timeZone:zone});
  const before=await core.readDiaryWorkbench({...local,day:'2026-03-08'});
  const marker = JSON.parse((await readFile(join(path,'journal.jsonl'),'utf8')).trim().split('\n').at(-1));
  const {turn,candidate,episode}=await import('../fixtures/synthetic.js');
  const correction=turn('correct account',{time:stamp('2026-03-09T12:00')});
  await core.appendOwnerEvent(correction,candidate(correction,'correction_episode',{
    target_event_id:id,what_was_wrong:'old assumption',corrected_understanding:'correct account',
  },{source_kind:'user_corrected'}),'actual-correction');
  await core.reconcileDailyDiary('A',{day:'2026-03-09',now:stamp('2026-03-09T13:00'),timeZone:zone});
  const after=await core.readDiaryWorkbench({...local,day:'2026-03-08'});
  const corrected=await core.readDiaryWorkbench({...local,day:'2026-03-09'});
  assert.match(before.diary.paragraphs.join(' '),/old assumption/);
  assert.equal(after.diary,null);
  assert.ok(!after.archive.days.some(row=>row.day==='2026-03-08'));
  assert.doesNotMatch(JSON.stringify(after),/old assumption/);
  assert.match(corrected.diary.paragraphs.join(' '),/correct account/);
  assert.equal(corrected.experiences[0].kind,'user_corrected');
  const input=turn('a synthetic note',{time:stamp('2026-03-12T12:00'),sensitivity:'local_only'});
  await assert.rejects(core.appendOwnerEvent(input,{...episode(input,'a synthetic note'),depends_on:[marker.event_id]},'unfounded-episode'),
    /diary.*evidence/);
});

test('two OS processes recover the same days once, a denied tick admits nothing, and restart retries', async t => {
  const {core,path}=await repository(t);
  const opts={timeZone:'UTC',now:stamp('2026-03-01T12:00')};
  await core.reconcileDailyDiary('A',opts);
  const later={...opts,now:stamp('2026-03-05T12:00')};
  const file=join(path,'journal.jsonl');
  const baseline=await readFile(file,'utf8');
  assert.equal((await core.reconcileDailyDiary('A',{...later,authorize:()=>false})).authorized,false);
  assert.equal(await readFile(file,'utf8'),baseline);
  // Fail before admission. A later fresh process can complete the same missing days.
  await assert.rejects(core.reconcileDailyDiary('A',{...later,authorize:()=>{throw new Error('interrupted before write');}}));
  assert.equal(await readFile(file,'utf8'),baseline);
  const {execFile}=await import('node:child_process');
  const {promisify}=await import('node:util');
  const run=promisify(execFile), coreUrl=new URL('../src/index.js',import.meta.url).href;
  const code=`import {CharacterCore} from ${JSON.stringify(coreUrl)}; const c=await CharacterCore.open(process.argv[1],{requireExisting:true}); try {console.log((await c.reconcileDailyDiary('A',JSON.parse(process.argv[2]))).created)} finally{await c.close()}`;
  const counts=await Promise.all([1,2].map(()=>run(process.execPath,['--input-type=module','-e',code,path,JSON.stringify(later)])));
  assert.equal(counts.reduce((sum,p)=>sum+Number(p.stdout),0),4);
  assert.equal((await core.reconcileDailyDiary('A',later)).created,0);
  const history=(await readFile(file,'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(history.filter(row=>row.type==='sandbox_diary').length,4);
  assert.deepEqual((await core.readDiaryWorkbench({...local,timeZone:'UTC'})).archive.days,[]);
  assert.deepEqual(await core.readVisibleDiaries(local),[]);
  await assert.rejects(core.reconcileDailyDiary('A',{...later,timeZone:'America/New_York'}),/timezone changed/);
});

// Run in fresh OS processes so the test covers restart/travel and never alters another
// test's timezone. Inputs are synthetic and each invocation opens the real S3 journal.
async function inHostZone(path, tz, method, ...args) {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const coreUrl = new URL('../src/index.js', import.meta.url).href;
  const code = `import {CharacterCore} from ${JSON.stringify(coreUrl)};
    const [path,method,args]=process.argv.slice(1);
    const core=await CharacterCore.open(path,{requireExisting:true});
    try { console.log(JSON.stringify(await core[method](...JSON.parse(args)))); } finally { await core.close(); }`;
  const { stdout } = await promisify(execFile)(process.execPath,
    ['--input-type=module', '-e', code, path, method, JSON.stringify(args)], { env: { ...process.env, TZ: tz } });
  return JSON.parse(stdout);
}

test('implicit calendar follows the OS only until first enrollment; read, denied tick and travel cannot move history', async t => {
  const { core, path } = await repository(t);
  const file=join(path,'journal.jsonl'), at=stamp('2026-03-05T16:01'), later=stamp('2026-03-06T17:00');
  const id=await add(core, 'Atlas reading', {time:at}, {significance_tier:4,significance_basis:'user_marked'}, {source_kind:'user_stated'});
  const before=await readFile(file,'utf8');
  const read=(host,workspaceId='A')=>inHostZone(path,host,'readDiaryWorkbench',{workspaceId,routeView:'local',now:later});
  assert.deepEqual((await read('America/New_York')).archive.days, []);
  assert.equal((await core.reconcileDailyDiary('A',{now:at,authorize:()=>false})).authorized,false);
  assert.equal(await readFile(file,'utf8'),before, 'neither read nor rejected work may enroll a workspace');
  await inHostZone(path,zone,'reconcileDailyDiary','A',{now:at});
  const saved=await readFile(file,'utf8');
  const enrolled=JSON.parse(saved.trim().split('\n').at(-1));
  assert.deepEqual(enrolled.payload,{day:'2026-03-06',zone});
  await inHostZone(path,'America/New_York','reconcileDailyDiary','A',{now:later});
  assert.ok((await readFile(file,'utf8')).startsWith(saved));
  const page=await read('America/New_York');
  assert.deepEqual(page.archive.days.map(x=>[x.day,x.zone]),[['2026-03-06',zone]]);
  assert.equal(page.experiences.find(x=>x.id===id).day,'2026-03-06');
  assert.equal(page.diary.linkedExperiences[0].day,'2026-03-06');
  const fromOtherWorkspace=await read('America/New_York','B');
  assert.deepEqual(fromOtherWorkspace.archive.days,[]);
  assert.deepEqual(fromOtherWorkspace.experiences,[]);
  await inHostZone(path,'America/New_York','reconcileDailyDiary','B',{now:at});
  assert.equal(JSON.parse((await readFile(file,'utf8')).trim().split('\n').at(-1)).payload.zone,'America/New_York');
});

test('pre-calendar UTC marker pins future turn and tick, including delayed receipt and explicit mismatch', async t => {
  const { core, path } = await repository(t);
  const file=join(path,'journal.jsonl');
  await core.writeDailyDiary('A','2026-03-01'); // legacy UTC-only writer; no calendar enrollment
  const legacy=await readFile(file,'utf8');
  const turnAt=stamp('2026-03-05T16:01'), now=stamp('2026-03-07T12:00');
  await inHostZone(path,zone,'reconcileDailyDiary','A',{now,turnAt});
  let raw=await readFile(file,'utf8');
  assert.ok(raw.startsWith(legacy));
  const markers=raw.trim().split('\n').map(JSON.parse).filter(r=>r.type==='sandbox_diary');
  assert.deepEqual(markers.map(r=>r.payload),[{day:'2026-03-01',zone:'UTC'},{day:'2026-03-05',zone:'UTC'}]);
  await assert.rejects(core.reconcileDailyDiary('A',{now,timeZone:zone}),/timezone changed/);
  assert.equal(await readFile(file,'utf8'),raw);
  await inHostZone(path,zone,'reconcileDailyDiary','A',{now});
  raw=await readFile(file,'utf8');
  assert.deepEqual(JSON.parse(raw.trim().split('\n').at(-1)).payload,{day:'2026-03-07',zone:'UTC'});
  await assert.rejects(core.reconcileDailyDiary('A',{now,timeZone:'Nowhere/No_Zone'}));
  assert.equal(await readFile(file,'utf8'),raw);
});

test('turn instants choose local midnight under the same lock as the day marker; future days do not enroll', async t => {
  const {core,path}=await repository(t);
  const file=join(path,'journal.jsonl'), now=stamp('2026-03-05T16:05');
  const write=(turnAt,extra={})=>inHostZone(path,zone,'reconcileDailyDiary','A',{now,turnAt,...extra});
  assert.equal((await write(stamp('2026-03-06T17:00'))).created,0);
  assert.equal(await readFile(file,'utf8'),'');
  const before=await write(stamp('2026-03-05T15:59'));
  const after=await write(stamp('2026-03-05T16:00'));
  assert.deepEqual([before.day,after.day],['2026-03-05','2026-03-06']);
  assert.equal((await write(stamp('2026-03-05T16:01'))).created,0);
  const saved=await readFile(file,'utf8');
  await assert.rejects(core.reconcileDailyDiary('A',{now,turnAt:now,day:'2026-03-06'}));
  assert.equal(await readFile(file,'utf8'),saved);
  assert.deepEqual(saved.trim().split('\n').map(r=>JSON.parse(r).payload),[
    {day:'2026-03-05',zone}, {day:'2026-03-06',zone}]);
});

test('a mixed pre-calendar journal stays readable without inventing a migration or persisting a read', async t => {
  const {core,path}=await repository(t);
  const now=stamp('2026-03-07T12:00');
  // Two deployed trusted writers can produce this before a calendar ever enrolled.
  await add(core,'Legacy Shanghai entry',{time:stamp('2026-03-04T16:01')});
  await add(core,'Legacy UTC entry',{time:stamp('2026-03-06T23:59')});
  await core.reconcileDailyDiary('A',{now,day:'2026-03-05',timeZone:zone});
  await core.writeDailyDiary('A','2026-03-06');
  const file=join(path,'journal.jsonl'), saved=await readFile(file,'utf8');
  // The legacy UTC writer records today's real timestamp, which may be after the
  // synthetic test window. Read this fixture at the later of the two clocks.
  const asOf=new Date(Math.max(Date.now(),Date.parse(today))).toISOString();
  const older=await core.readDiaryWorkbench({workspaceId:'A',routeView:'local',now:asOf,day:'2026-03-05'});
  const newer=await core.readDiaryWorkbench({workspaceId:'A',routeView:'local',now:asOf,day:'2026-03-06'});
  assert.equal(older.diary.zone,zone);
  assert.match(older.diary.paragraphs.join(' '),/Legacy Shanghai entry/);
  assert.equal(newer.diary.zone,'UTC');
  assert.match(newer.diary.paragraphs.join(' '),/Legacy UTC entry/);
  assert.deepEqual(newer.archive.days.map(row=>[row.day,row.zone]),[['2026-03-06','UTC'],['2026-03-05',zone]]);
  await assert.rejects(core.reconcileDailyDiary('A',{now:asOf}),/conflicting historical diary timezones/);
  assert.equal(await readFile(file,'utf8'),saved);
});

test('invalid explicit timezone never silently falls back to the OS on a first write', async t => {
  const {core,path}=await repository(t);
  for (const timeZone of [null,'','Nowhere/Nowhere']) {
    await assert.rejects(core.reconcileDailyDiary('A',{now:today,timeZone}));
    assert.equal(await readFile(join(path,'journal.jsonl'),'utf8'),'');
  }
});

test('two first-turn processes on opposite sides of midnight agree on one durable day', async t => {
  const {path}=await repository(t);
  const turnAt=stamp('2026-03-05T16:01'), now=stamp('2026-03-06T12:00');
  const sealed=await Promise.all([zone,'America/Los_Angeles'].map(tz=>
    inHostZone(path,tz,'reconcileDailyDiary','A',{turnAt,now})));
  assert.equal(sealed[0].created+sealed[1].created,1);
  assert.equal(sealed[0].day,sealed[1].day);
  const journal=(await readFile(join(path,'journal.jsonl'),'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(journal.length,1);
  const {day,zone:chosen}=journal[0].payload;
  assert.ok([zone,'America/Los_Angeles'].includes(chosen));
  assert.equal(day,chosen===zone?'2026-03-06':'2026-03-05');
});

test('archive pages list only days with current same-workspace evidence and explicit quiet dates stay blank', async t => {
  const {core,path}=await repository(t);
  const now=stamp('2026-03-12T12:00');
  const read=options=>core.readDiaryWorkbench({...local,now,limit:2,...options});
  const quiet='2026-03-09', newest='2026-03-08', middle='2026-03-05', oldest='2026-03-02';
  await core.reconcileDailyDiary('A',{timeZone:zone,now:stamp('2026-03-01T12:00')});
  const early=await add(core,'Early walk',{time:stamp('2026-03-02T12:00')});
  const map=await add(core,'Map withdrawn later',{time:stamp('2026-03-05T12:00')});
  await add(core,'Lantern still remembered',{time:stamp('2026-03-05T13:00')});
  const late=await add(core,'Latest tile withdrawn later',{time:stamp('2026-03-07T16:00')});
  const {turn,candidate}=await import('../fixtures/synthetic.js');
  const feeling=turn('A synthetic reflection',{time:stamp('2026-03-07T16:01')});
  await core.appendOwnerEvent(feeling,candidate(feeling,'appraisal',{episode_id:late,
    emotions:[{label:'好奇',valence_tier:0,arousal_tier:1,cause_kind:'event',cause_text:'About the tile'}]
  }), 'withdrawn-with-tile');
  const empty=turn('No emotion to record',{time:stamp(quiet+'T02:00')});
  await core.appendOwnerEvent(empty,candidate(empty,'appraisal',{episode_id:early,emotions:[]}), 'empty-appraisal');
  await add(core,'Hidden private day',{time:stamp(quiet+'T01:00'),sensitivity:'private'});
  await add(core,'Only in project B',{time:stamp(quiet+'T01:00'),workspaceId:'B'});
  await core.reconcileDailyDiary('A',{timeZone:zone,now});
  const daysOf=result=>result.archive.days.map(item=>item.day);
  let page=await read();
  assert.deepEqual(daysOf(page),[newest,middle]);
  assert.equal(page.diary.day,newest,'later quiet markers must not hide the most recent real diary');
  assert.equal(page.archive.nextBefore,middle);
  assert.match(page.diary.paragraphs.join(' '),/Latest tile.*好奇/);
  const older=await read({before:page.archive.nextBefore,day:newest});
  assert.deepEqual(daysOf(older),[oldest]);
  assert.equal(older.archive.nextBefore,null);
  assert.equal(older.diary.day,newest,'direct date selection stays independent of archive pagination');
  page=await read({day:quiet});
  assert.deepEqual(daysOf(page),[newest,middle]);
  assert.equal(page.diary,null,'a quiet marker is not an entry, even when directly opened');
  assert.doesNotMatch(JSON.stringify(page),/Hidden private day|Only in project B/);
  await control(core,'quiet-last-retract',late,'retract',null,{time:stamp('2026-03-11T13:00')});
  await control(core,'quiet-partial-private',map,'set_sensitivity',{sensitivity:'private'},{time:stamp('2026-03-11T13:01')});
  const file=join(path,'journal.jsonl'), afterControl=await readFile(file,'utf8');
  page=await read();
  assert.deepEqual(daysOf(page),[middle,oldest]);
  assert.equal(page.archive.nextBefore,null);
  assert.equal(page.diary.day,middle);
  assert.match(page.diary.paragraphs.join(' '),/Lantern still remembered/);
  assert.doesNotMatch(JSON.stringify(page),/Latest tile|Map withdrawn|About the tile|好奇/);
  const blank=await read({day:newest});
  assert.equal(blank.diary,null,'retracting the last source also removes the projected diary');
  assert.equal(await readFile(file,'utf8'),afterControl,'reads never delete markers or change sealed history');
});

test('a quiet UTC legacy marker becomes a visible entry only with a completed visible local receipt', async t => {
  const {core}=await repository(t,{enableSandboxActivities:true});
  const source=await add(core,'Old sky reading interest',{time:stamp('2026-01-03T12:00')},{tags:['Astronomy']});
  const api=core.sandboxActivities('A');
  const plan=await api.schedule(source);
  await core.writeDailyDiary('A');
  const read=(workspaceId='A',options)=>core.readDiaryWorkbench({workspaceId,routeView:'local',...options});
  let page=await read();
  assert.deepEqual(page.archive.days,[]);
  assert.equal(page.diary,null,'a plan is not an activity');
  await api.control(plan.id,'grant');
  const receipt=await api.run(plan.id);
  const completed=receipt.at.slice(0,10);
  await core.writeDailyDiary('A',completed);
  page=await read();
  assert.deepEqual(page.archive.days.map(row=>[row.day,row.zone]),[[completed,'UTC']]);
  assert.equal(page.diary.day,completed);
  assert.deepEqual(page.diary.sources.map(row=>row.id),[receipt.id,source,plan.id]);
  assert.doesNotMatch(JSON.stringify(page.diary),new RegExp(receipt.sha256));
  assert.deepEqual((await read('B')).archive.days,[]);
  // The recorded plan/source do not survive as a story after its only completion is hidden.
  await control(core,'hide-only-receipt',receipt.id,'set_sensitivity',{sensitivity:'private'},
    {time:new Date().toISOString(),sensitivity:'local_only'});
  page=await read('A',{day:completed});
  assert.deepEqual(page.archive.days,[]);
  assert.equal(page.diary,null);
});
