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
