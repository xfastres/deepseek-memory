// Only loaded by the existing isolated real-DSH acceptance harness in --growth mode.
// No network, no credentials, no arbitrary prompt-to-candidate interpretation.
import { apply as applyCharacter, inject, name } from '../../packages/dsh-memory/character-host.js';
import { FakeProvider, makeEvidence } from '../../packages/character-core/src/index.js';
export { inject, name };
const cases = new Map([
  ['We observed the shimmering aurora borealis near the northern lake', { topic: 'R2 Aurora', marker: 'R2 AFFECT AURORA' }],
  ['By the northern lake we carried a warm cedar lantern along the pine trail', { topic: 'R2 Cedar', marker: 'R2 AFFECT CEDAR' }],
]);
export function apply(ctx, config = {}) {
  if (process.env.DSH_M2_2_R2_GROWTH !== '1') throw new Error('R2 fixture requires isolated growth mode');
  const evaluationProvider = new FakeProvider({ model: 'r2-synthetic-fixture', extract: batch => batch.map(({ key, turn, anchor_event_id }) => {
    const user = turn.messages.find(message => message.speaker === 'user');
    const span = user?.spans?.[0];
    const sample = cases.get(span?.text);
    if (!sample || !anchor_event_id) return { key, candidates: [] };
    const proof = makeEvidence({ ...user, text: ' '.repeat(span.start_offset) + span.text },
      { start_offset: span.start_offset, end_offset: span.end_offset });
    const common = { source_kind: 'subjective', evidence: [proof], depends_on: [], derived_from: [], resolves: [], facts: [] };
    return { key, candidates: [
      { ...common, type: 'appraisal', payload: { episode_id: anchor_event_id, emotions: [
        { label: '开心', valence_tier: 2, arousal_tier: 2, cause_text: sample.marker, cause_kind: 'shared_experience' },
      ] } },
      { ...common, type: 'interest_event', payload: { topic: sample.topic, action: 'spark', intensity_tier: 2, origin: 'shared' } },
      { ...common, type: 'relation_note', payload: { op: 'note_update', note_text: 'Synthetic shared observation' } },
    ] };
  }) });
  return applyCharacter(ctx, { ...config, evaluationProvider });
}
