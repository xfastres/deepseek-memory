import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoleWorkspacePreflight } from '../host/role-workspace-preflight.js';

const characterId = 'ch-0123456789abcdef';
const workspaceId = '10000000-0000-4000-8000-000000000001';
const otherId = '20000000-0000-4000-8000-000000000002';
const sessionId = 'role-session-native';
const privatePath = process.platform === 'win32' ? 'C:\\not-for-output\\private-album' : '/not-for-output/private-album';
const otherPath = process.platform === 'win32' ? 'C:\\some-other-project' : '/some-other-project';
const privateTitle = '//not-for-output/private-album';
const deny = reason => ({ status: 'denied', reason });

function setup() {
  const state = {
    scope: { mode: 'bound', characterId, workspaceId, epoch: 1 },
    archived: [], publication: [], lookup: [], status: 'ok', resolved: undefined,
  };
  const workspace = {
    id: workspaceId, path: privatePath, updatedAt: '2026-12-08T10:00:00.000Z',
    get title() { throw new Error(privateTitle); },
    sessionIds: [sessionId],
    async status() { state.lookup.push(['status']); return state.status; },
    async attachSession() { assert.fail('preflight cannot attach'); },
  };
  const differentWorkspace = {
    id: otherId, path: otherPath,
    get title() { throw new Error(privateTitle); },
    get sessionIds() { assert.fail('do not inspect another project’s membership'); },
  };
  const session = {
    header: { id: sessionId, cwd: privatePath, isSeeded: false },
    get events() { assert.fail('do not read the event log'); },
    snapshotEvents() { assert.fail('do not read chat history'); },
  };
  state.live = session;
  state.publication = [workspace, differentWorkspace];
  state.entity = workspace;
  state.registry = {
    get(id) {
      state.lookup.push(['get', id]);
      return id === workspaceId ? state.entity : differentWorkspace;
    },
    list() { state.lookup.push(['list']); return state.publication; },
    get archivedSessionIds() { return state.archived; },
    async resolveByPath(path) {
      state.lookup.push(['resolveByPath', path]);
      return state.resolved ?? (path === workspace.path ? workspace : differentWorkspace);
    },
    create() { assert.fail('preflight cannot create'); },
    delete() { assert.fail('preflight cannot delete'); },
  };
  const guard = createRoleWorkspacePreflight({
    readScope: () => state.scope,
    getWorkspaceRegistry: () => state.registry,
    getLiveSession(id) {
      state.lookup.push(['live', id]);
      return state.live;
    },
  });
  return { guard, workspace, differentWorkspace, session, state };
}

test('explicit legacy-unbound state needs neither registry nor session service; it is not a permit', async () => {
  const guard = createRoleWorkspacePreflight({
    readScope: () => ({ mode: 'legacy-unbound' }),
    getWorkspaceRegistry: () => assert.fail('legacy scope must not touch workspaceRegistry'),
    getLiveSession: () => assert.fail('legacy scope must not touch sessions'),
  });
  assert.deepEqual(await guard.workspace(), { status: 'legacy-unbound' });
  assert.deepEqual(await guard.session(sessionId), { status: 'legacy-unbound' });
});

test('a missing or invalid scope never falls back to a path, default workspace or legacy mode', async () => {
  const valid = { mode: 'bound', characterId, workspaceId, epoch: 1 };
  for (const scope of [
    null, undefined, {}, Promise.resolve(valid), { mode: 'legacy-unbound', workspaceId },
    { ...valid, characterId: 'unverified-role' }, { ...valid, workspaceId: 'default' },
    { ...valid, workspaceId: 'ws-a8b3e5c531ec3467' }, { ...valid, workspaceId: privatePath },
    { ...valid, epoch: 0 }, { ...valid, epoch: '1' }, { ...valid, cwd: privatePath },
  ]) {
    const guard = createRoleWorkspacePreflight({
      readScope: () => scope,
      getWorkspaceRegistry: () => assert.fail('invalid scope cannot reach a registry'),
    });
    assert.deepEqual(await guard.workspace(), deny('scope-unverified'));
  }
  const faulty = createRoleWorkspacePreflight({ readScope() { throw new Error(privatePath); } });
  assert.deepEqual(await faulty.workspace(), deny('scope-unverified'));
});

