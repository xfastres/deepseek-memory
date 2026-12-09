// Explicit synthetic acceptance only. No external model, no DSH home, no network.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CharacterCore, FakeProvider } from '../packages/character-core/src/index.js';
import { turn, candidate, control } from '../packages/character-core/fixtures/synthetic.js';

const HOUR = 3600000;
const WORKSPACE = 'm2-2-synthetic';
export async function runExperience(report = () => {}) {
  const dir = await mkdtemp(join(tmpdir(), 'm2-2-experience-'));
  const clock = Date.now();
  const at = hours => new Date(clock + hours * HOUR).toISOString();
  const view = { workspaceId: WORKSPACE, routeView: 'local', now: at(0) };
  const topic = 'Synthetic comet atlas';
  let core;
  try {
    core = await CharacterCore.open(dir, { bornAt: at(-80) });
    const identity = await core.identity();
    const initial = await core.state(view);
    // FakeProvider candidates are hand-authored synthetic test data, not AI interpretation.
    async function extract(input, version, candidates, model) {
      const key = await core.queueCompleted(input, version);
      const provider = new FakeProvider({ model,
        extract: batch => batch.map(item => {
          assert.equal(item.key, key);
          return { key, candidates };
        })
      });
      const status = await core.drain(provider);
      const result = status.find(item => item.key === key);
      assert.equal(result.status, 'done');
      return result.event_ids;
    }
    const hello = turn('你好', { workspaceId: WORKSPACE, session: 'greeting', time: at(-72) });
    const helloKey = await core.queueCompleted(hello);
    assert.equal((await core.extractionStatus()).find(item => item.key === helloKey).status, 'skipped');
    const episodes = [];
    for (const [i, hours] of [-48, -24, -1].entries()) {
      const time = at(hours);
      const input = turn('We worked together on the synthetic comet atlas, stage ' + (i+1), {
        workspaceId: WORKSPACE, session: 'session-' + (i % 2), time,
        assistant: 'I would like to explore a different way to map the comet.'
      });
      input.turn_seq = 3 + i * 3;
      input.messages.forEach((message, index) => { message.event_seq = 1 + i * 3 + index; });
      // Persist the episode first so dependent candidates reference its actual S3 ID.
      const [episode] = await extract(input, 'm22-episode@1', [
        candidate(input, 'episode', { title: topic + ' stage ' + (i+1),
          summary: input.messages[0].text, significance_tier: 3, tags: ['comet atlas'] },
          { source_kind: 'observed' })
      ], 'fixture-a');
      episodes.push(episode);
      // Replay of the same source is idempotent; no new event is created.
      assert.deepEqual(await extract(input, 'm22-episode@1', [], 'fixture-a'), [episode]);
      const emotions = [{ label: '开心', valence_tier: 2, arousal_tier: 2,
        cause_text: 'Synthetic shared mapping success', cause_kind: 'shared_experience' }];
      if (i === 2) emotions.push({ label: '担心', valence_tier: -2, arousal_tier: 2,
        cause_text: 'Synthetic uncertainty in our mapping experiment', cause_kind: 'task' });
      const derived = { derived_from: [episode] };
      await extract(input, 'm22-appraise@1', [
        candidate(input, 'appraisal', { episode_id: episode, emotions,
          trait_evidences: [{ trait: 'openness', polarity: 1, magnitude_tier: 3,
            reason: 'Synthetic example of exploring alternatives', self_quote_seq: input.messages[1].event_seq }] }, derived),
        candidate(input, 'interest_event', { topic: 'comet atlas', action: i ? 'deepen' : 'spark',
          intensity_tier: 3, origin: 'shared' }, derived),
        candidate(input, 'relation_note', { op: 'note_update', note_text: 'I value our shared mapping experiment.' }, derived)
      ], 'fixture-b');
      if (i === 0) await extract(input, 'm22-opinion@1', [
        candidate(input, 'opinion_event', { op: 'form', topic: 'comet atlas',
          position: 'Comparing alternative maps is useful.', origin: 'shared_discussion',
          preregistered_at: time }, derived)
      ], 'fixture-b');
      await core.writeDailyDiary(WORKSPACE, time.slice(0, 10));
    }
    // Sealing is a real-clock journal write; evaluate after all markers exist.
    view.now = new Date().toISOString();
    const formed = await core.state(view);
    assert.ok(formed.growth_candidates.some(item => item.trait === 'openness'));
    assert.deepEqual(formed.traits, initial.traits);
    assert.ok(formed.interests.some(item => item.topic === 'comet atlas' && item.count === 3));
    assert.equal(formed.relationship.narrative.length, 3);
    assert.equal(formed.opinions.length, 1);
    assert.ok(formed.active_emotions.some(item => item.label === '开心'));
    assert.ok(formed.active_emotions.some(item => item.label === '担心'));
    assert.equal(formed.mixed_emotion, true);
    const recalls = await core.recall('comet atlas', view);
    assert.ok(recalls.some(item => item.id === episodes[2]));
    const compiled = await core.compile('comet atlas', view);
    assert.ok(compiled.totalTokens <= 880);
    assert.match(compiled.xml, /comet atlas/i);
    report({ phase: 'formed', evidence: 'offline FakeProvider + real S3 store', state: formed, recalls, context: compiled.xml });
    const day = at(-1).slice(0, 10);
    const diaries = await core.readVisibleDiaries({ ...view, limit: 14 });
    const diary = diaries.find(item => item.day === day);
    assert.ok(diary.recorded_experiences.some(item => item.id === episodes[2]));
    assert.ok(diary.simulated_feelings.some(item => item.cause === episodes[2]));
    assert.ok(diary.subjective_reflections.some(item => item.type === 'relation_note'));
    assert.deepEqual(diary.completed_activities, []);
    await core.writeDailyDiary(WORKSPACE, day);
    assert.equal((await core.readVisibleDiaries({ ...view, limit: 14 })).find(item => item.day === day).revision, diary.revision);
    assert.deepEqual(await core.readVisibleDiaries({ ...view, routeView: 'remote' }), []);
    assert.deepEqual(await core.readVisibleDiaries({ ...view, workspaceId: 'other' }), []);
    report({ phase: 'diary', diary });
    await core.close();
    core = await CharacterCore.open(dir);
    assert.deepEqual(await core.identity(), identity);
    assert.deepEqual(await core.state(view), formed);
    assert.deepEqual(await core.readVisibleDiaries({ ...view, limit: 14 }), diaries);
    const later = await core.state({ ...view, now: at(240) });
    assert.ok(later.active_emotions.length < formed.active_emotions.length);
    report({ phase: 'reopen', identity: identity.character_id, activeEmotions: formed.active_emotions,
      after240Hours: later.active_emotions, sameState: true });
    // Explicit trusted owner correction, not an automatic model permission.
    await control(core, 'm22-withdraw-latest', episodes[2], 'retract', null, {
      workspaceId: WORKSPACE, time: view.now, session: 'owner-correction'
    });
    const corrected = await core.state(view);
    assert.ok(!corrected.active_emotions.some(item => item.cause_event_id === episodes[2]));
    assert.ok(!corrected.growth_candidates.some(item => item.trait === 'openness'));
    assert.ok(corrected.interests.some(item => item.topic === 'comet atlas' && item.count === 2));
    assert.equal(corrected.relationship.narrative.length, 2);
    assert.ok(!(await core.recall('comet atlas', view)).some(item => item.id === episodes[2]));
    const updatedDiary = (await core.readVisibleDiaries({ ...view, limit: 14 })).find(item => item.day === day);
    assert.notEqual(updatedDiary.revision, diary.revision);
    assert.ok(!updatedDiary.source_event_ids.includes(episodes[2]));
    assert.ok(!updatedDiary.simulated_feelings.some(item => item.cause === episodes[2]));
    report({ phase: 'withdrawn', withdrawn: episodes[2], state: corrected, diary: updatedDiary });
    return { passed: true, evidence: 'synthetic S3 mechanism only', characterId: identity.character_id };
  } finally {
    try { await core?.close(); } finally { await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length !== 2) throw new Error('This synthetic entry point takes no arguments or data path');
  console.log(JSON.stringify(await runExperience(item => console.log(JSON.stringify(item))), null, 2));
}
