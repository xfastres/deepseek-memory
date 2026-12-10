import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  APP_ROUTE_NAMES,
  apply,
  createPingHandler,
  createPingTool,
  createRoutes,
  isLoopbackAddress,
  isLoopbackHostname,
  isTrustedRequest,
  PING_PATH,
  probeRuntime,
  probeSqlite,
} from '../index.js';

function makeRequest({ remoteAddress = '127.0.0.1', method = 'GET', headers = {} } = {}) {
  return {
    method,
    socket: { remoteAddress },
    headers: { host: '127.0.0.1:51840', ...headers },
  };
}

function makeResponse() {
  const captured = { status: 0, headers: null, body: '' };
  return {
    captured,
    writeHead(status, headers) { captured.status = status; captured.headers = headers; },
    end(body) { captured.body = body ?? ''; },
  };
}

async function callPing(request) {
  const res = makeResponse();
  await createPingHandler()(request, res);
  return { status: res.captured.status, json: JSON.parse(res.captured.body) };
}

test('the Host half exposes the ping probe plus the memory routes', () => {
  const routes = createRoutes({ dataDir: 'C:/tmp/never-touched', lookup: () => undefined });
  assert.equal(routes[0].kind, 'exact');
  assert.equal(routes[0].path, PING_PATH);
  assert.equal(typeof routes[0].handler, 'function');
  const paths = routes.map((route) => route.path);
  assert.deepEqual(paths, [
    PING_PATH,
    '/api/dsh-memory/trace/switch',
    '/api/dsh-memory/trace',
    '/api/dsh-memory/state',
    '/api/dsh-memory/history',
    '/api/dsh-memory/changes',
    '/api/dsh-memory/export',
    '/api/dsh-memory/add',
    '/api/dsh-memory/update',
    '/api/dsh-memory/retract',
    '/api/dsh-memory/migrate',
    '/api/dsh-memory/candidates',
    '/api/dsh-memory/candidate',
    '/api/dsh-memory/review',
    '/api/dsh-memory/objections',
    '/api/dsh-memory/objections/clear',
    '/api/dsh-memory/settings',
    '/api/dsh-memory/proposals',
    '/api/dsh-memory/injections',
    '/api/dsh-memory/undo',
    '/api/dsh-memory/receipts',
    '/api/dsh-memory/character/workspace',
  ]);
  assert.equal(new Set(paths).size, paths.length, 'route paths must be distinct');
  for (const route of routes) {
    assert.equal(route.kind, 'exact');
    assert.equal(typeof route.handler, 'function');
  }
});

test('building the route list touches no disk', () => {
  // A directory that does not exist stands in for a broken data path: only a
  // request may open it, never plugin activation.
  assert.doesNotThrow(() => createRoutes({ dataDir: 'C:/definitely/not/here', lookup: () => undefined }));
});

test('a loopback request with a loopback Host header gets a JSON answer', async () => {
  const { status, json } = await callPing(makeRequest());
  assert.equal(status, 200);
  assert.equal(json.ok, true);
  assert.equal(json.plugin, '@local/dsh-memory');
  assert.equal(typeof json.time, 'string');
  assert.ok(!Number.isNaN(Date.parse(json.time)));
  assert.equal(typeof json.runtime.node, 'string');
  assert.equal(typeof json.runtime.sqlite.ok, 'boolean');
});

test('a same-origin browser Origin passes', async () => {
  const { status } = await callPing(makeRequest({ headers: { origin: 'http://127.0.0.1:51840' } }));
  assert.equal(status, 200);
});

test('non-loopback sockets, hosts, cross-site and foreign origins are refused', async () => {
  assert.equal((await callPing(makeRequest({ remoteAddress: '10.0.0.5' }))).status, 403);
  assert.equal((await callPing(makeRequest({ headers: { host: 'evil.example.com' } }))).status, 403);
  assert.equal((await callPing(makeRequest({ headers: { 'sec-fetch-site': 'cross-site' } }))).status, 403);
  assert.equal((await callPing(makeRequest({ headers: { origin: 'http://evil.example.com' } }))).status, 403);
  assert.equal((await callPing(makeRequest({ remoteAddress: null }))).status, 403);
  assert.equal((await callPing({ method: 'GET', headers: { host: '127.0.0.1:51840' } })).status, 403);
});

test('the fence only accepts get and head', async () => {
  assert.equal((await callPing(makeRequest({ method: 'POST' }))).status, 405);
  assert.equal((await callPing(makeRequest({ method: 'GET' }))).status, 200);
  assert.equal((await callPing(makeRequest({ method: 'HEAD' }))).status, 200);
});

test('the request fence recognises loopback shapes only', () => {
  assert.equal(isLoopbackAddress('127.0.0.1'), true);
  assert.equal(isLoopbackAddress('::1'), true);
  assert.equal(isLoopbackAddress('192.168.1.2'), false);
  assert.equal(isLoopbackHostname('localhost'), true);
  assert.equal(isLoopbackHostname('127.0.0.1'), true);
  assert.equal(isLoopbackHostname('example.com'), false);
  assert.equal(isTrustedRequest(undefined), false);
  assert.equal(isTrustedRequest({ socket: { remoteAddress: '127.0.0.1' } }), false);
});