test('the preflight only looks up the trusted persisted binding; it projects no paths, titles, or ids', async () => {
  const { guard, state } = setup();
  assert.deepEqual(await guard.workspace({ workspaceId: otherId, cwd: '/different-project' }), { status: 'workspace-ready' });
  assert.ok(state.lookup.filter(([verb]) => verb === 'get').every(([, id]) => id === workspaceId));
  assert.ok(state.lookup.some(([verb, path]) => verb === 'resolveByPath' && path === privatePath));
  assert.ok(!state.lookup.some(([verb]) => verb === 'live'));
  assert.deepEqual(await guard.session(sessionId, { workspaceId: otherId, cwd: '/different-project' }), { status: 'workspace-member' });
});

test('missing, duplicate, and not-yet-published registry records fail closed', async () => {
  {
    const { guard, state } = setup();
    state.registry = null;
    assert.deepEqual(await guard.workspace(), deny('registry-unavailable'));
  }
  {
    const { guard, state } = setup();
    state.registry.list = () => { throw new Error(privatePath); };
    assert.deepEqual(await guard.workspace(), deny('registry-unavailable'));
  }
  for (const change of [
    ({ state }) => { state.entity = undefined; },
    ({ state, differentWorkspace }) => { state.publication = [differentWorkspace]; },
    ({ state, workspace }) => { state.publication.push({ id: workspace.id }); },
    ({ state, workspace }) => { state.publication = [{ id: workspace.id }]; },
  ]) {
    const fixture = setup();
    change(fixture);
    assert.deepEqual(await fixture.guard.workspace(), deny('workspace-unregistered'));
  }
});

test('a directory removed on disk is not ready even if native accounting still lists the session', async t => {
  const { guard, workspace, session, state } = setup();
  const temp = await mkdtemp(join(tmpdir(), 'role-workspace-preflight-'));
  t.after(() => rm(temp, { recursive: true, force: true }));
  workspace.path = await realpath(temp);
  session.header.cwd = workspace.path;
  workspace.status = async () => {
    try { return (await stat(workspace.path)).isDirectory() ? 'ok' : 'missing-dir'; }
    catch { return 'missing-dir'; }
  };
  // This is a lightweight fixture of rc.5’s uncached directory status plus
  // separately persistent sessionIds; it is not a DSH host install.
  await rename(temp, temp + '-moved');
  t.after(() => rm(temp + '-moved', { recursive: true, force: true }));
  assert.deepEqual(state.entity.sessionIds, [sessionId]);
  assert.deepEqual(await guard.session(sessionId), deny('workspace-unavailable'));
});

test('even a canonical matching directory cannot prove an unattached or archived session is eligible', async () => {
  for (const [change, reason] of [
    [({ workspace }) => { workspace.sessionIds = []; }, 'session-unattached'],
    [({ state }) => { state.archived = [sessionId]; }, 'session-archived'],
    [({ state }) => { state.archived = undefined; }, 'registry-unavailable'],
  ]) {
    const fixture = setup();
    change(fixture);
    assert.deepEqual(await fixture.guard.session(sessionId), deny(reason));
    assert.ok(!fixture.state.lookup.some(([verb]) => verb === 'resolveByPath' || verb === 'live'));
  }
});

test('live native header checks reject unknown ids, subagents, inherited logs and missing cwd', async () => {
  const { guard, state, session } = setup();
  for (const id of ['', privatePath, ' x', null]) {
    assert.deepEqual(await guard.session(id), deny('session-unverified'));
  }
  assert.equal(state.lookup.length, 0, 'invalid target cannot cause registry or filesystem reads');
  for (const header of [
    null, { id: 'different-session', cwd: privatePath, isSeeded: false },
    { ...session.header, isSeeded: true }, { ...session.header, origin: 'subagent' },
    { ...session.header, origin: 'web' }, { ...session.header, cwd: undefined },
    { ...session.header, cwd: 'relative/path' },
  ]) {
    state.live = header === null ? null : { header };
    assert.deepEqual(await guard.session(sessionId), deny('session-unverified'));
  }
  state.live = session;
  state.resolved = setup().differentWorkspace;
  assert.deepEqual(await guard.session(sessionId), deny('workspace-unavailable'),
    'a stale membership index must not override the trusted current canonical path');
});

