import test from 'node:test';
import assert from 'node:assert/strict';
import { runExperience } from '../../../scripts/ai-brain-m2-2-experience.mjs';

test('M2.2 offline fixture experience: repeated evidence, affect, growth, diary, reopen and withdrawal', async () => {
  const phases = [];
  const result = await runExperience(item => phases.push(item.phase));
  assert.equal(result.passed, true);
  assert.deepEqual(phases, ['formed', 'diary', 'reopen', 'withdrawn']);
});
