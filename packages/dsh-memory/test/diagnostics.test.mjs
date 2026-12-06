import assert from 'node:assert/strict';
import { test } from 'node:test';
import { apply, createRoutes, PING_PATH } from '../index.js';

async function pingPlugin() {
  const routes = new Map();
  const disposers = [];
  const ctx = {
    webServer: { register(route) { routes.set(route.path, route.handler); return () => routes.delete(route.path); } },
    effect(start) { disposers.push(start()); },
  };
  try {
    apply(ctx);
    let body;
    await routes.get(PING_PATH)({
      method: 'GET', socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:9020' },
    }, {
      writeHead(status) { assert.equal(status, 200); },
      end(value) { body = JSON.parse(value); },
    });
    return body;
  } finally {
    for (const dispose of disposers.reverse()) await dispose();
  }
}

test('the diagnostic HTTP probe reports the constraint, log and flush stages', async () => {
  const { injection: snapshot } = await pingPlugin();
  assert.equal(typeof snapshot.constraints.loaded, 'boolean');
  assert.ok(Array.isArray(snapshot.constraints.rejected));
  assert.equal(typeof snapshot.injection_log.calls, 'number');
  assert.equal(typeof snapshot.injection_log.empty, 'number');
  assert.equal(typeof snapshot.injection_log.records, 'number');
  assert.equal(snapshot.injection_log.confirmed, undefined);
  assert.equal(snapshot.flush.written, 0);
});

test('the diagnostic snapshot omits memory bodies and legacy candidate samples', async () => {
  const value = await pingPlugin();
  assert.equal(Object.hasOwn(value.injection, 'candidate_sample'), false);
  assert.equal(Object.hasOwn(value.injection, 'text'), false);
  assert.ok(JSON.stringify(value).length < 4000);
});

test('the route table stays exact-match and distinct', () => {
  const routes = createRoutes({ dataDir: 'C:/tmp/never-touched' });
  assert.equal(routes[0].path, PING_PATH);
  const paths = routes.map(route => route.path);
  for (const name of ['injections', 'undo', 'receipts']) assert.ok(paths.includes('/api/dsh-memory/' + name));
  assert.equal(new Set(paths).size, paths.length);
  assert.ok(routes.every(route => route.kind === 'exact'));
});
