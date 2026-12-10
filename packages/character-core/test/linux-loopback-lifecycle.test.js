import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, fork } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CharacterCore } from '../src/index.js';

const cli = fileURLToPath(new URL('../bin/character-cli.mjs', import.meta.url));
const loopbackWorker = fileURLToPath(new URL('../fixtures/loopback-lifecycle-worker.mjs', import.meta.url));
const marker = 'moonlittrestle';
const controlMarker = 'cedarquarry';
const workspace = { workspaceId: 'synthetic-cli' };
const reply = 'synthetic-loopback-ok';
// Do not pass parent credentials, proxies, runtime preload options, or persisted profile locations.
const childEnv = Object.fromEntries(['SystemRoot', 'WINDIR', 'TMPDIR', 'TMP', 'TEMP']
  .flatMap(name => process.env[name] === undefined ? [] : [[name, process.env[name]]]));

function runCli(directory, lines) {
  return new Promise((resolve, reject) => {
    const run = execFile(process.execPath, [cli, directory], {
      encoding: 'utf8', timeout: 10_000, windowsHide: true, env: childEnv,
    }, (error, stdout, stderr) => {
      if (error) reject(new Error('synthetic CLI failed: ' + stderr, { cause: error }));
      else resolve({ pid: run.pid, stdout });
    });
    run.stdin.on('error', reject);
    run.stdin.end(lines.join('\n') + '\n');
  });
}

function nextWorkerMessage(child, errors, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    function dispose() {
      signal.removeEventListener('abort', aborted);
      child.off('message', message);
      child.off('exit', exited);
      child.off('error', exited);
    }
    function aborted() { dispose(); reject(signal.reason); }
    function message(value) { dispose(); resolve(value); }
    function exited(status) { dispose(); reject(new Error('warm worker exited early: ' + status + '\n' + errors())); }
    child.once('message', message).once('exit', exited).once('error', exited);
    signal.addEventListener('abort', aborted, { once: true });
  });
}

