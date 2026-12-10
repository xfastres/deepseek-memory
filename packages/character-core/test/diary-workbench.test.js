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
  for (let i=0; i<4; i++) assert.equal((await run(today)).created, 6);
  assert.equal((await run(today)).created, 0);
  let page = await core.readDiaryWorkbench({...local,limit:14,day:'2026-03-05'});
  assert.equal(page.character.name, 'Atlas');
  assert.equal(page.archive.days.length, 14);
  assert.equal(page.archive.days[0].day, '2026-03-24');
  assert.match(page.diary.paragraphs.join(' '), /Old maps/);
  assert.doesNotMatch(page.diary.paragraphs.join(' '), /New maps/);
  assert.equal(page.diary.backfilled, true);
  assert.equal(page.diary.recordedAt, today);
  assert.ok(page.diary.sources.some(x=>x.id===before));
  const after = await core.readDiaryWorkbench({...local,before:page.archive.nextBefore,day:'2026-03-06'});
  assert.equal(after.archive.days.length, 10);
  assert.equal(after.archive.nextBefore, null);
  assert.equal(after.archive.days.at(-1).day,'2026-03-01');
  assert.match(after.diary.paragraphs.join(' '), /New maps/);
  assert.doesNotMatch(JSON.stringify(after), /Private maps|Other workspace/);
  const quiet = await core.readDiaryWorkbench({...local,day:'2026-03-07'});
  assert.deepEqual(quiet.diary.sources, []);
  assert.ok(quiet.diary.paragraphs.length > 0);
  const revision = page.diary.revision;
  await control(core, 'withdraw-maps', before, 'retract', null, {time:stamp('2026-03-25T11:00')});
  page = await core.readDiaryWorkbench({...local,day:'2026-03-05'});
  assert.doesNotMatch(JSON.stringify(page), /Old maps/);
  assert.notEqual(page.diary.revision,revision);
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
  assert.notEqual(before.diary.revision,after.diary.revision);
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
  assert.equal((await core.readDiaryWorkbench({...local,timeZone:'UTC'})).archive.days.length,4);
  assert.deepEqual(await core.readVisibleDiaries(local),[]);
  await assert.rejects(core.reconcileDailyDiary('A',{...later,timeZone:'America/New_York'}),/timezone changed/);
});
