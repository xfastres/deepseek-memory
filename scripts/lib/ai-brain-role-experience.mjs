// Acceptance-only Cordis observer. It invokes the same workbench reader as the
// Memory route, but does not drive the browser/desktop or call a real model.
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { calendarDay } from '../../packages/character-core/src/index.js';
import { apply as applyCharacter, inject as characterInject, name } from '../../packages/dsh-memory/character-host.js';
import { normalizeWorkspaceId, normalizeEventTimestamp } from '../../packages/dsh-memory/host/message-provenance.js';

export { name };
export const inject = [...characterInject, 'sessions', 'sessionController', 'workspaceRegistry'];
export const story = Object.freeze({
  name: '小满',
  detail: '窗边的蓝色风铃',
  first: '今天我们一起修好了窗边的蓝色风铃，给它换了一根蓝绳。',
  followUp: '还记得上次吗？你叫什么名字？',
});
const textOf = content => typeof content === 'string' ? content : Array.isArray(content)
  ? content.map(block => typeof block?.text === 'string' ? block.text : '').join('') : '';
const characterBlock = /<(character_card|character_contract|character_state_note|character_diary_summary)\b[^>]*>[\s\S]*?<\/\1>/gu;

const digest = text => createHash('sha256').update(text.replace(/\r\n/gu,'\n'),'utf8').digest('hex');
const rolesWithContext = new Set(['system','developer','user']);

// Compare the actual host-authored runtime-context XML against what reached
// the loopback provider. Do not accept an arbitrary matching token or echo.
export function roleContextEvidence(text) {
  const contracts=[], cards=[], diaries=[];
  for (const match of text.matchAll(characterBlock)) {
    const [block,tag] = match;
    const end = block.indexOf('>');
    if (!/\bdata_only="true"/u.test(block.slice(0,end))) continue;
    const content=block.slice(end+1,block.lastIndexOf('</'));
    if (tag==='character_card' && content.split('\n').some(line=>line.trim()==='Character: '+story.name)) cards.push(digest(block));
    if (tag==='character_diary_summary' && content.includes(story.detail)) diaries.push(digest(block));
    if (tag==='character_contract' && content.includes('Introduce yourself by the Character name when asked')) contracts.push(digest(block));
  }
  return {contracts,cards,diaries};
}

export function inspectRoleRequest(body) {
  let messages;
  try { ({messages}=JSON.parse(body)); } catch { return { parsed:false }; }
  if (!Array.isArray(messages) || !messages.length) return { parsed:false };
  const text = messages.map(m=>textOf(m?.content));
  const users = text.filter((_,i)=>messages[i]?.role==='user');
  const blocks = text.filter((_,i)=>rolesWithContext.has(messages[i]?.role)).map(roleContextEvidence);
  return {
    parsed:true,
    firstInput:users.filter(s=>s===story.first).length,
    freshInput:users.filter(s=>s===story.followUp).length,
    contracts:[...new Set(blocks.flatMap(row=>row.contracts))],
    cards:[...new Set(blocks.flatMap(row=>row.cards))],
    diaries:[...new Set(blocks.flatMap(row=>row.diaries))],
    detailOutsideCharacterContext:text.some((s,i)=>
      (rolesWithContext.has(messages[i]?.role)?s.replace(characterBlock,''):s).includes(story.detail)),
  };
}

