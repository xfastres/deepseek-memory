import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FakeProvider } from '../src/index.js';
import { repository, turn, episode, candidate, control, at } from '../fixtures/synthetic.js';

// Synthesized model-shaped data only: no inference, network, or provider credentials.
const meta = { provider: 'synthetic-native-result', model: 'offline-contract-test',
  prompt_version: 'role-evaluation@1', calibration_version: null };
const make = n => turn('We compared two synthetic designs ' + n,
  { time: at(n), session: 'native-result-' + n, assistant: 'I prefer the simpler design.' });
const interest = input => candidate(input, 'interest_event',
  { topic: 'Synthetic design', action: 'spark', intensity_tier: 2, origin: 'shared' });
const anchor = (core, input, n) => core.appendOwnerEvent(input,
  { ...episode(input, 'Synthetic comparison'), source_kind: 'user_stated' }, 'dsh-turn-' + n + '-1-native');

test('passive host result intake validates sources, preserves provenance and is idempotent', async t => {
  const { core, path } = await repository(t);
  const input = make(1), id = await anchor(core, input, 1);
  const result = [interest(input)];
  const first = await core.ingestHostModelEvaluation(input, id, result, meta);
  assert.equal(first.status, 'done');
  assert.equal(first.event_ids.length, 1);
  assert.deepEqual(await core.ingestHostModelEvaluation(input, id, result, meta), first);
  await assert.rejects(core.ingestHostModelEvaluation(input, id, [], meta), /idempotency conflict/u);
  const rows = (await readFile(join(path, 'journal.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  const row = rows.find(item => item.event_id === first.event_ids[0]);
  assert.deepEqual(row.appraiser_meta, meta);
  assert.ok(row.derived_from.includes(id));
  assert.equal(rows.filter(item => item.type === 'episode').length, 1);
  assert.equal(rows.filter(item => item.type === 'interest_event').length, 1);
  let calls = 0;
  await core.drainHostEvaluations(new FakeProvider({ extract() { calls++; return []; } }));
  assert.equal(calls, 0);
  assert.equal((await core.extractionStatus({ workspaceId: 'A' }))[0].status, 'done');
  assert.deepEqual(await core.extractionStatus({ workspaceId: 'B' }), []);
});

test('passive host intake rejects invalid scope, source, controls, sensitive metadata and withdrawn anchor', async t => {
  const { core } = await repository(t);
  const input = make(1), id = await anchor(core, input, 1);
  await assert.rejects(core.ingestHostModelEvaluation(input, 'ev-missing', [], meta), /invalid host evaluation anchor/u);
  await assert.rejects(core.ingestHostModelEvaluation({ ...input, sensitivity: 'local_only' }, id, [], meta), /invalid native host evaluation/u);
  await assert.rejects(core.ingestHostModelEvaluation(input, id, [episode(input, 'fabricated extra episode')], meta), /unsupported host evaluation candidate/u);
  await assert.rejects(core.ingestHostModelEvaluation(input, id, [interest(input)], { ...meta, model: 'person@example.com' }), /secret or PII/u);
  const invalid = interest(input);
  invalid.evidence[0].quote = 'not in the actual turn';
  await assert.rejects(core.ingestHostModelEvaluation(input, id, [invalid], meta));
  const abort = new AbortController();
  abort.abort(new Error('cancelled synthetic result'));
  await assert.rejects(core.ingestHostModelEvaluation(input, id, [interest(input)], meta, { signal: abort.signal }), /cancelled synthetic result/u);
  assert.deepEqual(await core.extractionStatus(), []);
  await control(core, 'withdraw-native-source', id, 'retract', null, { time: at(2) });
  const cancelled = await core.ingestHostModelEvaluation(input, id, [interest(input)], meta);
  assert.equal(cancelled.status, 'cancelled');
  assert.deepEqual(cancelled.event_ids, []);
  assert.equal((await core.state({ workspaceId: 'A', now: at(3) })).interests.some(item => item.topic === 'Synthetic design'), false);
});
