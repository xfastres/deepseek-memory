import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CharacterCore, makeEvidence } from '../src/index.js';

export const fixed = '2026-01-01T00:00:00.000Z';
export const HOUR = 3_600_000;
export const at = (hours = 0) => new Date(Date.parse(fixed) + hours * HOUR).toISOString();
export const view = { workspaceId: 'A', now: at(200) };

export async function repository(t, options) {
  const path = await mkdtemp(join(tmpdir(), 'character-core-'));
  const core = await CharacterCore.open(path, { bornAt: fixed, ...options });
  t.after(async () => {
    try {
      await core.close();
    } finally {
      await rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
  return { path, core };
}

export function turn(text = 'We finished a synthetic test together', options = {}) {
  const { workspaceId = 'A', sensitivity = 'normal', domain = 'mixed', time = fixed,
    session = 'session', source = 'human_interactive', assistant } = options;
  const messages = [{ session_id: session, event_seq: 1, speaker: 'user', host_source: source,
    text, allowed_spans: [{ start_offset: 0, end_offset: text.length }] }];
  if (assistant) messages.push({ session_id: session, event_seq: 2, speaker: 'assistant', host_source: 'assistant_reply',
    text: assistant, allowed_spans: [{ start_offset: 0, end_offset: assistant.length }] });
  return { session_id: session, turn_seq: 3, reason: 'completed', scope: workspaceId === null ? 'global' : 'workspace',
    workspace_id: workspaceId, sensitivity, domain, occurred_at: time, messages };
}

export function candidate(input, type, payload, extra = {}) {
  const evidence = input.messages.map(message => makeEvidence(message));
  return { type, payload, source_kind: 'subjective', evidence, depends_on: [], derived_from: [], resolves: [], facts: [], ...extra };
}

export function episode(input, summary, extra = {}) {
  return candidate(input, 'episode', { title: summary.slice(0, 100), summary, significance_tier: 3, tags: [], ...extra });
}

export function add(core, name, options = {}, payload = {}, fields = {}) {
  const input = turn(options.text ?? 'Synthetic evidence for ' + name, options);
  return core.appendOwnerEvent(input, { ...episode(input, name, payload), ...fields }, options.key ?? name.replace(/[^A-Za-z0-9_-]/g, '-'));
}

export function control(core, key, target, op, patch = null, options = {}) {
  const input = turn('I explicitly request this synthetic change', options);
  return core.appendOwnerEvent(input, candidate(input, 'amendment', {
    target_event_id: target, op, patch, by: 'user', reason: 'Local owner request',
  }), key);
}