export function roleExperienceChecks(boot) {
  const event = kind => boot.events.find(row=>row.kind===kind);
  const first = event('role-experience-first-turn'), diary = event('role-experience-diary');
  const fresh = event('role-experience-fresh-turn');
  const ownerSetup=event('role-experience-owner-setup');
  const [start, next] = boot.requests.map(row=>row.namedExperience);
  return {
    // The RC.5 Web host exits 130 after the probe explicitly requests SIGINT.
    isolatedHostCompleted:(boot.exit===0 || boot.exit===130) && !boot.timedOut &&
      boot.traceSummary.guardUnavailable===0 && !!event('role-experience-done'),
    ownerCreatedAndActivated: ownerSetup?.freshSetup===true &&
      ownerSetup?.named===true && ownerSetup?.workspaceBound===true &&
      ownerSetup?.activationRequired===true && ownerSetup?.activated===true,
    firstCompletedInteractiveTurn:first?.completed===true &&
      first?.verifiedUserOnly===true && first?.ownerAuthorized===true,
    namedSameDayDiaryWithSource:typeof diary?.day==='string' && diary.named===true && diary.sameDay===true &&
      diary.containsDetail===true && diary.linkableSource===true,
    newCompletedInteractiveSession:fresh?.completed===true && fresh?.distinctSession===true &&
      fresh?.verifiedUserOnly===true && fresh?.ownerAuthorized===true,
    exactlyTwoActualLocalChatPosts:boot.requests.length===2 &&
      boot.requests.every(row=>row.method==='POST' && row.path==='/v1/chat/completions' && row.namedExperience?.parsed===true),
    firstPostHadOriginalPrompt:start?.firstInput===1 && start?.freshInput===0,
    nextPromptDidNotSupplyOrInheritDetail:next?.freshInput===1 && next?.firstInput===0 &&
      next?.detailOutsideCharacterContext===false,
    actualNextPostHadSelfIntroductionContract:next?.contracts?.some(hash=>fresh?.contracts?.includes(hash))===true,
    actualNextPostHadNamedRoleAndDiaryDetail:next?.cards?.some(hash=>fresh?.cards?.includes(hash))===true &&
      next?.diaries?.some(hash=>fresh?.diaries?.includes(hash))===true,
  };
}

async function waitTurn(webSession, prompt, timeoutMs=8000) {
  const end = Date.now() + timeoutMs;
  let seq = 0, trustedUsers = 0, matching = 0;
  const contracts=new Set(), cards=new Set(), diaries=new Set();
  while (Date.now() < end) {
    for (let row; (row = webSession.eventAt(seq)); seq++) {
      const source = row.data?.source;
      if (row.type === 'user/message' && source?.kind === 'user' && typeof source.rpcId === 'string') {
        trustedUsers++;
        if (textOf(row.data.content) === prompt) matching++;
      }
      if (row.type === 'user/message' && source?.kind === 'runtime-context') {
        const accepted=roleContextEvidence(textOf(row.data.content));
        for (const hash of accepted.contracts) contracts.add(hash);
        for (const hash of accepted.cards) cards.add(hash);
        for (const hash of accepted.diaries) diaries.add(hash);
      }
      if (row.type === 'turn/end') return {
        completed:row.data?.reason?.kind==='completed', verifiedUserOnly:trustedUsers===1 && matching===1,
        completedAt:normalizeEventTimestamp(row.time),contracts:[...contracts],cards:[...cards],diaries:[...diaries],
      };
    }
    await sleep(25);
  }
  return {completed:false,verifiedUserOnly:false,completedAt:null};
}

const configWorkspace=()=> 'ws-'+process.env.DSH_M2_1_WS_HASH;

export function defaultScopeChecks(boot) {
  const checked = roleExperienceChecks(boot);
  delete checked.namedSameDayDiaryWithSource;
  delete checked.exactlyTwoActualLocalChatPosts;
  const read = kind => boot.events.find(row => row.kind === kind);
  const diagnostic = read('role-experience-default-scope');
  const separate = read('role-experience-unrelated-turn');
  const unrelated = boot.requests[2]?.namedExperience;
  return {
    ...checked,
    observedUnconfiguredWorkbench: diagnostic?.sameRole === true && typeof diagnostic?.containsDetail === 'boolean',
    cwdHasSourceLinkedDiary: diagnostic?.cwdHasSourceLinkedDiary === true,
    unrelatedPartitionDidNotContainTheStory: diagnostic?.unrelatedPartitionDidNotContainTheStory === true,
    unrelatedCompletedNewTurn: separate?.completed === true && separate?.verifiedUserOnly === true && separate?.distinctSession === true,
    exactlyThreeLoopbackPosts: boot.requests.length === 3 &&
      boot.requests.every(row => row.method === 'POST' && row.path === '/v1/chat/completions' && row.namedExperience?.parsed === true),
    unrelatedPostDidNotContainTheStory: unrelated?.freshInput === 1 && unrelated?.firstInput === 0 &&
      unrelated?.diaries?.length === 0 && unrelated?.detailOutsideCharacterContext === false,
  };
}

