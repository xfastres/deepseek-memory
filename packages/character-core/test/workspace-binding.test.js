import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CharacterCore } from '../src/index.js';
import { repository } from '../fixtures/synthetic.js';

const firstWorkspace = '10000000-0000-4000-8000-000000000001';
const secondWorkspace = '10000000-0000-4000-8000-000000000002';
const partition = 'ws-0123456789abcdef';

test('native Workspace binding is durable, revisioned and independent of Character ID', async () => {
  const path = await mkdtemp(join(tmpdir(),'character-binding-'));
  let core;
  try {
    core = await CharacterCore.open(path,{bornName:'Atlas'});
    const identity = await core.identity();
    const initial = await core.readWorkspaceBinding();
    assert.deepEqual(initial,{schema:'character/workspace-binding@1',state:'unbound',
      character_id:identity.character_id,revision:0,session_grants:[]});

    const bound = await core.bindWorkspace({nativeWorkspaceId:firstWorkspace,workspaceId:partition,
      expectedRevision:0,boundAt:'2026-12-11T10:00:00.000Z'});
    assert.equal(bound.state,'bound');
    assert.equal(bound.native_workspace_id,firstWorkspace);
    assert.equal(bound.workspace_id,partition);
    assert.equal(bound.revision,1);
    assert.deepEqual(bound.session_grants,[]);
    assert.equal((await core.identity()).character_id,identity.character_id,
      'binding must not change Character ID or the identity root');
    const granted = await core.grantWorkspaceSession({sessionId:'sess-authorized-1',expectedRevision:1,
      grantedAt:'2026-12-11T10:00:30.000Z'});
    assert.equal(granted.revision,1,'session grants do not change the workspace binding epoch');
    assert.deepEqual(granted.session_grants,[{session_id:'sess-authorized-1',binding_revision:1,
      granted_at:'2026-12-11T10:00:30.000Z'}]);
    await assert.rejects(core.bindWorkspace({nativeWorkspaceId:secondWorkspace,workspaceId:partition,
      expectedRevision:1,boundAt:'2026-12-11T10:01:00.000Z'}),/unbind character workspace/);
    await assert.rejects(core.bindWorkspace({nativeWorkspaceId:firstWorkspace,workspaceId:partition,
      expectedRevision:0,boundAt:'2026-12-11T10:01:00.000Z'}),/revision conflict/);

    await core.close();
    core = undefined;
    core = await CharacterCore.open(path,{requireExisting:true});
    const reopenedBinding=await core.readWorkspaceBinding();
    assert.equal(reopenedBinding.state,'bound');
    assert.deepEqual(reopenedBinding.session_grants,granted.session_grants);
    const revoked=await core.revokeWorkspaceSession({sessionId:'sess-authorized-1',expectedRevision:1});
    assert.deepEqual(revoked.session_grants,[]);
  } finally {
    await core?.close();
    await rm(path,{recursive:true,force:true,maxRetries:5,retryDelay:50});
  }
});

test('unbind advances the epoch and a later bind cannot reuse an earlier revision', async t => {
  const {core} = await repository(t,{bornName:'Atlas'});
  const bound = await core.bindWorkspace({nativeWorkspaceId:firstWorkspace,workspaceId:partition,
    expectedRevision:0,boundAt:'2026-12-11T10:00:00.000Z'});
  const unbound = await core.unbindWorkspace({expectedRevision:bound.revision,
    unboundAt:'2026-12-11T10:02:00.000Z'});
  assert.equal(unbound.state,'unbound');
  assert.equal(unbound.revision,2);
  assert.equal(unbound.native_workspace_id,null);
  assert.deepEqual(unbound.session_grants,[]);
  const rebound = await core.bindWorkspace({nativeWorkspaceId:secondWorkspace,workspaceId:'ws-fedcba9876543210',
    expectedRevision:unbound.revision,boundAt:'2026-12-11T10:03:00.000Z'});
  assert.equal(rebound.revision,3);
  assert.equal(rebound.native_workspace_id,secondWorkspace);
});

test('invalid native Workspace IDs and partition keys fail closed', async t => {
  const {core} = await repository(t,{bornName:'Atlas'});
  await assert.rejects(core.bindWorkspace({nativeWorkspaceId:'../private',workspaceId:partition,
    expectedRevision:0,boundAt:'2026-12-11T10:00:00.000Z'}),/invalid character workspace binding request/);
  await assert.rejects(core.bindWorkspace({nativeWorkspaceId:firstWorkspace,workspaceId:'../private',
    expectedRevision:0,boundAt:'2026-12-11T10:00:00.000Z'}),/invalid character workspace binding request/);
  assert.equal((await core.readWorkspaceBinding()).state,'unbound');
});
