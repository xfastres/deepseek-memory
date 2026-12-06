import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createRuntimeStore } from '../host/runtime-store.js';

const REF = { session_id: 'session-a', event_seq: 4, event_type: 'user/message' };

async function withRoot(run) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-memory-proposals-'));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('a proposal is stored open, with evidence, and is not a memory', async () => {
  await withRoot(async (root) => {
    const store = createRuntimeStore({ root });
    const proposal = await store.addProposal({
      action: 'update', targetMemoryId: 'M-1', content: '新内容', sourceRef: REF, kind: 'wrong', reason: '记错了',
    });
    assert.equal(proposal.status, 'open');
    assert.equal(proposal.origin, 'llm');
    assert.equal(proposal.target_memory_id, 'M-1');
    assert.deepEqual(proposal.source_refs, [REF]);
    assert.deepEqual(await store.listProposals(), [proposal]);
    assert.equal((await store.summary()).proposals, 1);
    assert.deepEqual(await store.listCandidates(), [], 'a proposal never enters the candidate queue');
  });
});

test('a proposal without evidence, content or target is refused', async () => {
  await withRoot(async (root) => {
    const store = createRuntimeStore({ root });
    const code = (input) => store.addProposal(input).then(() => 'accepted', (error) => error.code);

    assert.equal(await code({ action: 'update', targetMemoryId: 'M-1', content: 'x' }), 'no-evidence');
    assert.equal(await code({ action: 'update', targetMemoryId: 'M-1', content: '  ', sourceRef: REF }), 'empty');
    assert.equal(await code({ action: 'update', content: 'x', sourceRef: REF }), 'empty-target');
    assert.equal(await code({ action: 'retract', sourceRef: REF }), 'empty-target');
    assert.equal(await code({ action: 'write', targetMemoryId: 'M-1', content: 'x', sourceRef: REF }), 'invalid-action');
    assert.equal(await code({ action: 'update', targetMemoryId: 'M-1', content: 'x', kind: 'maybe', sourceRef: REF }), 'invalid-kind');
    // An add proposal needs no target, but still needs content and evidence.
    assert.equal(await code({ action: 'add', sourceRef: REF }), 'empty');
    const added = await store.addProposal({ action: 'add', content: '新记忆', type: 'fact', sourceRef: REF });
    assert.equal(added.target_memory_id, null);
    assert.equal(added.type, 'fact');

    const instruction = await store.addProposal({ action: 'add', content: '回答用中文', type: 'instruction', sourceRef: REF });
    assert.equal(instruction.type, 'constraint', 'the rule kind is stored as the ledger type');
    assert.equal(await code({ action: 'add', content: '一条来路不明的提案', type: 'gossip', sourceRef: REF }), 'invalid-type');
    assert.equal((await store.listProposals()).some((entry) => entry.type === 'gossip'), false);

    const update = await store.addProposal({ action: 'update', targetMemoryId: 'M-1', content: '改一句', type: 'gossip', sourceRef: REF });
    assert.equal(update.type, null, 'an update keeps the target type, so a bad type is not stored');
  });
});

test('an identical open proposal is not doubled, a resolved one may be proposed again', async () => {
  await withRoot(async (root) => {
    const store = createRuntimeStore({ root });
    const first = await store.addProposal({ action: 'update', targetMemoryId: 'M-1', content: '新内容', sourceRef: REF });
    await assert.rejects(
      () => store.addProposal({ action: 'update', targetMemoryId: 'M-1', content: '新内容', sourceRef: REF }),
      (error) => error.code === 'duplicate',
    );
    await store.setProposalStatus(first.id, 'rejected');
    const second = await store.addProposal({ action: 'update', targetMemoryId: 'M-1', content: '新内容', sourceRef: REF });
    assert.notEqual(second.id, first.id);
  });
});

test('an unknown proposal status is refused', async () => {
  await withRoot(async (root) => {
    const store = createRuntimeStore({ root });
    const proposal = await store.addProposal({ action: 'add', content: '新记忆', tech: undefined, sourceRef: REF });
    await assert.rejects(() => store.setProposalStatus(proposal.id, 'maybe'), (error) => error.code === 'invalid-status');
    await assert.rejects(() => store.setProposalStatus('P-nope', 'accepted'), (error) => error.code === 'missing');
  });
});
