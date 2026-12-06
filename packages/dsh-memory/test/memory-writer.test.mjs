import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMemoryWriter, turnWriteKey, WriteGateError } from '../host/memory-writer.js';
import { toApiError } from '../host/ledger-service.js';

const turnContext = Object.freeze({ ownerId: 'owner', workspaceId: null, sessionId: 's1', requestId: 'r1' });
const args = { op: 'save', content: 'A durable preference' };
const savedPrivate = Object.freeze({ ok: true, op: 'save', status: 'saved_private', sensitivity: 'private', notice: 'Saved privately' });

test('model calls pass through unchanged and committed receipts use the engine retry key', async () => {
  const sanitized = Object.freeze({ ok: true, op: 'save', status: 'saved', ref: 'M#public~1' });
  const execution = [];
  const lookups = [];
  const writer = createMemoryWriter({
    service: {
      async executeTool(...input) { execution.push(input); return sanitized; },
      async findReceiptByKey(key) {
        lookups.push(key);
        return { change_id: 'C-1', memory_id: 'M-1', committed_at: '2026-02-10T12:00:00Z', content: 'ignored' };
      },
    },
  });
  for (let i = 0; i < 2; i++) {
    assert.equal(await writer.writeFromTurn({ args, turnContext, callId: 'call-1' }), sanitized);
  }
  assert.deepEqual(execution[0], ['memory_write', args, turnContext, { callId: 'call-1', idempotencyKey: undefined }]);
  assert.deepEqual(lookups, Array(2).fill(turnWriteKey(turnContext, 'call-1')));
  assert.deepEqual(writer.recentReceipts(5), [{
    id: 'C-1', op: 'save', status: 'saved', changeId: 'C-1', memoryId: 'M-1',
    sessionId: 's1', undoable: true, redacted: false, notice: null, at: '2026-02-10T12:00:00Z',
  }]);
});

test('a private duplicate, an unchanged write, errors and a failed lookup leave no receipt', async () => {
  const results = [
    savedPrivate, savedPrivate, { ok: true, code: 'NOOP_UNCHANGED' }, { ok: true, code: 'PRIVATE_NOOP' },
    { ok: false, code: 'SECRET_DETECTED', category: 'llm-api-key' }, savedPrivate,
  ];
  const lookups = [];
  const writer = createMemoryWriter({
    service: {
      async executeTool() { return results.shift(); },
      async findReceiptByKey(key) {
        lookups.push(key);
        if (key === 'landed') return { change_id: 'C-2', memory_id: 'M-2', content: 'private content' };
        if (key === 'lookup-failed') throw new Error('read failed after execution');
      },
    },
  });
  assert.equal(await writer.writeFromTurn({ args, turnContext, idempotencyKey: 'landed' }), savedPrivate);
  assert.equal(await writer.writeFromTurn({ args, turnContext, idempotencyKey: 'duplicate' }), savedPrivate);
  assert.equal((await writer.writeFromTurn({ args, turnContext, idempotencyKey: 'unchanged' })).code, 'NOOP_UNCHANGED');
  assert.equal((await writer.writeFromTurn({ args, turnContext, idempotencyKey: 'noop' })).code, 'PRIVATE_NOOP');
  assert.equal((await writer.writeFromTurn({ args, turnContext, idempotencyKey: 'refused' })).code, 'SECRET_DETECTED');
  assert.equal(await writer.writeFromTurn({ args, turnContext, idempotencyKey: 'lookup-failed' }), savedPrivate);
  assert.deepEqual(lookups, ['landed', 'duplicate', 'lookup-failed']);
  const [receipt, extra] = writer.recentReceipts();
  assert.equal(extra, undefined);
  assert.equal(receipt.redacted, true);
  assert.equal(receipt.changeId, 'C-2');
  assert.ok(!JSON.stringify(receipt).includes('private content'));
});

test('trusted writes and undo return structured success or throw a mapped WriteGateError', async () => {
  const uiContext = Object.freeze({ sessionId: 'ui', allowDeclassify: false });
  const seen = [];
  const changed = { ok: true, op: 'update', status: 'updated', changeId: 'C-3', memoryId: 'M-3', memory: { sensitivity: 'private' } };
  const undone = { ok: true, op: 'undo', status: 'undone', changeId: 'C-4', memoryId: 'M-3' };
  const writer = createMemoryWriter({
    capacity: 1,
    service: {
      async open() {},
      async trustedWrite(...input) {
        seen.push(input);
        return input[2].expectedBaseChangeId ? changed : { ok: false, code: 'STALE_TARGET' };
      },
      async trustedUndo(...input) { seen.push(input); return undone; },
      errorFor: toApiError,
    },
  });
  const input = { op: 'update', target: 'M-3', content: 'New content' };
  await assert.rejects(writer.writeFromUi({ uiContext, input }), error =>
    error instanceof WriteGateError && error.status === 409 && error.code === 'STALE_TARGET' && error.error === 'stale');
  assert.equal(await writer.writeFromUi({
    uiContext, input, expectedBaseChangeId: 'C-2', idempotencyKey: 'ui-key', allowDeclassify: true,
  }), changed);
  assert.equal(seen[1][0], uiContext, 'options cannot widen an existing context');
  assert.deepEqual(seen[1][2], { expectedBaseChangeId: 'C-2', expectedBaseChangeIds: undefined, idempotencyKey: 'ui-key' });
  assert.equal(writer.recentReceipts()[0].redacted, true);
  assert.equal(await writer.undo({ uiContext, targetChangeId: 'C-3', reason: 'Undo', idempotencyKey: 'undo-key' }), undone);
  assert.deepEqual(seen[2], [uiContext, 'C-3', { reason: 'Undo', idempotencyKey: 'undo-key' }]);
  assert.deepEqual(writer.recentReceipts().map(receipt => receipt.changeId), ['C-4']);
  assert.deepEqual(writer.recentReceipts(0), []);
});
