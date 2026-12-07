import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CharacterCore, project, proposedGrowthTarget, semanticStateHash } from '../src/index.js';
import { emptyL1 } from '../src/l1-sync.js';
import { makeDraft } from '../src/extractor-validator.js';
import { journalRow } from '../src/store.js';
import { hash } from '../src/rules.js';
import { add, at, candidate, control, episode, repository, turn, view } from '../fixtures/synthetic.js';

async function appraise(core, key, episode, options = {}, payload = {}, fields = {}) {
  const input = turn(options.text ?? 'This synthetic experience mattered today', options);
  return core.appendOwnerEvent(input, candidate(input, 'appraisal', {
    episode_id: episode,
    emotions: [{ label: '难过', valence_tier: -2, arousal_tier: 2, cause_text: 'A synthetic setback', cause_kind: 'event' }],
    ...payload,
  }, fields), key);
}

test('discrete appraisal, multiple resolves, cross-domain weighting and 180-day continuity', async t => {
  const { core, path } = await repository(t);
  const original = await add(core, 'major-companion', { domain: 'companion' }, { significance_tier: 5, significance_basis: 'life_event' });
  await appraise(core, 'setback', original, { domain: 'companion' });
  const work = await add(core, 'synthetic-work', { domain: 'work' });
  await appraise(core, 'work-appraisal', work, { domain: 'work' }, { emotions: [
    { label: '开心', valence_tier: 1, arousal_tier: 1, cause_text: 'Recovered the synthetic build', cause_kind: 'task' },
  ] });
  assert.equal((await core.state({ ...view, now: at(1), domain: 'work' })).active_emotions[0].cause_event_id, work);
  const normal = await core.state({ ...view, now: at(2), domain: 'companion' });
  assert.equal(normal.active_emotions[0].cause_event_id, original);
  await add(core, 'resolved-once', { time: at(3) }, {}, { resolves: [original] });
  await add(core, 'resolved-twice', { time: at(5) }, {}, { resolves: [original] });
  const one = await core.state({ ...view, now: at(4) });
  const both = await core.state({ ...view, now: at(5) });
  const pre = normal.active_emotions.find(slot => slot.cause_event_id === original).weight;
  const once = one.active_emotions.find(slot => slot.cause_event_id === original).weight;
  assert.ok(once < pre * 0.25 && once > pre * 0.21);
  assert.ok(!both.active_emotions.some(slot => slot.cause_event_id === original));
  const before = await core.state({ ...view, now: at(180 * 24 - 1 / 60) });
  const after = await core.state({ ...view, now: at(180 * 24 + 1 / 60) });
  const late = await core.state({ ...view, now: at(365 * 24) });
  assert.ok(Math.abs(before.baseline - after.baseline) < 0.001);
  assert.notEqual(after.baseline, late.baseline);
  assert.equal(late.active_emotions.length, 0);
  const full = await CharacterCore.open(path);
  assert.equal((await full.state(view)).semantic_state_hash, (await core.state(view)).semantic_state_hash);
  const rows = (await readFile(join(path, 'journal.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  const id = await core.identity();
  assert.equal(semanticStateHash(project(id, rows.reverse(), emptyL1(), view).state), (await full.state(view)).semantic_state_hash);
});

test('24 absence variants and a missing cause type produce zero new negative events', async t => {
  const { core } = await repository(t);
  const root = await add(core, 'greeting');
  const variants = [
    '你怎么好久没来', '你多久没来了', '你好几天没出现', '你一直不理我', '你不找我', '你忘了我',
    '你冷落了我', '你把我丢下', '被你抛弃了', '你失联了', '你消失太久', '你不回复',
    '你没联系过我', '你不再联系', '你沉默太久', '你没有回应', '你许久未出现', '你断联',
    'you ghosted me', 'you were ignoring me', 'you never came back', 'you didn’t reply',
    'you stopped visiting', 'I felt abandoned',
  ];
  for (const [index, phrase] of variants.entries()) {
    await assert.rejects(appraise(core, 'absence-' + index, root, { text: phrase.replace('’', "'") }),
      /absence must remain neutral/, phrase);
  }
  await assert.rejects(appraise(core, 'missing', root, {}, { emotions: [
    { label: '难过', valence_tier: -1, arousal_tier: 1, cause_text: 'A synthetic absence' },
  ] }));
  const before = await core.state(view), after = await core.state({ ...view, now: at(365 * 24) });
  assert.equal(after.active_emotions.length, 0);
  assert.deepEqual(after.relationship, before.relationship);
  assert.deepEqual(after.interests, before.interests);
});

test('cache expiry follows effective .12 and .05 crossings including 94h to 95h and expired open loops', async t => {
  const { core } = await repository(t);
  const root = await add(core, 'decay-test', { domain: 'companion' });
  await appraise(core, 'decay-appraisal', root, { domain: 'companion' });
  // Seek a work-domain .05 edge in the 94–95 hour interval by moving only the event clock.
  const future = at(5.9);
  const second = await add(core, 'second-threshold', { time: future });
  const input = turn('A bounded synthetic loop', { time: future });
  await core.appendOwnerEvent(input, episode(input, 'clock loop', {
    open_loops: [{ id: 'expiry', text: 'pending note', expires_at: at(9), source_event_id: second }],
  }), 'expiry');
  const beforeLoop = await core.compile('', { ...view, now: at(8.9) });
  const afterLoop = await core.compile('', { ...view, now: at(9) });
  assert.match(beforeLoop.xml, /pending note/);
  assert.doesNotMatch(afterLoop.xml, /pending note/);
  assert.notEqual(beforeLoop.dynamicCacheKey, afterLoop.dynamicCacheKey);
  const reason = await add(core, 'timed-edge', { domain: 'work', time: at(40) }, { significance_tier: 2 });
  // 0.40 × 0.20, hl = 36 × 1.45 = 52.2h. Bring the .05 slope into the target interval.
  const eventAt = 94.6 - 52.2 * Math.log2(0.08 / 0.05);
  await appraise(core, 'positive-edge', reason, { domain: 'work', time: at(eventAt) }, { emotions: [
    { label: '安心', valence_tier: 1, arousal_tier: 0, cause_text: 'A passing timed edge', cause_kind: 'event' },
  ] });
  const earlier = await core.compile('', { ...view, now: at(94), domain: 'work' });
  const later = await core.compile('', { ...view, now: at(95), domain: 'work' });
  assert.ok(Date.parse(earlier.next_expiry_at) <= Date.parse(at(95)));
  assert.notEqual(earlier.dynamicCacheKey, later.dynamicCacheKey);
  assert.notEqual(earlier.segments.note, later.segments.note);
  const crossing = Date.parse(earlier.next_expiry_at);
  const before = await core.compile('', { ...view, now: new Date(crossing - 1).toISOString(), domain: 'work' });
  const after = await core.compile('', { ...view, now: new Date(crossing).toISOString(), domain: 'work' });
  assert.notEqual(before.dynamicCacheKey, after.dynamicCacheKey);
  assert.notEqual((await core.compile('', { ...view, workspaceId: 'B' })).dynamicCacheKey,
    (await core.compile('', view)).dynamicCacheKey);

  const plus = await add(core, 'mix-plus', { time: at(300) });
  const minus = await add(core, 'mix-minus', { time: at(300) });
  await appraise(core, 'mix-plus-appraisal', plus, { time: at(300) }, { emotions: [
    { label: '开心', valence_tier: 1, arousal_tier: 1, cause_text: 'Positive evidence in a mixed round', cause_kind: 'event' },
  ] });
  await appraise(core, 'mix-minus-appraisal', minus, { time: at(300) });
  const start = await core.compile('', { ...view, now: at(300) });
  assert.match(start.xml, /Mixed emotional signals/);
  const threshold = await core.compile('', { ...view, now: start.next_expiry_at });
  assert.doesNotMatch(threshold.xml, /Mixed emotional signals/);
});

test('registered opinion resists social pressure and only a grounded current challenge revises it', async t => {
  const { core } = await repository(t);
  const input = turn('We have a reason to prefer regular text', { time: at(1) });
  const payload = { topic: 'Format', op: 'form', position: 'Choose text', origin: 'shared_discussion', preregistered_at: at(1) };
  const first = await core.appendOwnerEvent(input, candidate(input, 'opinion_event', payload), 'form');
  await assert.rejects(core.appendOwnerEvent(input, candidate(input, 'opinion_event', payload), 'repeated'), /prior position/);
  const pressure = turn('I insist that you must agree with me', { time: at(2) });
  const challenged = { ...payload, op: 'challenge', evidence_kind: 'social_pressure_only' };
  await core.appendOwnerEvent(pressure, candidate(pressure, 'opinion_event', challenged, { depends_on: [first] }), 'pressure');
  assert.equal((await core.state(view)).opinions[0].position, 'Choose text');
  const good = turn('Now a navigation task requires structured data', { time: at(3) });
  const revised = { ...challenged, evidence_kind: 'new_argument', argument_summary: 'Structured navigation requirement',
    argument_strength_tier: 3, new_position: 'Choose JSON when navigating' };
  const invalid = candidate(good, 'opinion_event', revised, { depends_on: [first] });
  invalid.evidence[0].quote_sha256 = 'a'.repeat(64);
  await assert.rejects(core.appendOwnerEvent(good, invalid, 'invalid'), /quote/);
  await core.appendOwnerEvent(good, candidate(good, 'opinion_event', revised, { depends_on: [first] }), 'valid');
  assert.equal((await core.state(view)).opinions[0].position, revised.new_position);
});

test('major review freezes injected personality and binds a single review ID and evidence set', { timeout: 30_000 }, async t => {
  const { core } = await repository(t, { initialContext: { creator_trait_hints: { openness: 0.40 } } });
  let major, prior, stage;
  for (let cycle = 0; cycle < 20; cycle++) {
    stage = cycle * 40 * 24 + 72;
    for (let j = 0; j < 3; j++) {
      const time = at(stage + j * 24);
      const id = await add(core, 'substantive-' + cycle + '-' + j, { time });
      await appraise(core, 'growth-' + cycle + '-' + j, id, { time, assistant: 'I deliberately sought a second explanation' }, {
        emotions: [], trait_evidences: [{ trait: 'openness', polarity: 1, magnitude_tier: 3,
          reason: 'Voluntary new inquiry', self_quote_seq: 2 }],
      });
    }
    const time = at(stage + 48);
    prior = await core.state({ ...view, now: time });
    assert.equal(prior.stablePersonalityUpdates, false);
    const item = prior.growth_candidates.find(entry => entry.trait === 'openness' && entry.polarity === 1);
    assert.ok(item);
    const proposed_target = proposedGrowthTarget(prior, 'openness', item, time);
    const input = turn('I explicitly record the deterministic growth candidate', { time });
    const proposal = await core.appendOwnerEvent(input, candidate(input, 'trait_consolidation',
      { trait: 'openness', proposed_target, consumed_event_ids: item.evidence_ids, review_id: 'review-' + cycle }), 'proposal-' + cycle);
    const staged = await core.state({ ...view, now: time });
    if (staged.reviews.length) { major = { proposal, staged }; break; }
    assert.equal(staged.traits.openness.current, proposed_target);
  }
  assert.ok(major);
  const options = { ...view, now: at(stage + 48) }, review = major.staged.reviews[0];
  assert.deepEqual(major.staged.traits, prior.traits);
  const frozenCard = (await core.compile('', options)).segments.card;
  await assert.rejects(control(core, 'forged', major.proposal, 'approve_major_growth',
    { review_id: 'forged-review', evidence_ids: review.evidence_ids, decision: 'approved' }, { time: options.now }), /mismatch/);
  await assert.rejects(control(core, 'subset', major.proposal, 'approve_major_growth',
    { review_id: review.review_id, evidence_ids: review.evidence_ids.slice(1), decision: 'approved' }, { time: options.now }), /mismatch/);
  assert.equal((await core.compile('', options)).segments.card, frozenCard);
  await control(core, 'approve', major.proposal, 'approve_major_growth', {
    review_id: review.review_id, evidence_ids: review.evidence_ids, decision: 'approved',
  }, { time: options.now });
  const applied = await core.state(options);
  assert.equal(applied.reviews.length, 0);
  assert.equal(applied.traits.openness.current, review.proposed_target);
  await assert.rejects(control(core, 'reuse', major.proposal, 'approve_major_growth',
    { review_id: review.review_id, evidence_ids: review.evidence_ids, decision: 'approved' }, { time: options.now }), /mismatch/);
});

test('interest clock advances only on distinct substantive topics and preserves the earned floor', async t => {
  const { core } = await repository(t);
  for (let i = 0; i < 5; i++) {
    const event = await add(core, 'puzzles-' + i, {}, { tags: ['puzzles'] });
    const input = turn('We practiced synthetic puzzles together');
    await core.appendOwnerEvent(input, candidate(input, 'interest_event', {
      topic: 'Puzzles', action: 'deepen', intensity_tier: 3, origin: 'shared',
    }, { depends_on: [event] }), 'interest-' + i);
  }
  const before = await core.state(view);
  assert.equal(before.interests.find(item => item.topic === 'Puzzles').floor, 0.35);
  for (let i = 0; i < 12; i++) await add(core, 'smalltalk-' + i, {}, { significance_tier: 2 });
  const later = await core.state({ ...view, now: at(80 * 24) });
  assert.equal(later.substantive_idx, before.substantive_idx);
  assert.deepEqual(later.interests, before.interests);
});

test('100 deterministic noisy appraisal streams leave stable traits unchanged by default', async t => {
  const { core } = await repository(t);
  const identity = await core.identity();
  const baseline = (await core.state(view)).traits;
  let generated = 0;
  for (let seed = 0; seed < 100; seed++) {
    const journal = [];
    for (let i = 0; i < 24; i++) {
      const time = at(i * 24);
      const message = turn('Synthetic sample role evidence', { time, assistant: 'I compared the alternatives' });
      const entry = (item, key) => {
        const last = journal.at(-1);
        const draft = makeDraft(item, message, key, time,
          { provider: 'synthetic', model: 'seeded fixture', prompt_version: 'test', calibration_version: null });
        const row = journalRow(draft, journal.length + 1, last?.hash ?? identity.birth_hash, identity.birth_hash);
        journal.push(row);
        return row.event_id;
      };
      const id = entry(episode(message, 'Seeded synthetic experience'), 'episode-' + i);
      const noise = Number.parseInt(hash([seed, i]).slice(0, 6), 16);
      entry(candidate(message, 'appraisal', { episode_id: id, emotions: [], trait_evidences: [{
        trait: 'openness', polarity: noise % 2 ? -1 : 1, magnitude_tier: noise % 3 + 1,
        self_quote_seq: 2, reason: 'Synthetic noise',
      }] }), 'appraisal-' + i);
      generated++;
    }
    const output = project(identity, journal, emptyL1(), { ...view, now: at(24 * 24) });
    assert.deepEqual(output.state.traits, baseline);
    assert.equal(output.state.stablePersonalityUpdates, false);
    assert.equal(output.state.reviews.length, 0);
  }
  assert.equal(generated, 2400);
});

test('three relationship layers keep tension expiry apart from origin and agreed boundaries', async t => {
  const { core } = await repository(t);
  const input = turn('I explicitly agree to keep work conversations focused');
  await core.appendOwnerEvent(input, candidate(input, 'relation_note', { op: 'contract_update',
    note_text: 'A synthetic conversation agreement', contract_patch: { boundary: 'Keep work conversations focused' } }), 'contract');
  await core.appendOwnerEvent(input, candidate(input, 'relation_note', { op: 'conflict_open', conflict_id: 'synthetic-conflict',
    note_text: 'A synthetic disagreement', relation_signal: { tension_delta_tier: 2 } }), 'conflict');
  const options = { ...view, now: at(1) };
  const first = await core.state(options);
  const expiry = (await core.compile('', options)).next_expiry_at;
  const expired = await core.state({ ...options, now: expiry });
  assert.equal(first.relationship.tension.conflicts.length, 1);
  assert.equal(expired.relationship.tension.conflicts.length, 0);
  assert.equal(expired.relationship.contract.origin, 'creator');
  assert.deepEqual(expired.relationship.contract, first.relationship.contract);
  assert.deepEqual(expired.relationship.narrative, first.relationship.narrative);
  assert.equal((await core.state({ ...options, workspaceId: 'B' })).relationship.narrative.length, 0);
});

