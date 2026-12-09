import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CharacterCore, FakeProvider, makeEvidence } from '../src/index.js';
import { turn, episode, control, at } from '../fixtures/synthetic.js';

test('host intent survives reopen and never creates an owner episode or sends withdrawn evidence', async () => {
  const path = await mkdtemp(join(tmpdir(), 'r2-host-intent-'));
  let core;
  try {
    core = await CharacterCore.open(path, { bornAt: at(0) });
    const input = turn('Synthetic shared atlas experience', { time: at(1), session: 'host-intent' });
    const ownerKey = 'dsh-turn-1-1-synthetic';
    let calls = 0;
    const provider = new FakeProvider({ extract(batch) {
      calls += 1;
      return batch.map(({ key, turn: classified, anchor_event_id }) => {
        assert.ok(anchor_event_id);
        const msg = classified.messages.find(item => item.speaker === 'user');
        const span = msg.spans[0];
        return { key, candidates: [{
          type: 'interest_event', payload: { topic: 'Synthetic atlas', action: 'spark', intensity_tier: 2, origin: 'shared' },
          source_kind: 'subjective', evidence: [makeEvidence({ ...msg, text: span.text }, { start_offset: 0, end_offset: span.text.length })],
          depends_on: [], derived_from: [], resolves: [], facts: [],
        }] };
      });
    } });
    const key = await core.queueCompleted(input, 'host-eval@1', { anchorOwnerKey: ownerKey });
    assert.equal((await core.extractionStatus())[0].status, 'awaiting_anchor');
    await core.drain(provider);
    await core.drainHostEvaluations(provider);
    assert.equal(calls, 0);
    assert.equal((await core.recall('atlas', { workspaceId: 'A', now: at(2) })).length, 0);
    const anchor = await core.appendOwnerEvent(input, { ...episode(input, 'Synthetic shared atlas experience'), source_kind: 'user_stated' }, ownerKey);
    // Simulate interruption after the owner append and before the evaluator binds the intent.
    await core.close();
    core = await CharacterCore.open(path);
    assert.equal((await core.extractionStatus())[0].status, 'awaiting_anchor');
    await core.drainHostEvaluations(provider);
    assert.equal(calls, 1);
    const done = (await core.extractionStatus()).find(item => item.key === key);
    assert.equal(done.status, 'done');
    assert.equal(done.event_ids.length, 1);
    assert.equal(await core.queueCompleted(input, 'host-eval@1', { anchorOwnerKey: ownerKey }), key);
    await core.drainHostEvaluations(provider);
    assert.equal(calls, 1);
    assert.equal((await core.recall('atlas', { workspaceId: 'A', now: at(2) })).length, 1);

    const second = turn('Synthetic withdrawn evidence', { time: at(3), session: 'host-intent-2' });
    const secondKey = await core.queueCompleted(second, 'host-eval@1', { anchorOwnerKey: 'dsh-turn-2-1-synthetic' });
    const secondAnchor = await core.appendOwnerEvent(second, { ...episode(second, 'Synthetic withdrawn evidence'), source_kind: 'user_stated' }, 'dsh-turn-2-1-synthetic');
    await control(core, 'withdraw-second', secondAnchor, 'retract', null, { time: at(4) });
    await core.drainHostEvaluations(provider);
    assert.equal(calls, 1);
    assert.equal((await core.extractionStatus()).find(item => item.key === secondKey).status, 'cancelled');
    assert.equal((await core.recall('atlas', { workspaceId: 'A', now: at(5) }))[0].id, anchor);
    assert.equal((await core.extractionStatus({ workspaceId: 'A' })).length, 2);
    assert.deepEqual(await core.extractionStatus({ workspaceId: 'B' }), []);
    // Independent explicit UTC trigger is idempotent and dynamically projects
    // source-linked reflections rather than creating a second diary database.
    await core.writeDailyDiary('A', '2026-01-01');
    const firstDiary = await core.readVisibleDiaries({ workspaceId: 'A', routeView: 'local', now: new Date().toISOString() });
    await core.writeDailyDiary('A', '2026-01-01');
    const secondDiary = await core.readVisibleDiaries({ workspaceId: 'A', routeView: 'local', now: new Date().toISOString() });
    assert.equal(firstDiary.length, 1);
    assert.deepEqual(firstDiary, secondDiary);
    assert.ok(firstDiary[0].source_event_ids.includes(anchor));
    assert.ok(!firstDiary[0].source_event_ids.includes(secondAnchor));
    assert.deepEqual(await core.readVisibleDiaries({ workspaceId: 'B', routeView: 'local' }), []);
  } finally {
    if (core) await core.close();
    await rm(path, { recursive: true, force: true });
  }
});

test('timed-out or cancelled fixture cannot publish late output and its task is retryable after reopen', {
  timeout: 10_000,
}, async () => {
  const path = await mkdtemp(join(tmpdir(), 'r3-host-eval-deadline-'));
  let core;
  try {
    core = await CharacterCore.open(path, { bornAt: at(0) });
    async function queue(n) {
      const input = turn('Synthetic shared deadline experience ' + n, { time: at(n), session: 'host-deadline-' + n });
      const ownerKey = 'dsh-turn-' + n + '-1-deadline';
      const anchor = await core.appendOwnerEvent(input, { ...episode(input, 'Synthetic deadline experience'), source_kind: 'user_stated' }, ownerKey);
      return core.queueCompleted(input, 'host-eval@1', { anchorEventId: anchor });
    }
    const key = await queue(1);
    let settle, fixtureSignal;
    const hanging = new FakeProvider({ extract(batch, { signal }) {
      fixtureSignal = signal;
      return new Promise(resolve => { settle = () => resolve(batch.map(item => ({ key: item.key, candidates: [] }))); });
    } });
    const failed = await core.drainHostEvaluations(hanging, { timeoutMs: 20 });
    assert.equal(failed.failed, 1);
    assert.equal(failed.tasks.find(item => item.key === key).status, 'pending');
    assert.equal(fixtureSignal.aborted, true);
    settle();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal((await core.extractionStatus()).find(item => item.key === key).status, 'pending');
    await core.close();
    core = await CharacterCore.open(path);
    const good = new FakeProvider({ extract(batch) { return batch.map(item => ({ key: item.key, candidates: [] })); } });
    assert.equal((await core.drainHostEvaluations(good)).tasks.find(item => item.key === key).status, 'done');
    const secondKey = await queue(2);
    const stop = new AbortController();
    const cancelling = new FakeProvider({ extract(_batch, { signal }) {
      stop.abort(new Error('synthetic shutdown'));
      assert.equal(signal.aborted, true);
      return new Promise(() => {});
    } });
    const cancelled = await core.drainHostEvaluations(cancelling, { signal: stop.signal });
    assert.equal(cancelled.failed, 1);
    assert.equal(cancelled.tasks.find(item => item.key === secondKey).status, 'pending');
    assert.equal((await core.drainHostEvaluations(good)).tasks.find(item => item.key === secondKey).status, 'done');
  } finally {
    if (core) await core.close();
    await rm(path, { recursive: true, force: true });
  }
});
