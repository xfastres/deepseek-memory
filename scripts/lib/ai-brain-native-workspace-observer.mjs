// Mounted only by the isolated installed-DSH native workspace developer probe.
import assert from 'node:assert/strict';
import { existsSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, realpath, rename } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createRoleWorkspacePreflight } from '../../packages/dsh-memory/host/role-workspace-preflight.js';
import { assertLoopbackNamespace } from './linux-host-launch.mjs';

import { createRoleProjectMembership } from './ai-brain-role-project-membership.mjs';

const syntheticRole = 'ch-0123456789abcdef';
const imaginaryWorkspace = '10000000-0000-4000-8000-000000000001';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;

export const probeChecks = Object.freeze({
  available: Object.freeze(['optional-di-ready','published-uuid','live-header','bound-member','unattached-refusal',
    'archive-retains-membership','unarchive-removes-archive-flag','archive-during-resolution','epoch-change-during-resolution','role-grant-on-native-member','role-grant-withdrawn-during-lookup','moved-directory-refusal','no-rebinding-by-path','registry-lifetime-disposal']),
  missing: Object.freeze(['optional-di-absent','legacy-unbound-unchanged','bound-registry-unavailable']),
});

export const readinessReasons=Object.freeze(['registry-absent','controller-absent','sessions-absent','registry-list-not-ready','ctx-get-error','registry-recheck-error','registry-reference-unstable','ready-marker-exists','ready-marker-write-error']);

async function eventually(find, timeout=12_000) {
  const end=performance.now()+timeout;
  while (performance.now()<end) {
    const value=find();
    if (value) return value;
    await delay(25);
  }
  throw new Error('native probe dependency did not become ready');
}

// Test-only adaptor. Each required service lifetime gets a fresh facade;
// operations still resolve through the active injected context.
export function mountProbeRegistry(ctx) {
  let current;
  const fiber=ctx.inject(['workspaceRegistry'],scoped=>{
    const read=()=>{
      const registry=current===facade&&scoped.get('workspaceRegistry');
      if (!registry) throw new Error('registry lifetime ended');
      return registry;
    };
    const facade=Object.freeze({
      get:(...args)=>read().get(...args),
      list:(...args)=>read().list(...args),
      resolveByPath:(...args)=>read().resolveByPath(...args),
      create:(...args)=>read().create(...args),
      archiveSession:(...args)=>read().archiveSession(...args),
      unarchiveSession:(...args)=>read().unarchiveSession(...args),
      delete:(...args)=>read().delete(...args),
      get archivedSessionIds(){return read().archivedSessionIds;},
    });
    scoped.effect(()=>()=>{
      if(current===facade) current=undefined;
    });
    current=facade;
  });
  return {current:()=>current,fiber};
}

// Pause only the developer fixture's asynchronous path lookup. Everything
// it observes (membership, archive state, and live headers) stays native.
export function gateRegistryResolution(registry) {
  const entered=Promise.withResolvers(), resume=Promise.withResolvers();
  const gated=Object.create(registry,{resolveByPath:{value:async (...args)=>{
    entered.resolve();
    await resume.promise;
    return registry.resolveByPath(...args);
  }}});
  return {registry:gated,entered:entered.promise,release:resume.resolve};
}

