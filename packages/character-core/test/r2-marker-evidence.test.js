import test from 'node:test';
import assert from 'node:assert/strict';
import { markerMessages } from '../../../scripts/lib/ai-brain-m2-2-r2-markers.mjs';
test('R2 marker evidence distinguishes original and derived data without recording text', () => {
  const raw = 'We observed aurora borealis';
  const derived = '<character_state_note>R2 AFFECT AURORA</character_state_note>';
  const host = markerMessages([{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: raw }] },
    { role: 'user', source: { kind: 'runtime-context' }, content: derived }]);
  const wire = markerMessages([{ role: 'user', content: raw }, { role: 'user', content: derived }]);
  assert.equal(host[0].originalAurora, true);
  assert.equal(host[0].derivedAurora, false);
  assert.equal(host[1].derivedAurora, true);
  assert.equal(host[1].sourceKind, 'runtime-context');
  assert.equal(wire[0].digest, host[0].digest);
  assert.equal(wire[1].digest, host[1].digest);
  assert.doesNotMatch(JSON.stringify(host), /We observed|R2 AFFECT AURORA/);
});