async function run(ctx, adapter, timeZone, record, openRoleSession) {
  const model = {provider:'probe-loopback',model:'probe-model'};
  const defaultScope = process.env.DSH_M2_ROLE_DEFAULT_SCOPE === '1';
  const originalCwd = process.cwd();
  const projectRoot=join(originalCwd,'ai-brain-role-project');
  mkdirSync(projectRoot,{recursive:true});
  const registry=ctx.get('workspaceRegistry');
  const workspace=await registry.create(projectRoot,'AI Brain role acceptance');
  const workspaceId=workspace.id;
  let unrelatedWorkspace=null;
  if(defaultScope) {
    const unrelatedRoot=join(originalCwd,'separate-fixture-project');
    mkdirSync(unrelatedRoot,{recursive:true});
    unrelatedWorkspace=await registry.create(unrelatedRoot,'AI Brain unrelated acceptance');
  }
  const send = async prompt => {
    const opened=await openRoleSession();
    if(opened.result?.opened!==true || typeof opened.sessionId!=='string' || !opened.sessionId) {
      throw new Error('native role session was not opened');
    }
    const sessionId=opened.sessionId;
    await ctx.sessionController.selectModel({sessionId,...model});
    const webSession=ctx.sessions.get(sessionId);
    if(!webSession)throw new Error('native role session is not live');
    await ctx.sessionController.prompt({
      sessionId,mode:'queue',requestId:sessionId+'-prompt',
      content:[{type:'text',text:prompt}],
    },AbortSignal.timeout(5000));
    const turn=await waitTurn(webSession,prompt);
    return {...turn,id:sessionId,session:webSession,ownerAuthorized:true};
  };
  const sendUnrelated = async prompt => {
    const created=await ctx.sessionController.create({workspaceId:unrelatedWorkspace.id});
    const sessionId=created.sessionId;
    await ctx.sessionController.selectModel({sessionId,...model});
    const webSession=ctx.sessions.get(sessionId);
    if(!webSession)throw new Error('unrelated native session is not live');
    await ctx.sessionController.prompt({
      sessionId,mode:'queue',requestId:sessionId+'-prompt',
      content:[{type:'text',text:prompt}],
    },AbortSignal.timeout(5000));
    const turn=await waitTurn(webSession,prompt);
    return {...turn,id:sessionId,session:webSession,ownerAuthorized:false};
  };
  const setup=await adapter.readWorkbench();
  const created=await adapter.createRole({name:story.name,preset:'curious',relationship:'friend',locale:'zh-CN'});
  const bound=await adapter.createRole({mode:'bind-workspace',nativeWorkspaceId:workspaceId,expectedRevision:0});
  const inactive=await adapter.readWorkbench();
  const activation=await adapter.createRole({mode:'activate'});
  const active=await adapter.readWorkbench();
  const birth={freshSetup:setup.setup?.required===true,named:created.name===story.name&&active.character?.name===story.name,
    workspaceBound:bound.state==='bound'&&bound.native_workspace_id===workspaceId&&inactive.nativeWorkspaceBinding?.state==='bound',
    activationRequired:inactive.activationAvailable===true,
    activated:activation.activated===true&&active.activationAvailable===false};
  record('role-experience-owner-setup',birth);
  if(!Object.values(birth).every(Boolean))return;
  const first=await send(story.first);
  record('role-experience-first-turn',{completed:first.completed,verifiedUserOnly:first.verifiedUserOnly,
    ownerAuthorized:first.ownerAuthorized});
  if (!first.completed || !first.verifiedUserOnly || !first.completedAt) return;
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const day=calendarDay(first.completedAt,zone);
  if (defaultScope) {
    const includesStory = diary => diary?.paragraphs?.some(text => text.includes(story.detail)) === true;
    const core = await adapter.open();
    const readLocal = id => core.readDiaryWorkbench({day,workspaceId:normalizeWorkspaceId(id),routeView:'local'});
    let scoped;
    const deadline = Date.now() + 6000;
    do {
      await adapter.drainPendingWrites();
      scoped = await readLocal(workspaceId);
      if (includesStory(scoped.diary)) break;
      await sleep(40);
    } while (Date.now() < deadline);
    const [standard, unrelated] = await Promise.all([adapter.readWorkbench({day}), readLocal(unrelatedWorkspace.id)]);
    const source = scoped.diary?.linkedExperiences?.find(row => row.kind === 'user_stated' &&
      row.day === day && row.title.includes(story.detail));
    record('role-experience-default-scope',{
      sameRole: standard.character?.name === story.name,
      containsDetail: includesStory(standard.diary),
      cwdHasSourceLinkedDiary: scoped.diary?.day === day && includesStory(scoped.diary) &&
        !!source && scoped.diary.sources.some(row => row.id === source.id),
      unrelatedPartitionDidNotContainTheStory: !includesStory(unrelated.diary),
    });
  } else {
    let status;
    const deadline=Date.now()+6000;
    do {
      await adapter.drainPendingWrites();
      try {
        const page=await adapter.readWorkbench({day});
        const diary=page.diary;
        const source=diary?.linkedExperiences?.find(row=>row.kind==='user_stated' && row.day===day && row.title.includes(story.detail));
        status={day,named:page.character?.name===story.name,sameDay:diary?.day===day && diary?.zone===zone,
          containsDetail:diary?.paragraphs?.some(p=>p.includes(story.detail))===true,
          linkableSource:!!source && diary.sources.some(row=>row.id===source.id)};
        if (status.named && status.sameDay && status.containsDetail && status.linkableSource) break;
      } catch {
        // Write commits asynchronously. A timeout or unavailable workbench does
        // not count as a positive result and is never replaced by a fixture.
      }
      await sleep(40);
    } while (Date.now() < deadline);
    record('role-experience-diary',status ?? {day,available:false});
    if (!(status?.named && status.sameDay && status.containsDetail && status.linkableSource)) return;
  }
  if(process.env.DSH_M2_ROLE_REFLECTION==='1'){
    const core=await adapter.open();
    const projected=await core.compile('',{workspaceId,routeView:'local',roleReflection:true});
    record('role-experience-reflection',{persisted:projected.xml.includes('蓝绳修复计划已完成'),feeling:projected.xml.includes('开心')});
  }
  const fresh=await send(story.followUp);
  record('role-experience-fresh-turn',{
    completed:fresh.completed,verifiedUserOnly:fresh.verifiedUserOnly,ownerAuthorized:fresh.ownerAuthorized,
    distinctSession:fresh.id!==first.id && fresh.session!==first.session,
    contracts:fresh.contracts ?? [],cards:fresh.cards ?? [],diaries:fresh.diaries ?? [],
  });
  if(defaultScope) {
    const unrelated=await sendUnrelated(story.followUp);
    record('role-experience-unrelated-turn',{
      completed:unrelated.completed,verifiedUserOnly:unrelated.verifiedUserOnly,
      distinctSession:unrelated.id!==first.id&&unrelated.id!==fresh.id&&unrelated.session!==fresh.session,
    });
  }
}

export function apply(ctx, config) {
  if (process.env.DSH_M2_1_BOOT_MODE !== 'experience') throw new Error('isolated role probe only');
  const record = (kind, fields={}) => appendFileSync(join(process.env.DSH_HOME, 'm2-1-acceptance.jsonl'),
    JSON.stringify({kind,...fields})+'\n');
  let openedSessionId=null;
  const adapter=applyCharacter(ctx,{...config,
    getUiWorkspace:()=>({openSession:async sessionId=>{openedSessionId=sessionId;}}),
  });
  if (!adapter) throw new Error('character host not mounted');
  const openRoleSession=async()=>{
    openedSessionId=null;
    const result=await adapter.createRole({mode:'open-role-session'});
    return {result,sessionId:openedSessionId};
  };
  const timer=setTimeout(()=>{
    void run(ctx,adapter,config.timeZone,record,openRoleSession)
      .then(()=>record('role-experience-done'))
      .catch(()=>record('role-experience-error'))
      .finally(()=>setTimeout(()=>process.emit('SIGINT'),150));
  },150);
  ctx.effect(()=>()=>clearTimeout(timer));
}
