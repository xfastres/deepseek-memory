import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import * as membership from './ai-brain-role-project-membership.mjs';

const authority=Object.freeze({state:'bound',character_id:'ch-0123456789abcdef',
  native_workspace_id:'10000000-0000-4000-8000-000000000001',revision:1});
const normal='known-normal', temporary='known-temp';

function fixture() {
  const path=resolve('synthetic-project');
  const rows=new Map([normal,temporary].map(id=>[id,{header:{id,cwd:path,isSeeded:false}}]));
  let resume, start;
  const entered=new Promise(r=>{start=r;});
  const pause=new Promise(r=>{resume=r;});
  const ws={id:authority.native_workspace_id,path,updatedAt:'2026-12-11T08:00:00.000Z',sessionIds:[normal,temporary],status:async()=>'ok'};
  const state={archived:[],pending:false};
  const registry={get:id=>id===ws.id?ws:undefined,list:()=>[ws],get archivedSessionIds(){return state.archived;},
    async resolveByPath(input){ if(state.pending){start();await pause;} return input===path?ws:null; }};
  let grant=Object.freeze({authority,session:rows.get(normal)});
  const guard=membership.createRoleProjectMembership?.({
    getWorkspaceRegistry:()=>registry, getLiveSession:id=>rows.get(id),
    getNormalSessionGrant:id=>id===normal?grant:undefined,
  });
  const check=(sessionId,overrides)=>guard?.({authority,sessionId,kind:'session',...overrides});
  return {check,state,rows,entered,resume,clearGrant:()=>{grant=undefined;}};
}

test('same path and published membership are insufficient without a trusted normal-session capability',async()=>{
  const {check,state}=fixture();
  assert.equal(await check(normal),true);
  assert.equal(await check(temporary),false);
  state.archived=[normal];
  assert.equal(await check(normal),false);
  state.archived=[];
  assert.equal(await check(normal),true);
  assert.equal(await check(normal,{authority:{...authority,revision:2}}),false);
});

test('withdrawal while awaiting native canonical resolution does not return a permit',async()=>{
  const f=fixture();
  f.state.pending=true;
  const result=f.check(normal);
  assert.ok(result instanceof Promise);
  await f.entered;
  f.clearGrant();
  f.resume();
  assert.equal(await result,false);
});

test('a replaced native session object cannot reuse the original capability',async()=>{
  const f=fixture();
  f.rows.set(normal,{header:{...f.rows.get(normal).header}});
  assert.equal(await f.check(normal),false);
});
