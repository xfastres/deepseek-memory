import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInferenceGuard, OutboundBoundaryError } from '../host/inference-guard.js';

// Synthetic transport fixtures never open a socket. The historical RC.5 probe is separate.
const route = Object.freeze({ provider: 'fixture', model: 'offline', baseURL: 'http://127.0.0.1:43125/v1' });
const binding = Object.freeze({ sessionId: 'fixed-session', routeSnapshot: route, messages: ['fictitious note'] });

function setup(t, llm) {
  const listeners = new Map();
  const ctx = {
    llm,
    on(name, handler) {
      listeners.set(name, handler);
      return () => listeners.delete(name);
    },
  };
  const guard = createInferenceGuard({ getPolicy: () => 'active-model', getTrustedExtractionRoutes: () => [route] });
  const dispose = guard.installHooks(ctx);
  t.after(dispose);
  const register = () => {
    guard.registerSessionStart(binding.sessionId, { inheritedEventCount: 0 });
    guard.setSessionModel(binding.sessionId, route);
  };
  register();
  return { ctx, listeners, guard, dispose, register };
}

test('trusted extraction admission requires current LLM wrapping and a session lifecycle hook', t => {
  const { ctx, guard } = setup(t);
  assert.throws(() => guard.assertTrustedExtraction(binding), OutboundBoundaryError);
  const stream = () => assert.fail('an admission query should not call the LLM');
  ctx.llm = { stream };
  assert.equal(guard.ensureServicesGuarded(ctx), true);
  assert.equal(guard.assertTrustedExtraction(binding).sessionId, binding.sessionId);
  for (const invalid of [null, undefined, 42, {}, []]) {
    assert.throws(() => guard.assertTrustedExtraction(invalid), OutboundBoundaryError);
  }

  ctx.llm.stream = stream;
  assert.equal(guard.ensureServicesGuarded(ctx), false);
  assert.throws(() => guard.assertTrustedExtraction(binding), OutboundBoundaryError);

  const hookless = createInferenceGuard({ getPolicy: () => 'active-model', getTrustedExtractionRoutes: () => [route] });
  // A host that accepts an event name without returning a lifecycle disposer isn't proved ready.
  t.after(hookless.installHooks({ llm: { stream }, on() {} }));
  hookless.registerSessionStart(binding.sessionId, { inheritedEventCount: 0 });
  hookless.setSessionModel(binding.sessionId, route);
  assert.throws(() => hookless.assertTrustedExtraction(binding), OutboundBoundaryError);
});

test('a synthetic host lifecycle event retires the session id for extraction and prompt eligibility', t => {
  const { listeners, guard, register } = setup(t, { stream: () => assert.fail('this case is admission-only') });
  assert.equal(guard.assertTrustedExtraction(binding).sessionId, binding.sessionId);
  assert.equal(guard.canInjectForSession(binding.sessionId, route).allowed, true);
  const disposeSession = listeners.get('session/disposed');
  assert.equal(typeof disposeSession, 'function');
  disposeSession({ id: binding.sessionId });
  register(); // repeated agent notifications must not reopen that retired identity
  assert.throws(() => guard.assertTrustedExtraction(binding), OutboundBoundaryError);
  assert.equal(guard.canInjectForSession(binding.sessionId, route).allowed, false);
  assert.equal(guard.getSessionLocality(binding.sessionId), 'unknown');
  assert.equal(guard.hasSession(binding.sessionId), true, 'retirement is known and not a fresh first step');
});

test('a prepared extraction remains bound to the wrapped service that prepared it', async t => {
  const seen = [];
  const original = {
    async prepareCall(config) {
      return Object.freeze({ config, stream(opts) { seen.push(opts.sessionId); return 'fixture result'; } });
    },
  };
  const { ctx, guard } = setup(t, original);
  const request = { ...route, sessionId: binding.sessionId };
  const prepare = () => guard.dispatchTrustedExtraction(binding, () => original.prepareCall(request));
  const prepared = await prepare();
  assert.equal(prepared.stream(request), 'fixture result');
  assert.deepEqual(seen, [binding.sessionId]);
  ctx.llm = { stream: () => assert.fail('old preparation must not use the new service') };
  assert.equal(guard.ensureServicesGuarded(ctx), true);
  assert.throws(() => prepared.stream(request), OutboundBoundaryError);
  assert.deepEqual(seen, [binding.sessionId]);
});

test('an admitted dispatch still checks session disposal across awaited host request middleware', async t => {
  const received = [];
  const { listeners, guard, ctx } = setup(t, { stream(config) { received.push(config.sessionId); return 'fixture result'; } });
  const request = { ...route, sessionId: binding.sessionId };
  const middleware = listeners.get('agent/request');
  const dispatch = (next = () => ctx.llm.stream(request)) =>
    guard.dispatchTrustedExtraction(binding, () => middleware(request, async () => {
      await next();
      return request;
    }));
  assert.deepEqual(await dispatch(), request);
  assert.deepEqual(received, [binding.sessionId]);

  let resume;
  const pending = new Promise(resolve => { resume = resolve; });
  const job = dispatch(async () => {
    await pending;
    return ctx.llm.stream(request);
  });
  listeners.get('session/disposed')({ id: binding.sessionId });
  resume();
  await assert.rejects(job, OutboundBoundaryError);
  assert.deepEqual(received, [binding.sessionId]);
});
