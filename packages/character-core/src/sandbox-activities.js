import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { project } from './projection.js';
import { hash, identifier, references, requireThat, sha256 } from './rules.js';
import { journalRow } from './store.js';

// A bounded synthetic worker, not a general tool runner. Neither paths nor actions come from text.
const catalog = Object.freeze({
  astronomy: ['../reading/astronomy.txt', 158, 'a78a3274ce4467c29010d6362f67c69fcb856c7548efe3aefecf2f5c4f0710e0'],
  sqlite: ['../reading/sqlite.txt', 174, 'becd48aad49f84116b4a14c29390da8a588956d1f1cd6700fd23d99ee7a94606'],
});
const tool = 'bundled-reading-only';
const clock = () => new Date().toISOString();
const key = (type, parts) => 's3-sandbox:' + type + ':' + hash(parts);
const dayOf = stamp => stamp.slice(0, 10); // explicitly UTC; no system-local DST ambiguity
function validateDay(day, now) {
  requireThat(typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && day <= dayOf(now)
    && !Number.isNaN(Date.parse(day)) && dayOf(new Date(day).toISOString()) === day, 'invalid UTC day');
}
async function readBundle(topic) {
  const [path, size, expected] = catalog[topic];
  const file = await open(new URL(path, import.meta.url), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const stat = await file.stat();
    requireThat(stat.isFile() && stat.size === size, 'invalid bundled resource');
    const buffer = Buffer.alloc(size + 1); let n = 0;
    while (n < buffer.length) {
      const {bytesRead} = await file.read(buffer, n, buffer.length - n, n);
      if (!bytesRead) break;
      n += bytesRead;
    }
    requireThat(n === size && sha256(buffer.subarray(0,n)) === expected, 'bundled resource mismatch');
    return {tool, bytes:n, sha256:expected};
  } finally { await file.close(); }
}
function selectInterest(source, projection) {
  if (source?.type !== 'episode') return null;
  const topics = [...new Set(source.payload.tags.map(tag => tag.toLowerCase()).filter(tag => Object.hasOwn(catalog, tag)))];
  if (!topics.length) return null;
  // Only interest evidence directly bound to this particular episode is used; no unrelated source can taint the choice.
  const linked = projection.usable.filter(row => row.type === 'interest_event'
    && topics.includes(row.payload.topic.toLowerCase()) && references(row).length === 1 && references(row)[0] === source.event_id);
  topics.sort((a,b) => {
    const weight = t => linked.filter(e=>e.payload.topic.toLowerCase()===t).reduce((n,e)=>n+e.payload.intensity_tier,0);
    return weight(b)-weight(a) || (a < b ? -1 : 1);
  });
  return {topic:topics[0], refs:[source.event_id,...linked.map(row=>row.event_id)]};
}
function publicTask(t) {
  return {id:t.id,source:t.source,topic:t.topic,status:t.status,authorized:t.authorized};
}
// Physical order drives transitions. If a relevant row is no longer visible we hide the ENTIRE task;
// removing a revoke/pause must never turn an older grant back on.
function tasks(events, projection, workspace, epoch) {
  const all = new Map();
  for (const row of events) {
    if (row.type !== 'sandbox_activity' || row.workspace_id !== workspace) continue;
    const p=row.payload;
    if (p.op === 'plan') {
      all.set(row.event_id,{id:row.event_id,source:p.source,topic:p.topic,created:row.occurred_at,
        status:'planned',authorized:false,rows:[row],last:row});
      continue;
    }
    const t=all.get(p.task_id);
    if(!t) continue;
    t.rows.push(row); t.last=row;
    if (p.op==='grant') { t.authorized=p.grant_epoch===epoch; continue; }
    t.authorized=false;
    if (p.op==='receipt') {
      t.status='done'; t.scheduledReceipt=p.completed_by==='scheduler';
      t.receipt={...p.result, id:row.event_id, task_id:t.id, at:row.occurred_at};
    }
    else t.status=({revoke:'planned',pause:'paused',resume:'planned',cancel:'cancelled',start:'indeterminate',failed:'failed',retry:'planned'})[p.op];
  }
  const usableIds=new Set(projection.usable.map(row=>row.event_id));
  return new Map([...all].filter(([,t])=>projection.episodes.has(t.source) && t.rows.every(row=>usableIds.has(row.event_id))));
}
const commands = Object.freeze({
  grant:['planned'], revoke:['planned'], pause:['planned'], resume:['paused'], cancel:['planned','paused','failed','indeterminate'],
  retry:['failed','indeterminate'],
});
async function executeTask(t, transition, { stamp, unattended = false } = {}) {
  // A durable start consumes approval before the read. A crash between that start
  // and completion can only be indeterminate, never an automatically repeated read.
  t.last = await transition(t, 'start', unattended ? { started_by: 'scheduler' } : {}, stamp);
  let result;
  try {
    result = await readBundle(t.topic);
  } catch {
    await transition(t, 'failed', { reason: 'bundled-resource-unavailable' });
    return { failed: true };
  }
  const row = await transition(t, 'receipt', unattended ? { result, completed_by: 'scheduler' } : { result });
  return { receipt: { ...result, id: row.event_id, task_id: t.id, at: row.occurred_at } };
}