test('the runtime probe answers sqlite and trigram fts5 in one cached call', async () => {
  const first = await probeRuntime();
  assert.equal(typeof first.node, 'string');
  assert.equal(typeof first.sqlite.ok, 'boolean');
  assert.equal(typeof first.sqlite.fts5, 'boolean');
  assert.equal(typeof first.sqlite.trigram, 'boolean');
  assert.equal(await probeSqlite(), first.sqlite);
  assert.equal(await probeSqlite(), await probeSqlite());
});

test('the ping tool is a well-formed read-only tool definition', async () => {
  const tool = createPingTool();
  assert.equal(tool.name, 'dsh_memory_ping');
  assert.equal(typeof tool.description, 'string');
  assert.equal(tool.parameters.type, 'object');
  assert.equal(typeof tool.output.schema, 'object');
  assert.equal(typeof tool.output.render, 'function');
  assert.equal(typeof tool.execute, 'function');
  const value = await tool.execute({}, {});
  assert.equal(value.ok, true);
  assert.equal(value.plugin, '@local/dsh-memory');
  assert.equal(typeof value.runtime.sqlite.ok, 'boolean');
  const blocks = tool.output.render({}, value);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].type, 'text');
  assert.match(blocks[0].text, /dsh-memory/);
});

test('apply registers every route and the four flat tools through the documented service access', async () => {
  const disposers = [];
  const registered = [];
  const tooled = [];
  const webServer = { register(route) { registered.push(route); return () => {}; } };
  const tools = { register(definition) { tooled.push(definition); return () => {}; } };
  const ctx = {
    get: (name) => ({ webServer, tools })[name],
    effect: fn => disposers.push(fn()),
  };
  try {
    apply(ctx);
    assert.equal(registered.length, APP_ROUTE_NAMES.length + 3);
    assert.equal(registered[0].path, PING_PATH);
    assert.deepEqual(tooled.map(definition => definition.name),
      ['memory_write', 'memory_search', 'knowledge_search', 'knowledge_read']);
    for (const tool of tooled) {
      assert.equal(tool.parameters.type, 'object');
      assert.equal(tool.parameters.oneOf, undefined);
      const refusal = await tool.execute({}, {});
      assert.deepEqual(refusal, { ok: false, code: 'NO_TURN_CONTEXT' });
      assert.deepEqual(tool.output.render({}, refusal), [{ type: 'text', text: JSON.stringify(refusal) }]);
    }
  } finally {
    for (const dispose of disposers.reverse()) await dispose();
  }
});

test('apply also works when services arrive as context properties', async () => {
  const registered = [];
  const disposers = [];
  const webServer = { register(route) { registered.push(route); return () => {}; } };
  try {
    apply({ webServer, effect: start => disposers.push(start()) });
    assert.equal(registered.length, APP_ROUTE_NAMES.length + 3);
    assert.equal(registered[0].path, PING_PATH);
  } finally {
    for (const dispose of disposers.reverse()) await dispose();
  }
});

test('apply never throws and registers the route once a web server exists', async () => {
  const registered = [];
  const disposers = [];
  const effect = start => disposers.push(start());
  const webServer = { register(route) { registered.push(route); return () => {}; } };

  try {
    assert.doesNotThrow(() => apply(undefined));
    assert.doesNotThrow(() => apply({ effect }));
    assert.doesNotThrow(() => apply({ effect, get: () => undefined }));
    assert.doesNotThrow(() => apply({ effect, get: () => ({ register() { throw new Error('boom'); } }) }));
    apply({ effect, get: name => name === 'webServer' ? webServer : undefined });
    assert.equal(registered.length, APP_ROUTE_NAMES.length + 3);
    assert.equal(registered[0].path, PING_PATH);
  } finally {
    for (const dispose of disposers.reverse()) await dispose();
  }
});

test('one broken registration does not disable the others', async () => {
  const listeners = [];
  const disposers = [];
  const systemPrompt = { context() { return () => {}; } };
  const ctx = {
    get: (name) => ({
      tools: { register() { throw new Error('invalid definition'); } },
      systemPrompt,
    })[name],
    effect: fn => disposers.push(fn()),
    on: (event, handler) => { listeners.push({ event, handler }); return () => {}; },
  };
  try {
    apply(ctx);
    assert.ok(listeners.some(entry => entry.event === 'agent/pre-step'));
    assert.ok(listeners.some(entry => entry.event === 'agent/request'));
  } finally {
    for (const dispose of disposers.reverse()) await dispose();
  }
});

test('the ping tool schema stays inside the documented schema node shape', () => {
  const tool = createPingTool();
  assert.equal(typeof tool.output.schema.properties.injection.type, 'string', 'type must be one name, never an array');
});


test('startup registers an empty, uninterpolated prompt context and disposes it on unload', async () => {
  const contexts = [];
  const disposers = [];
  const systemPrompt = { context(entry) { contexts.push(entry); return () => contexts.pop(); } };
  try {
    apply({
      get: name => ({ systemPrompt })[name],
      effect: fn => disposers.push(fn()),
      on: () => () => {},
    });
    assert.equal(contexts.length, 1);
    assert.equal(contexts[0].interpolate, false);
    assert.equal(contexts[0].text({ scope: { sessionId: 'new' } }), '');
  } finally {
    for (const dispose of disposers.reverse()) await dispose();
  }
  assert.equal(contexts.length, 0);
});
