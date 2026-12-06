// E1: which natural utterances does the production turn authorizer let the model write from?
// Synthetic data only. Imports production code read-only; changes nothing.
//
// Run: node docs/research/council/experiments/A/e1-write-authorization.mjs [--json]

import { createTurnContextRegistry } from '../../../../../packages/dsh-memory/host/turn-context.js';
import { CASES } from './e1-cases.mjs';

function allowedOpsFor(text) {
  let captured;
  const registry = createTurnContextRegistry({
    getService: () => ({
      ownerId: 'synthetic-owner',
      open: async () => {},
      createTurnContext: (args) => { captured = args; return args; },
    }),
    getSettings: () => ({ enabled: true, inferencePolicy: 'active-model' }),
    getEvidence: () => undefined,
    inferenceGuard: { getSessionLocality: () => 'remote' },
  });
  registry.observe({
    agent: { id: 'session-synthetic' }, sessionId: 'session-synthetic', turn: 1, step: 1,
    messages: [{ role: 'user', source: { kind: 'user', rpcId: 'r1' }, content: text }],
  });
  registry.bindPromptContext({ sessionId: 'session-synthetic', turn: 1 });
  return { ops: [...captured.allowedOps].sort(), reasonKinds: [...(captured.allowedReasonKinds ?? [])].sort() };
}

const rows = CASES.map(c => ({ ...c, ...allowedOpsFor(c.text) }));

const groups = new Map();
for (const row of rows) {
  const g = groups.get(row.category) ?? { n: 0, saveAllowed: 0, forgetAllowed: 0, updateAllowed: 0, anyWrite: 0 };
  g.n += 1;
  if (row.ops.includes('save')) g.saveAllowed += 1;
  if (row.ops.includes('forget')) g.forgetAllowed += 1;
  if (row.ops.includes('update')) g.updateAllowed += 1;
  if (row.ops.length) g.anyWrite += 1;
  groups.set(row.category, g);
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ rows, groups: Object.fromEntries(groups) }, null, 2));
} else {
  for (const row of rows) {
    console.log(`${row.category.padEnd(18)} want=${row.want.padEnd(7)} got=[${row.ops.join(',')}]${row.reasonKinds.length ? ' kinds=' + row.reasonKinds.join(',') : ''}  ${row.text.replace(/\n/g, ' / ').slice(0, 70)}`);
  }
  console.log('\nper category:');
  for (const [category, g] of groups) {
    console.log(`${category.padEnd(18)} n=${String(g.n).padStart(2)} save=${g.saveAllowed} forget=${g.forgetAllowed} update=${g.updateAllowed} anyWrite=${g.anyWrite}`);
  }
}
