// A local reading view, not evidence for extraction, a prompt, or a second role store.
// Only the calendar enrollment and day markers are written; prose is rebuilt from
// the same current visibility projection used by CharacterCore.
import { hash, identifier, references, requireThat, timestamp } from './rules.js';
import { journalRow } from './store.js';

const formatters = new Map();
const utc = 'UTC';
export function validDay(day) {
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(day) &&
    Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
}
function formatter(zone) {
  requireThat(typeof zone === 'string' && zone.length > 0 && zone.length <= 96, 'invalid role timezone');
  if (formatters.has(zone)) return formatters.get(zone);
  // Invalid or unknown timezone fails configuration; never silently substitute local/UTC.
  const f = new Intl.DateTimeFormat('en-US-u-ca-iso8601-nu-latn', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  if (formatters.size >= 32) formatters.clear();
  formatters.set(zone, f);
  return f;
}
export function calendarDay(iso, zone = utc) {
  requireThat(timestamp(iso), 'invalid calendar instant');
  if (zone === utc) return iso.slice(0, 10);
  const v = Object.fromEntries(formatter(zone).formatToParts(new Date(iso)).map(p => [p.type, p.value]));
  return [v.year, v.month, v.day].join('-');
}
export function nextCalendarDay(day) {
  requireThat(validDay(day), 'invalid calendar day');
  // Increment a civil label, not an instant in the role's timezone (a day need not be 24h).
  const d = new Date(day + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
const dayKey = (workspace, day) => 's3-sandbox:diary:' + hash([workspace, day]);
const enrollKey = workspace => 's3-diary:calendar:' + hash(workspace);
const host = Object.freeze({provider:'trusted-host', model:'local-calendar', prompt_version:'diary-calendar@1', calibration_version:null});

export async function reconcileCalendar(store, workspace, options = {}) {
  const { timeZone = utc, now = new Date().toISOString(), maxDays = 16, day,
    authorize = () => true } = options;
  requireThat(identifier(workspace) && Number.isSafeInteger(maxDays) && maxDays >= 1 && maxDays <= 32 &&
    typeof authorize === 'function', 'invalid calendar controls');
  const today = calendarDay(now, timeZone);
  requireThat(day === undefined || validDay(day) && day <= today, 'invalid diary day');
  return store.withStore(async (cache, lock) => {
    const birth = calendarDay(cache.root.born_at,timeZone);
    requireThat(now >= cache.root.born_at && (day === undefined || day >= birth), 'diary predates character birth');
    const rows = [];
    const append = (type, payload, key) => {
      const draft = { type, payload, idempotency_key:key, occurred_at:now, recorded_at:now,
        scope:'workspace', workspace_id:workspace, domain:'mixed', sensitivity:'local_only', taint:'local_only',
        source_kind:'observed', appraiser_meta:host, evidence:[], facts:[], derived_from:[], depends_on:[], resolves:[] };
      rows.push(journalRow(draft,cache.events.length + rows.length + 1,
        rows.at(-1)?.hash ?? cache.events.at(-1)?.hash ?? cache.root.birth_hash,cache.root.birth_hash));
    };
    const enrollment = cache.byKey.get(enrollKey(workspace));
    // A zone change cannot silently reinterpret old journal entries or backfill days in a new zone.
    if (enrollment) requireThat(enrollment.payload.zone === timeZone, 'configured diary timezone changed');
    const startDay = enrollment?.payload.day ?? today;
    if (!enrollment && day === undefined) append('character_diary_calendar', {day:today,zone:timeZone}, enrollKey(workspace));
    let created = 0, pending = false;
    const addDay = (date, archiveOnly) => {
      const key = dayKey(workspace,date);
      // Check the physical journal, not the visible subset. Withdrawing a marker
      // must never allow this worker to resurrect the same date or duplicate it.
      if (cache.byKey.has(key)) return;
      append('sandbox_diary', {day:date,zone:timeZone,...(archiveOnly ? {audience:'workbench'} : {})},key);
      created++;
    };
    if (day !== undefined) {
      addDay(day,false);
    } else {
      // Start at trusted enrollment, not birth: an offline gap before this feature
      // was enabled is not evidence of a day lived or an activity completed.
      for (let d=startDay; d<today; d=nextCalendarDay(d)) {
        if (cache.byKey.has(dayKey(workspace,d))) continue;
        if (created >= maxDays) { pending=true; break; }
        addDay(d,true);
      }
    }
    // One ordered batch under the existing interprocess lease. Recheck settings
    // after waiting on the lock, before admitting any calendar write.
    if (!authorize()) return {created:0,pending:false,authorized:false};
    if (rows.length) await store.append(cache,lock,rows);
    return {created,pending,authorized:true};
  });
}

const boundedText = (value, max=220) => typeof value === 'string' ?
  Array.from(value.replace(/[\u0000-\u001f\u007f]/gu,' ').trim()).slice(0,max).join('') : '';
const newest = (a,b) => a.occurred_at < b.occurred_at ? 1 : a.occurred_at > b.occurred_at ? -1 : b.seq-a.seq;
const newestDate = (a,b) => b.payload.day.localeCompare(a.payload.day);
const source = (row, title, kind = row.type === 'correction_episode' ? 'user_corrected' : row.source_kind) => ({id:row.event_id,kind,title:boundedText(title)});
const titleOf = row => row.type === 'correction_episode' ? row.payload.summary : row.payload.title;
const humanAccount = (r) => ['user_stated','user_corrected','observed'].includes(r.source_kind);
const reflection = row => {
  const p = row.payload;
  switch(row.type) {
    case 'appraisal': return {kind:'feeling',text:(p.emotions ?? []).map(e=>e.label).slice(0,3).join('、')};
    case 'interest_event': return {kind:'interest',text:p.topic};
    case 'relation_note': return {kind:'relationship',text:p.note_text};
    case 'opinion_event': return {kind:'opinion',text:p.new_position ?? p.position};
    default: return null;
  }
};

function renderDay(marker, rows, episodes, visibleTasks) {
  const {day,zone=utc} = marker.payload;
  const onDay = row => calendarDay(row.occurred_at,zone)===day;
  const backfilled = calendarDay(marker.recorded_at,zone)>day;
  const paragraphs=[], used=new Map();
  const remember = (row,title,kind) => {
    const ref=source(row,title,kind); used.set(ref.id,ref); return ref.title;
  };
  for (const row of episodes.filter(onDay).slice(0,3)) {
    const title=remember(row,titleOf(row));
    if (row.type==='correction_episode' || row.source_kind==='user_corrected') paragraphs.push('我把原来的理解改成了：「'+title+'」。');
    else if (row.source_kind==='user_stated') paragraphs.push('我记下了你说的「'+title+'」。');
    else if (row.source_kind==='observed') paragraphs.push('我留下的一条经历是：「'+title+'」。');
    else paragraphs.push('我当时的'+(row.source_kind==='inferred'?'推测':'印象')+'是：「'+title+'」。');
  }
  const reflections=rows.filter(row=>reflection(row) && onDay(row)).slice(0,3);
  for(const row of reflections) {
    const r=reflection(row);
    const value=remember(row,r.text,r.kind);
    if (!value) continue;
    paragraphs.push(({feeling:'回看当时的感受，我会用「', interest:'我的注意力落在了「',
      opinion:'那时我的看法是：「', relationship:'关于我们，我当时记下了「'})[r.kind] + value +
      (r.kind==='feeling'?'」来形容。':'」。'));
  }
  for (const {plan,receipt,origin} of visibleTasks) {
    if (!receipt || !onDay(receipt) || used.size>=9) continue;
    const topic=remember(receipt,plan.payload.topic,'receipt');
    remember(origin,titleOf(origin)); remember(plan,plan.payload.topic,'plan');
    paragraphs.push('本地阅读任务留下了完成回执；我读的是「'+topic+'」这份资料。');
  }
  if (!paragraphs.length) paragraphs.push(backfilled ?
    '补记这一天时，我没有找到可以回顾的记录。这一页就留白吧。' :
    '这一天，我没有可供回顾的记录。');
  const sources=[...used.values()];
  return {day,zone,recordedAt:marker.recorded_at,backfilled,paragraphs,sources,
    revision:hash({day,zone,sources,paragraphs})};
}

export function readWorkbenchProjection(result,{day,before,limit=18,timeZone=utc}={}) {
  const {workspaceId,routeView}=result.view;
  requireThat(identifier(workspaceId) && routeView==='local','workbench requires a local workspace view');
  requireThat((day===undefined || validDay(day)) && (before===undefined || validDay(before)) &&
    Number.isInteger(limit) && limit>=1 && limit<=31,'invalid diary archive query');
  const rows=result.usable.filter(row=>row.workspace_id===workspaceId);
  const markers = rows.filter(row=>row.type==='sandbox_diary').sort(newestDate);
  const page=markers.filter(row=>!before || row.payload.day<before).slice(0,limit+1);
  const hasMore=page.length>limit;
  if(hasMore) page.pop();
  const selected=day ? markers.find(row=>row.payload.day===day) : page[0];
  const episodes=[...result.episodes.values()].filter(row=>row.workspace_id===workspaceId).sort(newest);
  const recents=rows.filter(row=>reflection(row)).sort(newest);
  const state=result.state;
  const character={name:state.identity.display_name, intro:null,
    emotion:state.active_emotions[0]?.label ?? null,
    focus:boundedText(recents.find(row=>row.type==='interest_event')?.payload.topic) || null};
  const days=page.map(m=>({day:m.payload.day,zone:m.payload.zone ?? utc,recordedAt:m.recorded_at}));
  const episodeIds=new Set(episodes.map(row=>row.event_id));
  const linkedEpisodes=new Set(recents.flatMap(row=>references(row)).filter(id=>episodeIds.has(id)));
  const experiences=episodes.filter(row=>(row.type==='correction_episode'||humanAccount(row))&&
    (row.type==='correction_episode'||row.payload.significance_tier>=4||row.payload.milestone||
      row.payload.open_loops?.length||linkedEpisodes.has(row.event_id))).slice(0,40)
    .map(row=>({day:calendarDay(row.occurred_at,timeZone),...source(row,titleOf(row))}));
  const growth=recents.slice(0,40).map(row=>{
    const r=reflection(row);return {id:row.event_id,day:calendarDay(row.occurred_at,timeZone),kind:r.kind,text:boundedText(r.text),
      sourceIds:references(row).filter(id=>episodeIds.has(id))};
  });
  let diary=null;
  if(selected){
    const visibleIds=new Set(rows.map(r=>r.event_id));
    const tasks=new Map();
    for(const row of result.events){
      if(row.type!=='sandbox_activity'||row.workspace_id!==workspaceId) continue;
      if(row.payload.op==='plan') {
        tasks.set(row.event_id,{plan:row,origin:result.episodes.get(row.payload.source),valid:visibleIds.has(row.event_id)});
      } else {
        const task=tasks.get(row.payload.task_id);
        if(!task) continue;
        task.valid &&= visibleIds.has(row.event_id);
        if(row.payload.op==='receipt') task.receipt=row;
      }
    }
    diary=renderDay(selected,recents,episodes,[...tasks.values()].filter(t=>t.valid&&t.origin));
  }
  return {character,archive:{days,nextBefore:hasMore?days.at(-1).day:null},diary,experiences,growth};
}
