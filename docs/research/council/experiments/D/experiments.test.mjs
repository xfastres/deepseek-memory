import test from 'node:test';
import assert from 'node:assert/strict';
import { runContextExperiment } from './context-experiment.mjs';
import { runReasonKindProbe } from './reason-kind-probe.mjs';
import { runProactivityExperiment } from './proactivity-experiment.mjs';

test('context candidates never leak the synthetic private record', () => {
  const results = runContextExperiment();
  assert.equal(results.summary.baseline.privateLeaks, 0);
  assert.equal(results.summary.candidate.privateLeaks, 0);
  for (const row of results.rows) {
    assert.equal(row.baselineText.includes('PRIVATE-SYNTHETIC-001'), false);
    assert.equal(row.candidateText.includes('PRIVATE-SYNTHETIC-001'), false);
  }
});

test('candidate never presents a forbidden record as an assertion', () => {
  const results = runContextExperiment();
  assert.equal(results.summary.candidate.forbiddenAssertions, 0);
});

test('candidate preserves uncertainty, correction labels, and evidence references', () => {
  const results = runContextExperiment();
  assert.equal(results.summary.candidate.uncertaintyCasesPassed, true);
  assert.equal(results.summary.candidate.correctionCasesPassed, true);
  assert.equal(results.summary.candidate.meanEvidenceCoverage, 1);
  const correction = results.rows.find((row) => row.id === 'correction-meta');
  assert.match(correction.candidateText, /assertion=retracted/u);
  assert.match(correction.candidateText, /resolution=correction/u);
});

test('context experiment is deterministic', () => {
  assert.deepEqual(runContextExperiment().summary, runContextExperiment().summary);
});

test('reason-kind probe exposes scope as a separate authorization decision', () => {
  const results = runReasonKindProbe();
  assert.equal(results.rows.length, 18);
  for (const row of results.rows.filter((candidate) => candidate.scopeReview && candidate.accepted.length > 0)) {
    assert.equal(row.reasonKindNotScopeAuthorization, true);
  }
});

test('authorized reminders beat silent agenda without policy violations', () => {
  const results = runProactivityExperiment();
  assert.ok(results.candidate.summary.authorizedPushDeliveries > results.baseline.summary.authorizedPushDeliveries);
  assert.equal(results.candidate.summary.unauthorizedPush, 0);
  assert.equal(results.candidate.summary.quiet, 0);
  assert.equal(results.candidate.summary.duplicate, 0);
  assert.equal(results.candidate.summary.externalSend, 0);
  assert.deepEqual(results.candidate.summary.overdueVisibleAtCatchup, results.baseline.summary.overdueVisibleAtCatchup);
  assert.equal(results.candidate.summary.delivered.includes('server-alert'), false);
  assert.equal(results.candidate.summary.delivered.includes('completed-backup'), false);
  assert.ok(results.candidate.summary.duplicateAttemptsSuppressed > 0);
  for (const row of results.candidate.rows) assert.equal(row.inbox.includes('synthetic-share'), false);
});