test('real 127.0.0.1 transport on a warm S3 child reflects a separately completed CLI withdrawal', {
  timeout: 25_000,
}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 's3-linux-loopback-'));
  const requests = [];
  const server = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      const body = JSON.parse(bytes.toString('utf8'));
      requests.push({ url: req.url, method: req.method, contentType: req.headers['content-type'],
        host: req.headers.host, peer: req.socket.remoteAddress, bytes: bytes.length, body });
      const result = body.action === 'chat' ? { reply } : body.action === 'extract'
        ? body.turns.map(({ key }) => ({ key, candidates: [] })) : null;
      res.writeHead(result !== null ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    } catch {
      res.writeHead(400);
      res.end();
    }
  });
  let worker, done, cold;
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const port = server.address().port;
    const first = await runCli(directory, [
      'We designed a ' + marker + ' bridge as a synthetic exercise.',
      'The ' + controlMarker + ' topic is an unrelated synthetic experience.',
      '/quit',
    ]);
    async function journal() {
      const text = await readFile(join(directory, 'journal.jsonl'), 'utf8');
      return text.trim().split('\n').map(JSON.parse);
    }
    const initial = await journal();
    const origin = initial.find(row => row.type === 'episode' && row.payload.summary.includes(marker));
    const control = initial.find(row => row.type === 'episode' && row.payload.summary.includes(controlMarker));
    assert.ok(origin && control && origin.event_id !== control.event_id);
    assert.match(first.stdout, /Synthetic reply/u);

    // A valid-looking, nonexistent event ID can contain a phone-shaped digit run.
    // It must reach the journal target check without relaxing free-text privacy.
    const phoneShapedId = 'ev-13900000000abcdefabcdefa';
    assert.match(phoneShapedId, /^ev-[a-f0-9]{24}$/u);
    await assert.rejects(runCli(directory, ['/withdraw ' + phoneShapedId, '/quit']), /unavailable amendment target/u);
    await assert.rejects(runCli(directory, ['Synthetic phone-shaped input: 13900000000', '/quit']), /secret or PII detected/u);
    assert.deepEqual(await journal(), initial, 'rejected inputs must not mutate the journal');

    worker = fork(loopbackWorker, [directory, String(port), marker],
      { execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true, env: childEnv });
    let errors = '';
    worker.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
    const read = () => nextWorkerMessage(worker, () => errors, t.signal);
    const ready = await read();
    done = once(worker, 'exit');
    const phase = name => {
      const response = read();
      worker.send(name);
      return response;
    };
    assert.equal(ready.phase, 'ready');
    assert.equal(ready.pid, worker.pid);
    assert.notEqual(ready.pid, first.pid);

    const before = await phase('before');
    assert.deepEqual(before.matches, [origin.event_id]);
    assert.equal(before.result.reply, reply);
    assert.equal(before.extracted.status, 'done');
    assert.deepEqual(before.extracted.event_ids, []);

    // Await the owner CLI's successful exit and a durable journal row before requesting the next turn.
    const removed = await runCli(directory, ['/withdraw ' + origin.event_id, '/quit']);
    assert.notEqual(removed.pid, ready.pid);
    const amendment = (await journal()).find(row => row.type === 'amendment'
      && row.payload.op === 'retract' && row.payload.target_event_id === origin.event_id);
    assert.ok(amendment);
    assert.ok(removed.stdout.includes(amendment.event_id));

    const after = await phase('after');
    assert.equal(before.pid, ready.pid);
    assert.equal(after.pid, ready.pid, 'exercise the same already-opened state, not a cache-free second child');
    assert.equal(after.result.reply, reply);
    assert.deepEqual(after.matches, []);
    assert.equal(after.extracted.status, 'done');
    assert.deepEqual(after.extracted.event_ids, []);
    assert.notEqual(before.result.key, after.result.key);

    assert.deepEqual(requests.map(item => item.body.action), ['chat', 'extract', 'chat', 'extract']);
    for (const request of requests) {
      assert.equal(request.url, '/v1/character');
      assert.equal(request.method, 'POST');
      assert.equal(request.contentType, 'application/json');
      assert.equal(request.peer, '127.0.0.1');
      assert.equal(request.host, '127.0.0.1:' + port);
      assert.equal(request.body.model, 'linux-local-fixture');
      assert.ok(request.bytes > 0);
    }
    assert.match(requests[0].body.context, new RegExp(marker, 'u'));
    assert.doesNotMatch(JSON.stringify(requests.slice(2)), new RegExp(marker, 'u'));
    assert.match(requests[0].body.context, /character_contract/u);
    assert.match(requests[2].body.context, /character_contract/u);

    worker.send('stop');
    assert.deepEqual(await done, [0, null], errors);
    cold = await CharacterCore.open(directory);
    assert.equal((await cold.identity()).character_id, ready.identity);
    assert.deepEqual(await cold.recall(marker, workspace), []);
    assert.deepEqual((await cold.recall(controlMarker, workspace)).map(row => row.id), [control.event_id]);
    const chatDigests = [requests[0], requests[2]].map(({ body }) => createHash('sha256').update(body.context).digest('hex'));
    t.diagnostic(JSON.stringify({ http_requests: requests.length, actions: requests.map(item => item.body.action),
      wire_bytes: requests.map(item => item.bytes), loopback_peer: '127.0.0.1',
      warm_process_preserved: true, withdrawal_committed_before_second_turn: true,
      before_marker_visible: true, after_marker_visible: false, unrelated_episode_preserved: true, chat_context_sha256: chatDigests }));
  } finally {
    if (worker && worker.exitCode === null && worker.signalCode === null) {
      done ??= once(worker, 'exit');
      worker.kill();
      await done.catch(() => {});
    }
    await cold?.close();
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
    await rm(directory, { recursive: true, force: true });
  }
});
