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

// A diary's civil dates belong to its workspace, not to the machine reading it.
function systemZone() {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  requireThat(typeof zone === 'string' && zone.length > 0, 'system diary timezone unavailable');
  return zone;
}
function savedCalendar(events, workspace, enrollment) {
  if (enrollment) return { zone: enrollment.payload.zone };
  let zone, mixed = false;
  for (const row of events) {
    if (row.workspace_id !== workspace) continue;
    if (row.type === 'character_diary_calendar') return { zone: row.payload.zone };
    if (row.type !== 'sandbox_diary') continue;
    // Pre-calendar markers were UTC unless they recorded their own zone.
    // Withdrawal of a marker removes its story, not this non-content boundary.
    const prior = row.payload.zone ?? utc;
    if (zone === undefined) zone = prior;
    else if (prior !== zone) mixed = true;
  }
  return { zone, mixed };
}

export async function reconcileCalendar(store, workspace, options = {}) {
  const { timeZone: configured, now = new Date().toISOString(), maxDays = 16, day: requestedDay,
    turnAt, authorize = () => true } = options;
  requireThat(identifier(workspace) && Number.isSafeInteger(maxDays) && maxDays >= 1 && maxDays <= 32 &&
    typeof authorize === 'function', 'invalid calendar controls');
  requireThat(turnAt === undefined || (timestamp(turnAt) && requestedDay === undefined), 'invalid diary turn instant');
  return store.withStore(async (cache, lock) => {
    const enrollment = cache.byKey.get(enrollKey(workspace));
    const saved = savedCalendar(cache.events, workspace, enrollment);
    // Do not guess a migration strategy for a legacy journal with inconsistent zones.
    requireThat(!saved.mixed, 'conflicting historical diary timezones');
    requireThat(configured === undefined || saved.zone === undefined || saved.zone === configured,
      'configured diary timezone changed');
    const timeZone = saved.zone ?? (configured === undefined ? systemZone() : configured);
    const today = calendarDay(now,timeZone);
    // Resolve the captured instant only after locking, against the same pinned
    // timezone used to create its marker. An old host may reopen in another zone.
    const day = turnAt === undefined ? requestedDay : calendarDay(turnAt,timeZone);
    if (turnAt !== undefined && day > today) return {created:0,pending:false,authorized:false};
    requireThat(day === undefined || validDay(day) && day <= today, 'invalid diary day');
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
    const turnDay = turnAt === undefined ? {} : {day};
    if (!authorize()) return {created:0,pending:false,authorized:false,...turnDay};
    if (rows.length) await store.append(cache,lock,rows);
    return {created,pending,authorized:true,...turnDay};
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

// The diary is a short reading, not the event ledger. An explicit correction or a
// deliberately marked moment should not disappear behind three later minor events.
const priority = row => row.type === 'correction_episode' || row.source_kind === 'user_corrected' ? 3 :
  row.payload.significance_basis === 'user_marked' ? 2 :
  row.payload.milestone || row.payload.significance_basis === 'milestone' ? 1 : 0;
const storyOrder = (a,b) => priority(b)-priority(a) ||
  b.payload.significance_tier-a.payload.significance_tier || newest(a,b);

function accountOf(row) {
  const title=boundedText(titleOf(row), 280);
  const summary=boundedText(row.payload.summary, 280);
  // The host may set both fields to prefixes of a chat turn. Do not expand such
  // a title into a raw conversation excerpt. Use a distinct admitted summary
  // when available; do not fetch raw evidence or frame a summary as a quotation.
  if (title && summary.length > title.length && summary.startsWith(title)) return title + '…';
  return summary || title;
}
function asSentence(text) {
  return /[。！？.!?…]$/u.test(text) ? text : text + '。';
}
function episodeLine(row,index) {
  const text=asSentence(accountOf(row));
  const later=index>0;
  if(row.type==='correction_episode'||row.source_kind==='user_corrected') {
    return later?'后来，我又把一处理解修正了：'+text:'今天，我重新确认了一件事：'+text;
  }
  if(row.source_kind==='user_stated') {
    return later?'后来，我们又聊到了：'+text:'今天和你聊到的这件事，我还记得：'+text;
  }
  if(row.source_kind==='observed') {
    return later?'后来，我把另一段经历也记了下来：'+text:'今天发生的一件事，我想留在日记里：'+text;
  }
  if(row.source_kind==='inferred') {
    return later?'后来，我又想到一个尚未证实的可能：'+text:'我当时有个还没证实的猜想：'+text;
  }
  return later?'另外，这件事也留在了我的印象里：'+text:'今天，这件事也留在了我的印象里：'+text;
}

function feelingLine(earliest,latest) {
  const first=reflection(earliest).text, last=reflection(latest).text;
  if(earliest.occurred_at<latest.occurred_at&&first!==last) {
    return '起初，我对这件事的感受是'+first+'；后来，这种感受变成了'+asSentence(last);
  }
  return '回想这件事，我当时的感受是'+asSentence(last);
}

function reflectionLine(row,value,kind) {
  const text=asSentence(value);
  if(kind==='feeling')return '那时，我的心情是'+text;
  if(kind==='interest')return '我开始留意'+text;
  if(kind==='opinion')return '关于'+(boundedText(row.payload.topic,80)||'这件事')+'，我当时的想法是：'+text;
  if(kind==='relationship')return '我也把对我们关系的一点想法记了下来：'+text;
  return text;
}

function visibleCompletedTasks(result, rows, workspaceId) {
  const visibleIds = new Set(rows.map(row=>row.event_id));
  const tasks = new Map();
  for (const row of result.events) {
    if (row.type!=='sandbox_activity'||row.workspace_id!==workspaceId) continue;
    if (row.payload.op==='plan') {
      tasks.set(row.event_id,{plan:row,origin:result.episodes.get(row.payload.source),valid:visibleIds.has(row.event_id)});
    } else {
      const task=tasks.get(row.payload.task_id);
      if (!task) continue;
      // A hidden transition invalidates the entire receipt, not just that transition.
      task.valid &&= visibleIds.has(row.event_id);
      if (row.payload.op==='receipt') task.receipt=row;
    }
  }
  return [...tasks.values()].filter(t=>t.receipt&&t.valid&&t.origin?.workspace_id===workspaceId);
}

const utcDayNumber = stamp => Math.floor(Date.parse(stamp) / 86_400_000);
function archiveEvidence(episodes, reflections, completedTasks) {
  const buckets = new Map();
  const add = ({occurred_at}) => {
    const key=utcDayNumber(occurred_at), prior=buckets.get(key);
    if (prior) prior.push(occurred_at);
    else buckets.set(key,[occurred_at]);
  };
  for (const episode of episodes) add(episode);
  for (const row of reflections) add(row);
  for (const {receipt} of completedTasks) add(receipt);

  return ({payload:{day,zone=utc}}) => {
    const key=utcDayNumber(day);
    if (zone===utc) return buckets.has(key);
    // An Intl zone shifts a date by at most one UTC day. Check just these
    // buckets so each source is considered for at most three distinct marker
    // dates, even with mixed historical zones. Do not render each diary.
    for (let offset=-1; offset<=1; offset++) {
      const times=buckets.get(key+offset);
      if (times?.some(stamp=>calendarDay(stamp,zone)===day)) return true;
    }
    return false;
  };
}

function renderDay(marker, rows, episodes, completedTasks) {
  const {day,zone=utc} = marker.payload;
  const onDay = row => calendarDay(row.occurred_at,zone)===day;
  const backfilled = calendarDay(marker.recorded_at,zone)>day;
  const paragraphs=[], used=new Map();
  const remember = (row,title,kind) => {
    const ref=source(row,title,kind); used.set(ref.id,ref); return ref.title;
  };
  const moments=episodes.filter(onDay).sort(storyOrder).slice(0,3)
    .sort((a,b)=>a.occurred_at.localeCompare(b.occurred_at)||a.seq-b.seq);
  const reflections=rows.filter(onDay); // already newest first
  const appraisals=new Map(), narrated=new Set();
  for (const row of reflections) {
    if (row.type!=='appraisal' || !row.payload.emotions.length) continue;
    const id=row.payload.episode_id, pair=appraisals.get(id);
    if (pair) pair.earliest=row;
    else appraisals.set(id,{latest:row,earliest:row});
  }
  let reflectionCount=0;
  for (const [index,moment] of moments.entries()) {
    remember(moment,titleOf(moment));
    let line=episodeLine(moment,index);
    // Only explicit links justify placing a feeling next to this episode. A
    // changed label at a strictly later instant can show an arc; do not invent
    // a transition between appraisals recorded at the same time.
    const pair=appraisals.get(moment.event_id);
    if (pair && reflectionCount<3) {
      const {earliest,latest}=pair, first=reflection(earliest).text, last=reflection(latest).text;
      if (reflectionCount<2 && earliest.occurred_at<latest.occurred_at && first!==last) {
        remember(earliest,first,'feeling');
        line+=' '+feelingLine(earliest,latest);
        reflectionCount++;
      } else line+=' '+feelingLine(earliest,latest);
      remember(latest,last,'feeling');
      narrated.add(moment.event_id);
      reflectionCount++;
    }
    paragraphs.push(line);
  }
  for(const row of reflections) {
    if (reflectionCount===3) break;
    if (used.has(row.event_id) || row.type==='appraisal' && narrated.has(row.payload.episode_id)) continue;
    const r=reflection(row);
    if (!r?.text) continue;
    const value=remember(row,r.text,r.kind);
    paragraphs.push(reflectionLine(row,value,r.kind));
    reflectionCount++;
  }
  for (const {plan,receipt,origin} of completedTasks) {
    if (!onDay(receipt) || used.size>=9) continue;
    const topic=remember(receipt,plan.payload.topic,'receipt');
    remember(origin,titleOf(origin)); remember(plan,plan.payload.topic,'plan');
    paragraphs.push('我完成了「'+topic+'」这份本地阅读任务。');
  }
  if (!paragraphs.length) return null;
  const sources=[...used.values()];
  return {day,zone,recordedAt:marker.recorded_at,backfilled,paragraphs,sources,
    revision:hash({day,zone,sources,paragraphs})};
}

export function readWorkbenchProjection(result,{day,before,limit=18,timeZone:configured}={}) {
  const {workspaceId,routeView}=result.view;
  requireThat(identifier(workspaceId) && routeView==='local','workbench requires a local workspace view');
  requireThat((day===undefined || validDay(day)) && (before===undefined || validDay(before)) &&
    Number.isInteger(limit) && limit>=1 && limit<=31,'invalid diary archive query');
  const saved = savedCalendar(result.events, workspaceId);
  // No enrollment or edit on GET. Mixed legacy journals remain readable in their
  // original per-marker zones; preserve the previous timeline fallback in that case.
  const timeZone = saved.mixed ? configured ?? utc : saved.zone ?? (configured === undefined ? systemZone() : configured);
  const rows=result.usable.filter(row=>row.workspace_id===workspaceId);
  const markers = rows.filter(row=>row.type==='sandbox_diary').sort(newestDate);
  const episodes=[...result.episodes.values()].filter(row=>row.workspace_id===workspaceId).sort(newest);
  const recents=rows.filter(row=>reflection(row)).sort(newest);
  const diaryReflections=markers.length ? recents.filter(row=>reflection(row)?.text) : [];
  const completedTasks=markers.length ? visibleCompletedTasks(result,rows,workspaceId) : [];
  const hasEvidence=markers.length ? archiveEvidence(episodes,diaryReflections,completedTasks) : () => false;
  const page=[];
  for (const marker of markers) {
    if ((before && marker.payload.day>=before) || !hasEvidence(marker)) continue;
    page.push(marker);
    if (page.length>limit) break;
  }
  const hasMore=page.length>limit;
  if (hasMore) page.pop();
  const selected=day ? markers.find(row=>row.payload.day===day && hasEvidence(row)) : page[0];
  const state=result.state;
  const details=result.usable.find(row=>row.type==='role_setup_details')?.payload;
  const character={name:state.identity.display_name, intro:null,
    emotion:state.active_emotions[0]?.label ?? null,
    focus:boundedText(recents.find(row=>row.type==='interest_event')?.payload.topic) || null,
    relationship:state.identity.initial_context.relationship_note,
    ...(details?{look:details.look,background:details.background,voiceGuides:details.voiceGuides}:{}),
    values:state.identity.constitution.values,
    voiceGuides:state.identity.constitution.voice_guides,
    personalityChanges:(state.growth_history ?? []).slice(-4).map(item=>({
      trait:item.trait,day:calendarDay(item.at,timeZone),
    })),
    interests:state.interests.filter(item=>item.floor>0).slice(0,5).map(item=>item.topic),
    opinions:state.opinions.slice(-4).map(item=>({topic:item.topic,position:item.position}))};
  const legacyProfileRecorded=result.events.some(row=>['rename_character','role_setup_identity'].includes(row.type));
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
  const diary=selected ? renderDay(selected,diaryReflections,episodes,completedTasks) : null;
  if (diary) {
    // Normal chat episodes may not belong in the curated timeline. Resolve
    // only the chosen diary's sources against the current visible episodes,
    // without adding speculative accounts, task rows, or another workspace.
    diary.linkedExperiences=diary.sources.flatMap(({id})=>{
      const row=result.episodes.get(id);
      if (!row || row.workspace_id!==workspaceId ||
        !(row.type==='correction_episode'||humanAccount(row))) return [];
      return [{day:calendarDay(row.occurred_at,diary.zone),...source(row,titleOf(row))}];
    });
  }
  return {today:calendarDay(result.view.now,timeZone),character,legacyProfileRecorded,
    archive:{days,nextBefore:hasMore?days.at(-1).day:null},diary,experiences,growth};
}