async function probeAvailable(ctx, root, check) {
  const mounted=mountProbeRegistry(ctx);
  let native;
  await check('optional-di-ready',async()=>{
    let reason;
    try {
      native=await eventually(()=>{
        let registry,controller,sessions;
        try {
          registry=mounted.current();
          controller=ctx.get('sessionController');
          sessions=ctx.get('sessions');
        } catch { reason='ctx-get-error'; return null; }
        if (!registry) { reason='registry-absent'; return null; }
        if (typeof controller?.create!=='function') { reason='controller-absent'; return null; }
        if (typeof sessions?.get!=='function') { reason='sessions-absent'; return null; }
        try {
          if (Array.isArray(registry.list())) return {registry,controller};
        } catch { /* the published domain may still be opening */ }
        reason='registry-list-not-ready';
        return null;
      });
    } catch { throw Object.assign(new Error('native readiness timeout'),{probeReason:reason}); }
    let observed;
    try { observed=mounted.current(); }
    catch { throw Object.assign(new Error('native registry recheck failed'),{probeReason:'registry-recheck-error'}); }
    if(observed!==native.registry) throw Object.assign(new Error('native registry reference changed'),{
      probeReason:'registry-reference-unstable',
    });
    try { writeFileSync(join(root,'native-root-ready'),'',{flag:'wx'}); }
    catch (error) {
      throw Object.assign(new Error('native readiness marker failed'),{
        probeReason:error?.code==='EEXIST'?'ready-marker-exists':'ready-marker-write-error',
      });
    }
  });
  const {registry,controller}=native;
  const a=join(root,'fixture-a'), b=join(root,'fixture-b');
  await mkdir(a);await mkdir(b);
  let workspace, sessionId, guard;
  await check('published-uuid',async()=>{
    workspace=await registry.create(a,'Identical fixture title');
    const other=await registry.create(b,'Identical fixture title');
    assert.match(workspace.id,uuid);assert.match(other.id,uuid);
    assert.notEqual(workspace.id,other.id);
    assert.equal(workspace.title,other.title);
    assert.equal(registry.get(workspace.id),workspace);
    assert.equal(registry.list().filter(item=>item===workspace).length,1);
    assert.equal(await registry.resolveByPath(a),workspace);
    assert.equal(await workspace.status(),'ok');
    guard=createRoleWorkspacePreflight({
      // Test authority only: no persisted role binding or configuration.
      readScope:()=>({mode:'bound',characterId:syntheticRole,workspaceId:workspace.id,epoch:1}),
      getWorkspaceRegistry:mounted.current,
      getLiveSession:id=>ctx.get('sessions')?.get(id),
    });
    assert.deepEqual(await guard.workspace(),{status:'workspace-ready'});
  });
  await check('live-header',async()=>{
    // Blank native session creation only. Never select a model or prompt.
    ({sessionId}=await controller.create({workspaceId:workspace.id}));
    const live=ctx.get('sessions').get(sessionId);
    assert.ok(live);
    assert.equal(ctx.get('sessions').get(sessionId),live);
    assert.equal(live.header.id,sessionId);
    assert.equal(live.header.origin,undefined);
    assert.equal(live.header.isSeeded,false);
    assert.equal(await realpath(live.header.cwd),workspace.path);
  });
  await check('bound-member',async()=>{
    assert.ok(workspace.sessionIds.includes(sessionId));
    assert.deepEqual(await guard.session(sessionId),{status:'workspace-member'});
  });
  await check('unattached-refusal',async()=>{
    const {sessionId:unattached}=await controller.create({cwd:workspace.path});
    assert.equal(await realpath(ctx.get('sessions').get(unattached).header.cwd),workspace.path);
    assert.ok(!workspace.sessionIds.includes(unattached));
    assert.deepEqual(await guard.session(unattached),{status:'denied',reason:'session-unattached'});
  });
  await check('archive-retains-membership',async()=>{
    await registry.archiveSession(sessionId);
    assert.ok(registry.archivedSessionIds.includes(sessionId));
    assert.ok(workspace.sessionIds.includes(sessionId));
    assert.deepEqual(await guard.session(sessionId),{status:'denied',reason:'session-archived'});
  });
  await check('unarchive-removes-archive-flag',async()=>{
    await registry.unarchiveSession(sessionId);
    assert.ok(!registry.archivedSessionIds.includes(sessionId)&&workspace.sessionIds.includes(sessionId));
    const live=ctx.get('sessions').get(sessionId);
    assert.deepEqual(await guard.session(sessionId),live?{status:'workspace-member'}:
      {status:'denied',reason:'session-unverified'});
  });
  async function duringResolution(mutator) {
    const live=ctx.get('sessions').get(sessionId);
    // The host may unload an unarchived blank session. If so, use a fresh
    // native member rather than pretending a stored header is live.
    if (!live) ({sessionId}=await controller.create({workspaceId:workspace.id}));
    const activeId=sessionId;
    const gated=gateRegistryResolution(registry);
    let epoch=1;
    const dynamicGuard=createRoleWorkspacePreflight({
      readScope:()=>({mode:'bound',characterId:syntheticRole,workspaceId:workspace.id,epoch}),
      getWorkspaceRegistry:()=>mounted.current()===registry?gated.registry:undefined,
      getLiveSession:id=>ctx.get('sessions')?.get(id),
    });
    const pending=dynamicGuard.session(activeId);
    const arrived=await Promise.race([gated.entered.then(()=>true),pending.then(()=>false)]);
    try {
      assert.ok(arrived,'the native path check must already be in flight');
      await mutator(activeId,()=>{epoch+=1;});
    } finally { gated.release(); }
    assert.deepEqual(await pending,{status:'denied',reason:'scope-changed'});
  }
  await check('archive-during-resolution',async()=>{
    await duringResolution(async id=>{
      await registry.archiveSession(id);
      assert.ok(registry.archivedSessionIds.includes(id));
      assert.ok(workspace.sessionIds.includes(id));
    });
    await registry.unarchiveSession(sessionId);
  });
  await check('epoch-change-during-resolution',async()=>{
    await duringResolution((id,advance)=>{
      assert.ok(workspace.sessionIds.includes(id));
      advance();
    });
  });
  // Real registry and blank native sessions. Normal-mode capabilities and
  // role authority are synthetic and never persisted or used for a model step.
  const getLiveSession=id=>ctx.get('sessions')?.get(id);
  const authority=Object.freeze({state:'bound',character_id:syntheticRole,
    native_workspace_id:workspace.id,revision:1});
  const grants=new Map();
  const bridge=(getWorkspaceRegistry=mounted.current)=>createRoleProjectMembership({
    getWorkspaceRegistry,getLiveSession,getNormalSessionGrant:id=>grants.get(id),
  });
  let normalId;
  await check('role-grant-on-native-member',async()=>{
    ({sessionId:normalId}=await controller.create({workspaceId:workspace.id}));
    const {sessionId:ungrantedId}=await controller.create({workspaceId:workspace.id});
    const normal=getLiveSession(normalId);
    assert.ok(normal && workspace.sessionIds.includes(normalId) && workspace.sessionIds.includes(ungrantedId));
    assert.equal(await realpath(getLiveSession(ungrantedId).header.cwd),workspace.path);
    const guardMembership=bridge();
    grants.set(normalId,Object.freeze({authority,session:normal}));
    assert.equal(await guardMembership({authority,kind:'session',sessionId:normalId}),true);
    assert.equal(await guardMembership({authority,kind:'session',sessionId:ungrantedId}),false);
    assert.equal(await guardMembership({authority:{...authority,revision:2},kind:'session',sessionId:normalId}),false);
  });
  await check('role-grant-withdrawn-during-lookup',async()=>{
    const paused=gateRegistryResolution(registry);
    const guardMembership=bridge(()=>mounted.current()===registry?paused.registry:undefined);
    const pending=guardMembership({authority,kind:'session',sessionId:normalId});
    try {
      assert.equal(await Promise.race([paused.entered.then(()=>true),pending.then(()=>false)]),true);
      grants.delete(normalId);
    } finally { paused.release(); }
    assert.equal(await pending,false);
    const live=getLiveSession(normalId);
    assert.ok(live);
    grants.set(normalId,Object.freeze({authority,session:live}));
    await registry.archiveSession(normalId);
    assert.equal(await bridge()({authority,kind:'session',sessionId:normalId}),false);
  });
  await check('moved-directory-refusal',async()=>{
    const moved=join(root,'fixture-moved');
    await rename(a,moved);
    try {
      assert.equal(registry.get(workspace.id),workspace);
      assert.equal(await workspace.status(),'missing-dir');
      assert.deepEqual(await guard.workspace(),{status:'denied',reason:'workspace-unavailable'});
    } finally { await rename(moved,a); }
  });
  await check('no-rebinding-by-path',async()=>{
    assert.equal(await registry.delete(workspace.id),true);
    const replacement=await registry.create(a,'Identical fixture title');
    assert.notEqual(replacement.id,workspace.id);
    assert.equal(registry.get(workspace.id),undefined);
    assert.deepEqual(await guard.workspace(),{status:'denied',reason:'workspace-unregistered'});
  });
  await check('registry-lifetime-disposal',async()=>{
    await mounted.fiber.dispose();
    assert.equal(mounted.current(),undefined);
    assert.throws(()=>registry.list(),/lifetime ended/u);
    assert.deepEqual(await guard.workspace(),{status:'denied',reason:'registry-unavailable'});
  });
}

