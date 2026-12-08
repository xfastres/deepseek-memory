import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CharacterCore, FakeProvider, LoopbackProvider } from '../src/index.js';
import { episode, repository, turn, view } from '../fixtures/synthetic.js';

function extract(turns) {
  return turns.map(({ key, turn: input }) => {
    const messages = input.messages.map(({ spans, ...identity }) => ({
      ...identity, text: spans[0].text, allowed_spans: [{ start_offset: 0, end_offset: spans[0].text.length }],
    }));
    return { key, candidates: [episode({ ...input, messages }, messages[0].text)] };
  });
}

test('two FakeProviders exercise offline chat, classification, batching and crash boundary replay', async t => {
  const { core, path } = await repository(t);
  const identity = await core.identity();
  const calls = [];
  const first = new FakeProvider({ model: 'first-fixture', extract: async turns => {
    calls.push(turns.map(({ turn }) => [turn.workspace_id, turn.sensitivity]));
    return extract(turns);
  } });
  const second = new FakeProvider({ model: 'second-fixture', chat: ({ context }) => context, extract });
  const input = turn('Synthetic first experience');
  const chat = await core.chat(first, input, 'first', view);
  assert.equal(chat.extraction, 'queued');
  for (const [workspaceId, sensitivity, session] of [['A', 'private', 'private'], ['A', 'local_only', 'local'], ['B', 'normal', 'other']]) {
    await core.queueCompleted(turn('Synthetic ' + session + ' example', { workspaceId, sensitivity, session }));
  }
  const recovered = await CharacterCore.open(path);
  const status = await recovered.drain(first);
  assert.equal(status.filter(item => item.status === 'done').length, 3);
  assert.equal(status.filter(item => item.status === 'skipped').length, 1);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(batch => batch.length === 1 && batch[0][1] !== 'private'));
  assert.equal((await recovered.recall('first', view)).length, 1);
  const after = await recovered.chat(second, turn('Synthetic second experience', { session: 'second' }), 'first', view);
  assert.match(after.reply, /Synthetic first experience/);
  assert.deepEqual(await recovered.identity(), identity);
  assert.equal(await recovered.queueCompleted(input), chat.key);
  await assert.rejects(recovered.queueCompleted(turn('conflicting experience')), /idempotency conflict/);
  const cursorFile = join(path, 'extraction-cursor.json');
  const saved = JSON.parse(await readFile(cursorFile, 'utf8'));
  const pending = saved.turns[after.key];
  const prepared = { ...pending, status: 'prepared', candidates: extract([{ key: after.key, turn: {
    ...pending.turn, messages: pending.turn.messages.map(({ text, allowed_spans, ...message }) =>
      ({ ...message, spans: allowed_spans.map(span => ({ ...span, text: text.slice(span.start_offset, span.end_offset) })) })),
  } }])[0].candidates, provider_kind: 'fixture', appraiser: second.meta };
  saved.turns[after.key] = prepared;
  await writeFile(cursorFile, JSON.stringify(saved));
  await recovered.close();
  const interrupted = spawnSync(process.execPath,
    [fileURLToPath(new URL('../fixtures/worker.mjs', import.meta.url)), 'after-journal', path],
    { encoding: 'utf8', windowsHide: true, timeout: 10000 });
  assert.equal(interrupted.status, 23, interrupted.stderr);
  assert.equal(JSON.parse(await readFile(cursorFile, 'utf8')).turns[after.key].status, 'prepared');
  const rebooted = await CharacterCore.open(path);
  assert.equal((await rebooted.drain()).find(item => item.key === after.key).status, 'done');
  assert.equal((await rebooted.recall('second', view)).length, 1);
  await rebooted.close();
});

test('actual loopback transport sees only gated synthetic spans and XML; response is a fixture', async t => {
  const { core } = await repository(t);
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks));
    requests.push(payload);
    res.end(JSON.stringify(payload.action === 'chat' ? { reply: 'fixture-ok' } : extract(payload.turns)));
  });
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  const provider = new LoopbackProvider('http://127.0.0.1:' + server.address().port + '/v1/character', 'loopback-fixture');
  assert.throws(() => new LoopbackProvider('http://example.test/v1/character', 'bad'), /loopback/);
  await core.queueCompleted(turn('PRIVATE-CANARY', { sensitivity: 'private', session: 'p' }));
  await core.queueCompleted(turn('LOCAL-CANARY', { sensitivity: 'local_only', session: 'l' }));
  const complete = turn('Allowed synthetic message');
  assert.equal((await core.chat(provider, complete, '', view)).reply, 'fixture-ok');
  await core.drain(provider);
  assert.deepEqual(requests.map(item => item.action), ['chat', 'extract']);
  assert.match(requests[0].context, /character_contract/);
  assert.doesNotMatch(JSON.stringify(requests), /PRIVATE-CANARY|LOCAL-CANARY/);
  assert.equal((await core.recall('allowed', view)).length, 1);
});

test('Provider response cannot self-approve changes, attach memory IDs or commit ungrounded quotes', async t => {
  const { core } = await repository(t);
  const input = turn('Synthetic response validation');
  await core.queueCompleted(input);
  for (const kind of ['approve', 'l1', 'quote']) {
    const provider = new FakeProvider({ extract: ([{ key }]) => {
      const item = episode(input, 'Synthetic response validation');
      if (kind === 'approve') item.type = 'amendment';
      if (kind === 'l1') item.facts = ['some-memory-id'];
      if (kind === 'quote') item.evidence[0].quote_sha256 = '0'.repeat(64);
      return [{ key, candidates: [item] }];
    } });
    await assert.rejects(core.drain(provider));
    assert.equal((await core.extractionStatus())[0].status, 'pending');
    assert.equal((await core.exportDossier(view)).episodes.length, 0);
  }
});

