import assert from 'node:assert/strict';
import test from 'node:test';
import { probeOverlay, validateProbeReceipt } from '../ai-brain-native-workspace-probe.mjs';
import { applyNativeProbe, probeChecks } from './ai-brain-native-workspace-observer.mjs';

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