async function probeMissing(ctx, root, check) {
  const getWorkspaceRegistry=()=>ctx.get('workspaceRegistry');
  await check('optional-di-absent',async()=>{
    // The globally visible registry has already started. The optional reader
    // in the single-service isolate still applies, without injecting it.
    await eventually(()=>existsSync(join(root,'native-root-ready')));
    assert.equal(getWorkspaceRegistry(),undefined);
  });
  await check('legacy-unbound-unchanged',async()=>{
    const guard=createRoleWorkspacePreflight({readScope:()=>({mode:'legacy-unbound'}),getWorkspaceRegistry});
    assert.deepEqual(await guard.workspace(),{status:'legacy-unbound'});
  });
  await check('bound-registry-unavailable',async()=>{
    const guard=createRoleWorkspacePreflight({
      readScope:()=>({mode:'bound',characterId:syntheticRole,workspaceId:imaginaryWorkspace,epoch:1}),
      getWorkspaceRegistry,
    });
    assert.deepEqual(await guard.workspace(),{status:'denied',reason:'registry-unavailable'});
  });
}

export function applyNativeProbe(ctx, mode) {
  const root=realpathSync(process.cwd());
  if (!Object.hasOwn(probeChecks,mode) || !basename(root).startsWith('ai-brain-native-workspace-') ||
      process.env.AI_BRAIN_NATIVE_WORKSPACE_PROBE!=='1' || process.env.DSH_HOME!==join(root,'home','.dsh') ||
      !existsSync(join(root,'owned-synthetic-fixture'))) throw new Error('refusing native workspace probe outside an isolated fixture');
  assertLoopbackNamespace();
  if (mode==='available') {
    const refuseModel=()=>{
      writeFileSync(join(root,'unexpected-model-step'),'blocked\n');
      throw new Error('synthetic workspace probe must never run a model step');
    };
    ctx.on('agent/pre-step',refuseModel);
    ctx.on('llm/stream',refuseModel);
  }
  let phase='startup';
  const checks=[];
  const check=async (name,run)=>{
    phase=name;
    await run();checks.push(name);
  };
  const receipt=body=>{
    const path=join(root,'native-receipt-'+mode+'.json');
    writeFileSync(path+'.tmp',JSON.stringify(body),{flag:'wx'});
    renameSync(path+'.tmp',path);
  };
  void (async()=>{
    try {
      await (mode==='available'?probeAvailable:probeMissing)(ctx,root,check);
      receipt({mode,ok:true,checks});
    } catch (error) {
      // Do not log assertion messages (they may contain native IDs/paths).
      const diagnostic=readinessReasons.includes(error?.probeReason)?error.probeReason:undefined;
      receipt({mode,ok:false,phase,kind:error?.code==='ERR_ASSERTION'?'assertion':'runtime',...(diagnostic?{diagnostic}:{})});
    }
  })();
}
