import test from 'node:test';
import assert from 'node:assert/strict';
import { repository, add, at, candidate, control, turn } from '../fixtures/synthetic.js';

const day = '2026-01-01';
const scope = { workspaceId:'A', routeView:'local', timeZone:'UTC', day, now:at(23) };
const page = core => core.readDiaryWorkbench(scope).then(v => v.diary);
const mark = core => core.reconcileDailyDiary('A', { day, timeZone:'UTC', now:at(20) });

test('an early user-marked experience and its own feeling stay together among routine notes', async t => {
  const {core}=await repository(t);
  const event=await add(core, '灯罩', {key:'lamp',time:at(1),text:'最想记住的，是蓝色灯罩透光时那一小圈影子。'},
    {summary:'一起看了蓝色灯罩投下的一小圈影子。',significance_tier:4,significance_basis:'user_marked'}, {source_kind:'user_stated'});
  const input=turn('蓝色灯罩的影子', {time:at(2)});
  const appraisal=await core.appendOwnerEvent(input,candidate(input,'appraisal',{episode_id:event,
    emotions:[{label:'好奇',valence_tier:0,arousal_tier:1,cause_kind:'shared_experience',cause_text:'透光的图样'}]},
    {derived_from:[event]}),'lamp-feeling');
  const other=await add(core,'今天散步', {key:'walk',time:at(3)}, {}, {source_kind:'observed'});
  const walk=turn('散步归来', {time:at(4)});
  await core.appendOwnerEvent(walk,candidate(walk,'appraisal',{episode_id:other,
    emotions:[{label:'安心',valence_tier:1,arousal_tier:1,cause_kind:'event',cause_text:'散步归来'}]},
    {derived_from:[other]}),'walk-feeling');
  for(const [i,title] of ['铅笔','标签','书签','格纸'].entries()) {
    await add(core,title,{key:'routine-'+i,time:at(5+i)}, {significance_tier:1}, {source_kind:'observed'});
  }
  await mark(core);
  const before=await page(core), lamp=before.paragraphs.find(p=>p.includes('一小圈影子'));
  assert.ok(lamp,'a user-marked earlier moment should survive later routine entries');
  assert.match(lamp,/好奇/);
  assert.doesNotMatch(lamp,/安心|最想记住的/,'other events and raw user quotes must not become this experience');
  assert.ok(before.sources.some(r=>r.id===event)&&before.sources.some(r=>r.id===appraisal));
  await control(core,'withdraw-lamp',event,'retract',null,{time:at(21)});
  const after=await page(core);
  assert.doesNotMatch(JSON.stringify(after),/一小圈影子|好奇/);
  assert.ok(!after.sources.some(r=>r.id===event||r.id===appraisal));
  assert.notEqual(after.revision,before.revision);
});

test('a correction beats newer routine entries; an inference is never presented as a shared fact or a quote', async t => {
  const {core}=await repository(t);
  const target=await add(core,'陶土色',{key:'old',time:at(1)}, {}, {source_kind:'user_stated'});
  const input=turn('更正：杯子是釉绿色。',{time:at(2)});
  const correction=await core.appendOwnerEvent(input,candidate(input,'correction_episode',{
    target_event_id:target,what_was_wrong:'陶土色',corrected_understanding:'杯子是釉绿色。'
  },{source_kind:'user_corrected'}),'green-correction');
  await add(core,'猜想',{key:'maybe',time:at(3)}, {summary:'可能喜欢这种釉色。',significance_tier:4,significance_basis:'repeated_recall'}, {source_kind:'inferred'});
  for(let i=0;i<4;i++)await add(core,'晚些时候的普通记录'+i,{key:'late-'+i,time:at(5+i)},{significance_tier:1},{source_kind:'observed'});
  await mark(core);
  const diary=await page(core);
  assert.ok(diary.sources.some(row=>row.id===correction));
  assert.match(diary.paragraphs.join(' '),/釉绿色/);
  assert.doesNotMatch(JSON.stringify(diary),/陶土色/);
  const guess=diary.paragraphs.find(p=>p.includes('可能喜欢这种釉色'));
  assert.ok(guess);
  assert.match(guess,/猜|推测/);
  assert.doesNotMatch(guess,/你说|你告诉|答应|「可能/);
});

test('two distinct dated feelings about one moment are read in order with both visible sources', async t => {
  const {core}=await repository(t);
  const id=await add(core,'窗边的风铃',{key:'chime',time:at(1)}, {}, {source_kind:'observed'});
  async function feeling(key,label,valence,time) {
    const input=turn('听见风铃',{time:at(time)});
    return core.appendOwnerEvent(input,candidate(input,'appraisal',{episode_id:id,
      emotions:[{label,valence_tier:valence,arousal_tier:1,cause_kind:'event',cause_text:'听见风铃'}]},
      {derived_from:[id]}),key);
  }
  const early=await feeling('curious','好奇',0,2);
  const later=await feeling('relieved','释然',1,5);
  await mark(core);
  let diary=await page(core);
  assert.equal(diary.paragraphs.length,1,'both feelings belong to the same experience');
  assert.match(diary.paragraphs[0],/风铃.*好奇.*释然/);
  assert.ok([early,later].every(id=>diary.sources.some(row=>row.id===id)));
  await control(core,'withdraw-later-feeling',later,'retract',null,{time:at(22)});
  diary=await page(core);
  assert.match(diary.paragraphs[0],/风铃.*好奇/);
  assert.doesNotMatch(JSON.stringify(diary),/释然/);
});

test('host-generated title and summary prefixes do not extend the displayed chat excerpt', async t => {
  const {core}=await repository(t);
  await add(core,'一起给小灯换位置',{key:'host-shaped',time:at(2)}, {summary:'一起给小灯换位置，还有一段不在标题里的聊天内容。'}, {source_kind:'user_stated'});
  await mark(core);
  const diary=await page(core);
  assert.match(diary.paragraphs[0],/一起给小灯换位置/);
  assert.doesNotMatch(JSON.stringify(diary),/不在标题里的聊天内容/);
});

test('daily diary reads as a chronological first-person account instead of repeated event labels', async t => {
  const {core}=await repository(t);
  const morning=await add(core,'蓝色风铃',{key:'chime',time:at(1),text:'我们一起选了蓝色风铃。'},
    {summary:'我们一起选了蓝色风铃。',significance_tier:4,significance_basis:'user_marked'},
    {source_kind:'user_stated'});
  const evening=await add(core,'整理书架',{key:'shelf',time:at(8),text:'晚上把新书按主题放回书架。'},
    {summary:'晚上把新书按主题放回书架。',significance_tier:3},
    {source_kind:'observed'});
  await mark(core);
  const diary=await page(core);
  const narrative=diary.paragraphs.join('\n');
  assert.ok(narrative.indexOf('蓝色风铃')<narrative.indexOf('书架'),
    'selected moments are narrated in event time order, not importance order');
  assert.match(diary.paragraphs[0],/今天和你聊到的这件事/);
  assert.match(diary.paragraphs[1],/后来/);
  assert.doesNotMatch(narrative,/你提到的这件事|我记得这件事|这是我当时的印象/);
  assert.ok([morning,evening].every(id=>diary.sources.some(source=>source.id===id)));
});
