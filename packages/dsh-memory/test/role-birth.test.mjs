import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CharacterCore } from '../../character-core/src/index.js';
import { roleBirthOptions } from '../host/role-birth.js';
test('validated role fields map to existing immutable birth schema',()=>{
  const opts=roleBirthOptions({name:'小满',preset:'curious',relationship:'friend',locale:'zh-CN'});
  assert.equal(opts.bornName,'小满');assert.equal(opts.initialContext.relationship_note,'朋友');
  assert.ok(opts.initialContext.creator_trait_hints.openness>0.5);
  for(const body of [{name:''},{name:'x',directory:'/tmp'},{name:'x',preset:'unknown'},{name:'x',relationship:'custom'},{name:'x',preset:'custom'},{name:'x',background:'test@example.com'}])assert.throws(()=>roleBirthOptions(body),/invalid role setup/);
});
test('owner birth is durable and requireNew refuses to overwrite an existing identity',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'role-birth-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const opts=roleBirthOptions({name:'小满',preset:'warm'});
  const core=await CharacterCore.open(dir,{...opts,requireNew:true});
  const root=await core.identity();assert.equal(root.born_name,'小满');assert.equal(root.origin_relation,'creator');await core.close();
  await assert.rejects(CharacterCore.open(dir,{...opts,requireNew:true}),/active character already exists/);
  const restored=await CharacterCore.open(dir,{requireExisting:true});try{assert.deepEqual(await restored.identity(),root);}finally{await restored.close();}
});

test('legacy profile preserves original root and previous episode while changing the visible name',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'role-legacy-profile-'));t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50}));
  const {add,at,view}=await import('../../character-core/fixtures/synthetic.js');
  const core=await CharacterCore.open(dir,{bornAt:at()});
  const root=await core.identity();
  await add(core,'previous blue lantern',{key:'prior-episode',time:at(2)});
  const opts=roleBirthOptions({name:'小满',background:'local profile detail',relationship:'friend'});
  await core.completeLegacyProfile(opts,at(3));
  assert.deepEqual(await core.identity(),root);
  assert.equal((await core.state(view)).identity.display_name,'小满');
  assert.equal((await core.recall('lantern',view)).length,1);
  assert.match((await core.compile('你好',view)).xml,/Character: 小满/u);
  assert.doesNotMatch(JSON.stringify(await core.exportDossier(view)),/local profile detail/);
  const page=await core.readDiaryWorkbench({...view,routeView:'local'});
  assert.equal(page.character.background,'local profile detail');
  assert.equal(page.legacyProfileRecorded,true);
  await assert.rejects(core.completeLegacyProfile(opts,at(4)),/legacy setup not available/);
  await core.close();
  const reopened=await CharacterCore.open(dir,{requireExisting:true});
  try{assert.deepEqual(await reopened.identity(),root);assert.equal((await reopened.state(view)).identity.display_name,'小满');}finally{await reopened.close();}
});

test('runtime opt-in is explicit, durable and idempotent without changing the identity',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'role-opt-in-'));t.after(()=>rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:50}));
  let core=await CharacterCore.open(dir,roleBirthOptions({name:'小满'}));
  const root=await core.identity();
  assert.equal(await core.runtimeActivated(),false);
  assert.deepEqual(await core.activateRuntime(),{activated:true});
  assert.deepEqual(await core.activateRuntime(),{activated:true});
  await core.close();
  core=await CharacterCore.open(dir,{requireExisting:true});
  try{assert.equal(await core.runtimeActivated(),true);assert.deepEqual(await core.identity(),root);}finally{await core.close();}
});