function deferred() {
  let release, started;
  const entered = new Promise(resolve => { started = resolve; });
  const wait = new Promise(resolve => { release = resolve; });
  return { entered, release, pause: value => { started(); return wait.then(() => value); } };
}

for (const operation of ['status', 'resolveByPath']) {
  test(`rechecks role, native registry and session after awaited ${operation}`, { timeout: 3000 }, async () => {
    const changes = [
      ({ state }) => { state.scope.epoch++; },
      ({ state }) => { state.scope.characterId = 'ch-fedcba9876543210'; },
      ({ state }) => { state.scope = { mode: 'legacy-unbound' }; },
      ({ state }) => { state.registry = null; },
      ({ state }) => { state.entity = undefined; },
      ({ state, differentWorkspace }) => { state.publication = [differentWorkspace]; },
      ({ state, workspace }) => { state.entity = Object.create(workspace); state.publication = [state.entity]; },
      ({ workspace }) => { workspace.updatedAt = '2026-12-08T10:10:00.000Z'; },
      ({ state }) => { state.archived.push(sessionId); },
      ({ workspace }) => { workspace.sessionIds = []; },
      ({ state }) => { state.live = undefined; },
      ({ session }) => { session.header.cwd = otherPath; },
    ];
    for (const change of changes) {
      const fixture = setup(), { guard, state, workspace } = fixture;
      const gate = deferred();
      if (operation === 'status') workspace.status = () => gate.pause('ok');
      else state.registry.resolveByPath = () => gate.pause(workspace);
      const admitted = guard.session(sessionId);
      await gate.entered;
      change(fixture);
      gate.release();
      assert.deepEqual(await admitted, deny('scope-changed'));
    }
  });
}

test('a symlink-style move during status is noticed by canonical identity, not old registry membership',async()=>{
  const { guard, workspace, differentWorkspace, state }=setup();
  const gate=deferred();
  workspace.status=()=>gate.pause('ok'); // a link can still point to an existing directory
  const pending=guard.session(sessionId);
  await gate.entered;
  state.resolved=differentWorkspace;
  gate.release();
  assert.deepEqual(await pending,deny('workspace-unavailable'));
});

test('a disappeared directory during canonical lookup fails even if that lookup retained the old identity',async()=>{
  const { guard, workspace, state }=setup();
  const gate=deferred();
  state.registry.resolveByPath=()=>gate.pause(workspace);
  const pending=guard.session(sessionId);
  await gate.entered;
  state.status='missing-dir';
  gate.release();
  assert.deepEqual(await pending,deny('workspace-unavailable'));
});

test('misconfigured asynchronous authority readers deny without leaking the private rejection',async()=>{
  const reject=()=>Promise.reject(new Error(privatePath));
  assert.deepEqual(await createRoleWorkspacePreflight({readScope:reject}).workspace(),deny('scope-unverified'));
  const {state}=setup();
  assert.deepEqual(await createRoleWorkspacePreflight({
    readScope:()=>state.scope,getWorkspaceRegistry:reject,
  }).workspace(),deny('registry-unavailable'));
  assert.deepEqual(await createRoleWorkspacePreflight({
    readScope:()=>state.scope,getWorkspaceRegistry:()=>state.registry,getLiveSession:reject,
  }).session(sessionId),deny('session-unverified'));
  await new Promise(resolve=>setImmediate(resolve));
});

test('cancellation and a failed asynchronous lookup do not produce an admission or leak error details', async () => {
  {
    const { guard, workspace, state } = setup();
    const service = state.registry;
    const signal = new AbortController();
    signal.abort();
    assert.deepEqual(await guard.workspace({ signal: signal.signal }), deny('aborted'));
    assert.deepEqual(state.lookup, []);
    service.resolveByPath = async () => { throw new Error(privatePath); };
    assert.deepEqual(await guard.workspace(), deny('workspace-unavailable'));
    workspace.status = () => { throw new Error(privateTitle); };
    assert.deepEqual(await guard.workspace(), deny('workspace-unavailable'));
  }
  {
    const { guard, workspace } = setup();
    const signal = new AbortController(), gate = deferred();
    workspace.status = () => gate.pause('ok');
    const running = guard.session(sessionId, { signal: signal.signal });
    await gate.entered;
    signal.abort();gate.release();
    assert.deepEqual(await running, deny('aborted'));
  }
});