export function sandboxActivities(store, readL1, workspace) {
  requireThat(identifier(workspace),'a workspace is required');
  const locked = callback => store.withStore(async (initial,lock) => {
    let cache=initial; const l1=await readL1(), now=clock();
    const proj=project(cache.root,cache.events,l1,{workspaceId:workspace,routeView:'local',l1Head:l1.last_l1_head,now});
    // A visibility decision is not an enduring capability. A new trusted sync or a
    // correction/control epoch in this scope requires the human to regrant.
    const lastChange = cache.events.findLast(row => ['amendment','correction_episode'].includes(row.type)
      && (row.scope === 'global' || row.workspace_id === workspace));
    const epoch = hash([l1.last_l1_head, l1.verified_at, l1.sync_status, lastChange?.event_id ?? null]);
    const current=tasks(cache.events,proj,workspace,epoch);
    const lookup=id=>{const task=current.get(id); requireThat(task,'task unavailable'); return task;};
    async function append(type,payload,idKey,refs=[],stamp=clock()) {
      requireThat(refs.every(id=>cache.byId.get(id)?.occurred_at<=stamp),'clock behind dependency');
      const draft={type,payload,idempotency_key:idKey,occurred_at:stamp,recorded_at:stamp,scope:'workspace',workspace_id:workspace,
        domain:'mixed',sensitivity:'local_only',taint:'local_only',source_kind:'observed',
        appraiser_meta:{provider:'trusted-host',model:'bounded-local-reader',prompt_version:'sandbox-activities@1',calibration_version:null},
        evidence:[],facts:[],derived_from:refs,depends_on:[],resolves:[]};
      requireThat(!cache.byKey.has(idKey),'duplicate activity command');
      const row=journalRow(draft,cache.events.length+1,cache.events.at(-1)?.hash??cache.root.birth_hash,cache.root.birth_hash);
      cache=await store.append(cache,lock,[row]); return row;
    }
    const transition=(t, op, more={}, stamp)=>append('sandbox_activity',{op,task_id:t.id,...more},
      key('step',[t.id,t.last.event_id,op]),[t.last.event_id],stamp);
    return callback({now,proj,current,lookup,append,transition,epoch,byKey:cache.byKey,events:cache.events});
  });
  async function propose({now,proj,current,append,byKey}, sourceId, excluded) {
    if(sourceId!==undefined) requireThat(proj.episodes.has(sourceId),'source unavailable');
    const source=sourceId===undefined?[...proj.episodes.values()].reverse().find(row=>row.workspace_id===workspace
      && !excluded?.has(row.event_id) && selectInterest(row,proj)):
      proj.episodes.get(sourceId);
    if(!source||source.workspace_id!==workspace) return null;
    const choice=selectInterest(source,proj); if(!choice)return null;
    // One plan per workspace per UTC day, even if an earlier task was hidden or cancelled.
    const k=key('plan',[workspace,dayOf(now)]), previous=byKey.get(k);
    if(previous){const t=current.get(previous.event_id);return t && t.source===source.event_id?publicTask(t):null;}
    const row=await append('sandbox_activity',{op:'plan',source:source.event_id,topic:choice.topic},k,choice.refs,now);
    return {id:row.event_id,source:source.event_id,topic:choice.topic,status:'planned',authorized:false};
  }
  async function sealDiary(ctx, day) {
    const idKey=key('diary',[workspace,day]);
    const marker=ctx.byKey.get(idKey);
    if (marker) return ctx.proj.active.has(marker.event_id);
    await ctx.append('sandbox_diary',{day,zone:'UTC'},idKey);
    return true;
  }
  return Object.freeze({
    schedule(sourceId) { return locked(ctx => propose(ctx, sourceId)); },
    tick() { return locked(async ctx => {
      const day = dayOf(ctx.now);
      // Backfill the current day only, and only from an actual, still-visible
      // scheduler receipt. A crash after publishing that row never rereads its bundle.
      if ([...ctx.current.values()].some(task=>task.scheduledReceipt && dayOf(task.receipt.at)===day)) {
        await sealDiary(ctx, day);
      }
      const plan = ctx.byKey.get(key('plan', [workspace, day]));
      if (!plan) {
        const plannedSources = new Set(ctx.events.filter(row => row.type === 'sandbox_activity'
          && row.workspace_id === workspace && row.payload.op === 'plan').map(row => row.payload.source));
        const proposed = await propose(ctx, undefined, plannedSources);
        return { day, state: proposed ? 'waiting-authorization' : 'no-candidate', task_id: proposed?.id ?? null };
      }
      const t = ctx.current.get(plan.event_id);
      const outcome = (state, extra) => ({ day, state, task_id: t?.id ?? null, ...extra });
      if (!t) return outcome('unavailable');
      if (t.status !== 'planned') return outcome(t.status);
      if (!t.authorized) return outcome('waiting-authorization');
      const stamp = clock();
      if (dayOf(stamp) !== day) return outcome('day-changed');
      // Use the unfiltered, locked journal: withdrawal and restart cannot refund this day's attempt.
      if (ctx.events.some(row => row.type === 'sandbox_activity' && row.workspace_id === workspace
          && row.payload.op === 'start' && row.payload.started_by === 'scheduler' && dayOf(row.occurred_at) === day)) {
        return outcome('budget-exhausted');
      }
      const result = await executeTask(t, ctx.transition, { stamp, unattended: true });
      if (result.failed) return outcome('failed');
      await sealDiary(ctx, dayOf(result.receipt.at));
      return outcome('executed', { receipt: result.receipt });
    }); },
    list(){return locked(({current})=>[...current.values()].map(publicTask));},
    control(id,op){return locked(async ({lookup,transition,epoch})=>{
      const t=lookup(id);
      requireThat(Object.hasOwn(commands,op) && commands[op].includes(t.status),'control refused: '+t.status);
      if (op==='grant' && t.authorized || op==='revoke' && !t.authorized) return;
      await transition(t,op,op==='grant'?{grant_epoch:epoch}:{});
    });},
    run(id){return locked(async ({lookup,transition})=>{
      const t=lookup(id); if(t.status==='done')return t.receipt;
      requireThat(t.status==='planned','task '+t.status);
      requireThat(t.authorized,'task permission required');
      const result = await executeTask(t, transition);
      requireThat(!result.failed, 'bundled resource unavailable');
      return result.receipt;
    });},
    // Seal a date, not a cached body. Sources remain authoritative in the journal; each read
    // reconstructs the diary under the lock using CURRENT visibility, also for a past date.
    writeDiary(day=dayOf(clock())){return locked(async ctx=>{
      validateDay(day,ctx.now);
      return await sealDiary(ctx, day) ? diary(ctx, day) : null;
    });},
    readDiary(day=dayOf(clock())){return locked(ctx=>{
      validateDay(day,ctx.now); const marker=ctx.byKey.get(key('diary',[workspace,day]));
      return marker && ctx.proj.active.has(marker.event_id)?diary(ctx,day):null;
    });},
  });
}
function diary({proj,current},day) {
  const scope=proj.view.workspaceId;
  const onDay=row=>row.workspace_id===scope && dayOf(row.occurred_at)===day;
  const recorded_experiences=[...proj.episodes.values()].filter(onDay)
    .map(r=>({id:r.event_id,kind:r.source_kind,title:r.payload.title})); // a recorded account, not proof of objective truth
  const simulated_feelings=proj.usable.filter(r=>r.type==='appraisal' && onDay(r) && proj.episodes.has(r.payload.episode_id))
    .map(r=>({id:r.event_id,cause:r.payload.episode_id,labels:r.payload.emotions.map(e=>e.label)}));
  const ts=[...current.values()];
  const inferences=ts.filter(t=>dayOf(t.created)===day).map(t=>({plan:t.id,source:t.source,topic:t.topic,kind:'interest-suggestion'}));
  // Historical plans are labelled by the day's own journal entries, not retroactively by a later receipt.
  const plans=ts.filter(t=>dayOf(t.created)===day && (!t.receipt || dayOf(t.receipt.at)>day))
    .map(t=>({id:t.id,source:t.source,topic:t.topic,kind:'planned-not-completed-on-this-day'}));
  const receipts=ts.filter(t=>t.receipt && dayOf(t.receipt.at)===day).map(t=>t.receipt);
  const body={day,zone:'UTC',recorded_experiences,simulated_feelings,inferences,plans,receipts};
  return {...body,revision:hash(body)};
}
