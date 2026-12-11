import assert from 'node:assert/strict';
import test from 'node:test';
import { probeOverlay, validateProbeReceipt } from '../ai-brain-native-workspace-probe.mjs';
import { applyNativeProbe, probeChecks, mountProbeRegistry, gateRegistryResolution } from './ai-brain-native-workspace-observer.mjs';

test('the test-only Web overlay isolates just workspaceRegistry for the missing-service observer', () => {
  const available='file:///native-probe-available.mjs', missing='file:///native-probe-missing.mjs';
  const patch=probeOverlay(available,missing);
  const [{insert:[root,group]}]=patch;
  assert.equal(root.name,available);
  assert.equal(group.name,'@deepseek-ai/cordis-plugin-group');
  assert.equal(group.group,true);
  assert.deepEqual(group.isolate,{workspaceRegistry:true});
  assert.equal(group.config[0].name,missing);
  assert.equal(patch.length,1);
  assert.ok(group.config.length===1);
  assert.doesNotMatch(JSON.stringify(patch),/provider|model|credentials|apiKey|dsh-memory|disable/);
});

for(const mode of ['available','missing']){
  test('the '+mode+' receipt requires every passing check and will not publish raw host data',()=>{
    const good={mode,ok:true,checks:[...probeChecks[mode]]};
    assert.deepEqual(validateProbeReceipt(good,mode),good.checks);
    for(const changed of [
      {...good,mode:'wrong'},
      {...good,ok:false},
      {...good,checks:good.checks.slice(1)},
      {...good,checks:[...good.checks,'native URL or private path']},
      {...good,raw:'private path'},
      {...good,checks:[...good.checks].reverse()},
    ]) assert.equal(validateProbeReceipt(changed,mode),null);
  });
}

test('the observer refuses mounting outside the owned loopback fixture',()=>{
  const ctx={get(){ assert.fail('no real host may be queried');},on(){assert.fail('no hooks on a real host');}};
  assert.throws(()=>applyNativeProbe(ctx,'available'),/refusing native workspace probe outside an isolated fixture/u);
});

test('a public Cordis injected lifetime never keeps a revoked registry facade',()=>{
  const callbacks=[];
  const ctx={inject(deps, callback){assert.deepEqual(deps,['workspaceRegistry']);callbacks.push(callback);return {}; }};
  const mounted=mountProbeRegistry(ctx);
  assert.equal(mounted.current(),undefined);
  const load=label=>{
    let cleanup;
    callbacks[0]({
      // Fresh JS wrappers on each access, as in the pinned host.
      get(name){ assert.equal(name,'workspaceRegistry'); return {get:()=>label}; },
      effect(effect){cleanup=effect();},
    });
    return cleanup;
  };
  const firstOff=load('a'), a=mounted.current();
  assert.equal(a,mounted.current());
  assert.equal(a.get('item'),'a');
  firstOff();
  assert.equal(mounted.current(),undefined);
  assert.throws(()=>a.get('item'),/lifetime ended/u);
  const secondOff=load('b'), b=mounted.current();
  assert.notEqual(b,a);
  assert.equal(b.get('item'),'b');
  firstOff();
  assert.equal(mounted.current(),b);
  secondOff();
  assert.equal(mounted.current(),undefined);
});

test('gated native resolution waits for the test mutation before forwarding intact arguments',async()=>{
  const calls=[];
  const paused=gateRegistryResolution({ resolveByPath(...args){calls.push(args);return 'native';} });
  const pending=paused.registry.resolveByPath('/fixture','options');
  await paused.entered;
  assert.deepEqual(calls,[]);
  paused.release();
  assert.equal(await pending,'native');
  assert.deepEqual(calls,[['/fixture','options']]);
});

test('the installed-host receipt cannot omit the normal grant boundary checks',()=>{
  const names=['role-grant-on-native-member','role-grant-withdrawn-during-lookup'];
  const current={mode:'available',ok:true,checks:[...probeChecks.available]};
  for (const name of names) {
    assert.ok(current.checks.includes(name),name+' missing from installed-host receipt');
    assert.equal(validateProbeReceipt({...current,checks:current.checks.filter(x=>x!==name)},'available'),null);
  }
});
