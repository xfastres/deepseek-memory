import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { apply } from './ai-brain-host-observer.mjs';

test('adapter diagnostic records the exact-route predicate, never headers or URL strings', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-local-diagnostics-'));
  const oldHome = process.env.DSH_HOME;
  const oldPort = process.env.DSH_M2_PROBE_PORT;
  t.after(async () => {
    if (oldHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = oldHome;
    if (oldPort === undefined) delete process.env.DSH_M2_PROBE_PORT;
    else process.env.DSH_M2_PROBE_PORT = oldPort;
    await rm(root, { recursive: true, force: true });
  });
  process.env.DSH_HOME = root;
  process.env.DSH_M2_PROBE_PORT = '43125';
  const handlers = new Map();
  apply({ systemPrompt: { context() {} }, on: (name, handler) => handlers.set(name, handler),
    effect: install => install()() });
  const observe = handlers.get('llm-pi-ai/request-headers');
  const next = () => 'unchanged';
  const headerSentinel = { authorization: 'not logged' };
  const route = { provider: 'probe-loopback', model: 'probe-model', baseURL: 'http://127.0.0.1:43125/v1', sessionId: 'synthetic' };
  assert.equal(observe(route, headerSentinel, next), 'unchanged');
  observe({ ...route, baseURL: 'http://127.0.0.1:43125/other' }, headerSentinel, next);
  observe({ ...route, provider: 'not-a-probe' }, headerSentinel, next);
  const lines = (await readFile(join(root, 'probe.jsonl'), 'utf8')).trim().split('\n');
  assert.deepEqual(lines.map(JSON.parse), [true, false].map(exactLoopbackRoute => ({
    kind: 'adapter-route', provider: 'probe-loopback', model: 'probe-model', exactLoopbackRoute, sessionIdPresent: true,
  })));
});
