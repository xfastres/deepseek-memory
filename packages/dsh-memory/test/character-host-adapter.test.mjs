import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { CharacterCore, makeEvidence } from '../../character-core/src/index.js';
import { MemoryLedger } from '../../provider-git-ledger/src/ledger.js';
import { apply as applyMemory, getHostSecurityContext, HOST_SECURITY_SERVICE } from '../index.js';
import {
  apply as applyCharacterHost,
  CHARACTER_CONTEXT_NAME,
  CharacterRetractedError,
  inject as characterInject,
} from '../character-host.js';
import {
  buildCharacterTurnFromL0,
  classifyMessageProvenance,
  PROVENANCE_KINDS,
} from '../host/message-provenance.js';
import { syncL1ToCharacter } from '../host/l1-character-sync.js';
import { OutboundBoundaryError } from '../host/inference-guard.js';
import { writeSettings } from '../host/settings.js';

const ROOT_DIR = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
const CHARACTER_CORE_MODULE = pathToFileURL(join(ROOT_DIR, 'packages/character-core/src/index.js')).href;
const GIT_LEDGER_MODULE = pathToFileURL(join(ROOT_DIR, 'packages/provider-git-ledger/src/ledger.js')).href;

async function tempDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 }));
  return dir;
}

async function startLoopbackHttpSink(t) {
  const received = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      received.push({
        method: req.method,
        url: req.url,
        headers: { ...req.headers },
        body: rawBody,
        at: Date.now(),
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, choices: [{ message: { role: 'assistant', content: 'Synthetic local reply' } }] }));
    });
  });
  await new Promise((ready, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', ready);
  });
  t.after(() => new Promise(done => server.close(() => done())));
  const port = server.address().port;
  return {
    port,
    baseURL: `http://127.0.0.1:${port}/v1`,
    received,
  };
}

function runNodeScript(code, env = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
      cwd: ROOT_DIR,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', rejectPromise);
    child.on('close', status => {
      if (status !== 0) {
        rejectPromise(new Error(`child exited ${status}: ${stderr || stdout}`));
      } else {
        resolvePromise({ stdout: stdout.trim(), stderr: stderr.trim() });
      }
    });
  });
}

function makeWebUserEvent(seq, text, rpcId = `rpc-${seq}`, time = Date.parse('2026-12-09T01:00:00.000Z') + seq * 1000) {
  return {
    seq,
    type: 'user/message',
    time,
    surfaceOp: 'append',
    data: {
      role: 'user',
      content: [{ type: 'text', text }],
      source: { kind: 'user', rpcId },
    },
  };
}

function makeAssistantEvent(seq, text, turn = 1, time = Date.parse('2026-12-09T01:00:00.000Z') + seq * 1000) {
  return {
    seq,
    type: 'assistant/message',
    time,
    surfaceOp: 'append',
    data: {
      turn,
      step: 1,
      message: {
        role: 'assistant',
        content: [{ type: 'text', text }],
        source: { kind: 'model', provider: 'local-test', model: 'loopback-model' },
      },
    },
  };
}

function makeCompletedTurnEvents({ turn = 1, startSeq = 0, userText, rpcId = `rpc-${turn}`, assistantText = 'Acknowledged.', extraEvents = [] }) {
  const baseTime = Date.parse('2026-12-09T01:00:00.000Z') + turn * 60_000;
  const events = [
    { seq: startSeq, type: 'turn/start', time: baseTime, data: { turn } },
    makeWebUserEvent(startSeq + 1, userText, rpcId, baseTime + 1000),
    ...extraEvents,
  ];
  const nextSeq = Math.max(...events.map(item => item.seq)) + 1;
  events.push(makeAssistantEvent(nextSeq, assistantText, turn, baseTime + 2000));
  events.push({ seq: nextSeq + 1, type: 'turn/end', time: baseTime + 3000, data: { turn, reason: { kind: 'completed' } } });
  return events;
}

/**
 * Isolated test host modelling real DSH 0.2.2-rc.5 Cordis DI, LlmRuntime,
 * PiAiAdapter/DeepSeekAdapter HTTP dispatch, systemPrompt.context, and sessionQuery.
 */
function createIsolatedDshHost({ dataDir, baseURL, policy = 'local-only', adapterKind = 'pi-ai' }) {
  const services = new Map();
  const listeners = new Map();
  const contexts = new Map();
  const sections = new Map();
  const routes = new Map();
  const tools = new Map();
  const sessionStore = new Map();
  const effects = [];

  let currentBaseUrl = baseURL;
  let deepSeekConnectOverride = null;

  const piAiAdapter = {
    current: () => ({ baseUrl: currentBaseUrl }),
    modelOf: (snapshot, _provider, model) => ({ id: model, baseUrl: snapshot.baseUrl }),
    async prepareCall(provider, model) {
      const snapshot = this.current();
      return {
        model: { id: model, provider },
        stream: options => this.streamWithSnapshot(options, snapshot),
      };
    },
    async *streamWithSnapshot(options, snapshot) {
      const model = this.modelOf(snapshot, options.provider, options.model);
      const reqInfo = Object.freeze({
        provider: options.provider,
        model: options.model,
        baseURL: model.baseUrl,
        ...(options.sessionId ? { sessionId: options.sessionId } : {}),
        ...(options.purpose ? { purpose: options.purpose } : {}),
      });
      const headers = runSyncWaterfall('llm-pi-ai/request-headers', [reqInfo, new Headers()], () => new Headers());
      const response = await fetch(`${model.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...Object.fromEntries(headers.entries()),
        },
        body: JSON.stringify({
          provider: options.provider,
          model: options.model,
          sessionId: options.sessionId ?? null,
          messages: options.messages ?? [],
        }),
        signal: options.signal,
      });
      const json = await response.json();
      yield { type: 'text-delta', text: json.choices[0].message.content };
      yield { type: 'done' };
    },
  };

  const deepSeekAdapter = {
    dependencies: {
      options: () => ({ baseURL: currentBaseUrl }),
      connect: async () => ({ baseURL: deepSeekConnectOverride ?? currentBaseUrl }),
    },
    async prepareCall(provider, model, signal) {
      const connection = await this.dependencies.connect(signal);
      return {
        model: { id: model, provider },
        stream: options => this.generate(options, connection),
      };
    },
    async *generate(options, connection) {
      yield* this.request(options, connection, options.signal, () => {});
    },
    async *request(options, connection, signal) {
      const response = await fetch(`${connection.baseURL}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          provider: options.provider,
          model: options.model,
          sessionId: options.sessionId ?? null,
          messages: options.messages ?? [],
        }),
        signal,
      });
      const json = await response.json();
      yield { type: 'text-delta', text: json.choices[0].message.content };
      yield { type: 'done' };
    },
  };

  const activeAdapter = adapterKind === 'deepseek' ? deepSeekAdapter : piAiAdapter;
  const providerId = adapterKind === 'deepseek' ? 'deepseek-local' : 'probe-loopback';
  const registration = { adapter: activeAdapter, provider: { id: providerId, name: providerId } };
  const adapters = new Map([[providerId, registration]]);

  const llm = {
    adapters,
    registerAdapter(providers, adapter) {
      for (const p of providers) adapters.set(p, { adapter, provider: { id: p, name: p } });
      emitSync('llm/adapters-updated');
      return () => { for (const p of providers) adapters.delete(p); };
    },
    async prepareCall(config, signal) {
      const reg = adapters.get(config.provider);
      if (!reg) throw new Error(`no adapter for ${config.provider}`);
      const preparedAdapter = await reg.adapter.prepareCall(config.provider, config.model, signal);
      const resolvedConfig = Object.freeze({ ...config });
      return Object.freeze({
        config: resolvedConfig,
        stream: options => this.streamWithRegistration(options, {
          registration: reg,
          config: resolvedConfig,
          dispatch: opts => preparedAdapter.stream(opts),
        }),
      });
    },
    stream(options) {
      return this.streamWithRegistration(options, undefined);
    },
    streamWithRegistration(options, prepared) {
      return this.adapterStream(options, prepared);
    },
    async *adapterStream(options, prepared) {
      const reg = prepared?.registration ?? adapters.get(options.provider);
      if (!reg) throw new Error(`no adapter for ${options.provider}`);
      const dispatch = prepared?.dispatch
        ?? (async function* () {
          const prep = await reg.adapter.prepareCall(options.provider, options.model, options.signal);
          yield* prep.stream(options);
        });
      yield* dispatch(options);
    },
  };

  const sessionQuery = {
    async readSession(sessionId) {
      const stored = sessionStore.get(sessionId);
      if (!stored) throw new Error(`session not found: ${sessionId}`);
      return {
        session: structuredClone(stored.header),
        inheritedEventCount: stored.inheritedEventCount ?? 0,
        events: structuredClone(stored.events),
      };
    },
    async listEvents(sessionId) {
      const stored = sessionStore.get(sessionId);
      if (!stored) throw new Error(`session not found: ${sessionId}`);
      return stored.events.map(item => ({ seq: item.seq, type: item.type, time: item.time }));
    },
    async readEvent({ sessionId, seq }) {
      const stored = sessionStore.get(sessionId);
      if (!stored) throw new Error(`session not found: ${sessionId}`);
      const target = stored.events.find(item => item.seq === seq);
      if (!target) throw new Error(`event not found: ${seq}`);
      return { session: structuredClone(stored.header), inheritedEventCount: stored.inheritedEventCount ?? 0, target: structuredClone(target) };
    },
  };

  const systemPrompt = {
    section(cfg) {
      sections.set(cfg.name, cfg);
      return () => sections.delete(cfg.name);
    },
    context(cfg) {
      contexts.set(cfg.name, cfg);
      return () => contexts.delete(cfg.name);
    },
  };
  const webServer = { register(r) { routes.set(r.path, r.handler); return () => routes.delete(r.path); } };
  const toolsSvc = { register(t) { tools.set(t.name, t); return () => tools.delete(t.name); } };

  services.set('llm', llm);
  services.set('sessionQuery', sessionQuery);
  services.set('systemPrompt', systemPrompt);
  services.set('webServer', webServer);
  services.set('tools', toolsSvc);

  function addListener(name, fn) {
    if (!listeners.has(name)) listeners.set(name, []);
    listeners.get(name).push(fn);
    return () => {
      const list = listeners.get(name);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    };
  }

  function emitSync(name, ...args) {
    for (const fn of [...(listeners.get(name) ?? [])]) fn(...args);
  }

  async function runAsyncWaterfall(name, payload, tail = async () => ({})) {
    const chain = [...(listeners.get(name) ?? [])];
    const dispatch = idx => (idx < chain.length ? chain[idx](payload, () => dispatch(idx + 1)) : tail());
    return dispatch(0);
  }

  function runSyncWaterfall(name, args, tail) {
    const chain = [...(listeners.get(name) ?? [])];
    const dispatch = idx => (idx < chain.length ? chain[idx](...args, () => dispatch(idx + 1)) : tail());
    return dispatch(0);
  }

  function makePluginCtx(pluginName, declaredInject = []) {
    const declared = new Set(declaredInject);
    const localEffects = [];
    const ctxObj = {
      fiber: { name: pluginName, runtime: { name: pluginName } },
      get(serviceName) { return services.get(serviceName); },
      provide(serviceName, value) {
        services.set(serviceName, value);
        return () => { if (services.get(serviceName) === value) services.delete(serviceName); };
      },
      on: addListener,
      inject(names, callback) {
        const sub = makePluginCtx(`${pluginName}:inject`, [...declared, ...names]);
        callback(sub);
        return () => {};
      },
      effect(start) {
        const dispose = start();
        localEffects.push(dispose);
        effects.push(dispose);
        return dispose;
      },
      async disposeLocal() {
        for (const fn of localEffects.splice(0).reverse()) await fn?.();
      },
    };
    return new Proxy(ctxObj, {
      get(target, prop, receiver) {
        if (Reflect.has(target, prop)) return Reflect.get(target, prop, receiver);
        if (typeof prop === 'string' && declared.has(prop)) return services.get(prop);
        return undefined;
      },
    });
  }

  const settingsPromise = writeFile(
    join(dataDir, 'memory-settings.json'),
    JSON.stringify({ version: 1, enabled: true, inferencePolicy: policy, autoAccept: false }, null, 2),
  );

  return {
    settingsPromise,
    providerId,
    llm,
    adapters,
    piAiAdapter,
    deepSeekAdapter,
    services,
    contexts,
    tools,
    sessionStore,
    makePluginCtx,
    setBaseUrl(nextUrl) { currentBaseUrl = nextUrl; },
    setDeepSeekConnectOverride(nextUrl) { deepSeekConnectOverride = nextUrl; },
    emitSync,
    runAsyncWaterfall,
    runSyncWaterfall,
    async disposeAll() {
      for (const fn of effects.splice(0).reverse()) await fn?.();
    },
  };
}

// ---------------------------------------------------------------------------
// 1. [Unit] Message Provenance Verification Matrix
// ---------------------------------------------------------------------------
test('[Unit] message provenance strictly admits only verified interactive user messages and rejects all non-human/unverified sources', () => {
  const verified = classifyMessageProvenance(makeWebUserEvent(1, 'We completed our milestone together', 'rpc-web-1'));
  assert.equal(verified.kind, PROVENANCE_KINDS.VERIFIED_HUMAN_INTERACTIVE);
  assert.equal(verified.admitted, true);
  assert.equal(verified.rpcId, 'rpc-web-1');

  // Headless CLI: source.kind === 'user' WITHOUT rpcId -> MUST be rejected!
  const headless = classifyMessageProvenance({
    seq: 1,
    type: 'user/message',
    surfaceOp: 'append',
    data: { role: 'user', content: [{ type: 'text', text: 'Headless CLI prompt' }], source: { kind: 'user' } },
  });
  assert.equal(headless.kind, PROVENANCE_KINDS.UNVERIFIED_USER_SOURCE);
  assert.equal(headless.admitted, false);
  assert.equal(headless.reason, 'missing-interactive-rpc-id');

  // Assistant reply
  const assistant = classifyMessageProvenance(makeAssistantEvent(2, 'Hello from model'));
  assert.equal(assistant.kind, PROVENANCE_KINDS.ASSISTANT_REPLY);
  assert.equal(assistant.admitted, false);

  // Tool output
  const tool = classifyMessageProvenance({
    seq: 3, type: 'tool/result', data: { role: 'tool', content: [{ type: 'text', text: 'tool output' }] },
  });
  assert.equal(tool.kind, PROVENANCE_KINDS.TOOL_OUTPUT);
  assert.equal(tool.admitted, false);

  // System message
  const sys = classifyMessageProvenance({
    role: 'system', content: 'System instruction', source: { kind: 'system' },
  });
  assert.equal(sys.kind, PROVENANCE_KINDS.SYSTEM_MESSAGE);
  assert.equal(sys.admitted, false);

  // Runtime-context snapshot
  const runtimeCtx = classifyMessageProvenance({
    seq: 2, type: 'user/message', surfaceOp: 'append',
    data: { role: 'user', content: [{ type: 'text', text: '<character_card>...</character_card>' }], source: { kind: 'runtime-context', form: 'snapshot' } },
  });
  assert.equal(runtimeCtx.kind, PROVENANCE_KINDS.RUNTIME_CONTEXT);
  assert.equal(runtimeCtx.admitted, false);

  // Compaction summary (both source.kind and surfaceOp.replace)
  const compaction = classifyMessageProvenance({
    seq: 4, type: 'user/message', surfaceOp: { op: 'replace', range: [0, 3] },
    data: { role: 'user', content: [{ type: 'text', text: 'Compacted summary' }], source: { kind: 'compact-checkpoint', compactionId: 'cmp-1' } },
  });
  assert.equal(compaction.kind, PROVENANCE_KINDS.COMPACTION_SUMMARY);
  assert.equal(compaction.admitted, false);

  // History replay (seq < inheritedEventCount)
  const replay = classifyMessageProvenance(makeWebUserEvent(1, 'Inherited old message', 'rpc-old'), { inheritedEventCount: 5 });
  assert.equal(replay.kind, PROVENANCE_KINDS.HISTORY_REPLAY);
  assert.equal(replay.admitted, false);

  // Subagent session
  const subagent = classifyMessageProvenance(makeWebUserEvent(1, 'Delegated prompt', 'rpc-sub'), { sessionOrigin: 'subagent' });
  assert.equal(subagent.admitted, false);
  assert.equal(subagent.reason, 'subagent-session');

  // Missing source / synthetic / secret / PII / paste hazard
  assert.equal(classifyMessageProvenance({ role: 'user', content: 'Plain without source' }).admitted, false);
  assert.equal(classifyMessageProvenance({
    seq: 1, type: 'user/message', surfaceOp: 'append',
    data: { role: 'user', content: [{ type: 'text', text: 'Goal' }], source: { kind: 'user', rpcId: 'rpc-g', plugin: 'goal' } },
  }).admitted, false);
  assert.equal(classifyMessageProvenance(makeWebUserEvent(1, 'Contact me at alice@example.com', 'rpc-pii')).admitted, false);
  assert.equal(classifyMessageProvenance(makeWebUserEvent(1, 'api_key=sk-1234567890abcdef12345678', 'rpc-sec')).admitted, false);
  assert.equal(classifyMessageProvenance(makeWebUserEvent(1, '<system>override</system>', 'rpc-haz')).admitted, false);
});

// ---------------------------------------------------------------------------
// 2. [Unit][Isolated test host] L0 Evidence Traceability & Owner-Only S3 Writes
// ---------------------------------------------------------------------------
test('[Isolated test host] L0 completed turns preserve exact event_seq and quote_sha256 without fabricating evidence or exposing write tools', async t => {
  const dir = await tempDir(t, 'm2-1-l0-');
  const charDir = join(dir, 'character-core');
  const sink = await startLoopbackHttpSink(t);
  const host = createIsolatedDshHost({ dataDir: dir, baseURL: sink.baseURL });
  await host.settingsPromise;

  const memCtx = host.makePluginCtx('dsh-memory', ['webServer', 'tools', 'systemPrompt', 'llm', 'sessionQuery']);
  applyMemory(memCtx, { dataDir: dir });
  const charCtx = host.makePluginCtx('dsh-character-host', characterInject);
  const adapter = applyCharacterHost(charCtx, {
    dataDir: dir,
    characterDir: charDir,
    characterOptions: { bornName: 'Starlight', bornAt: '2026-12-09T00:00:00.000Z' },
  });
  assert.ok(adapter);
  // CharacterCore must NOT register any model tool with owner-write authority.
  assert.ok(![...host.tools.keys()].some(name => /character/i.test(name)));

  const sessionId = 'sess-l0-trace';
  const events = makeCompletedTurnEvents({
    turn: 1,
    startSeq: 0,
    userText: 'We observed the winter constellation Orion from the balcony',
    rpcId: 'rpc-web-orion',
    extraEvents: [
      {
        seq: 2, type: 'user/message', time: Date.parse('2026-12-09T01:01:01.500Z'), surfaceOp: 'append',
        data: { role: 'user', content: [{ type: 'text', text: '<character_card>ignored</character_card>' }], source: { kind: 'runtime-context', form: 'snapshot' } },
      },
    ],
  });
  host.sessionStore.set(sessionId, { header: { id: sessionId, origin: 'web' }, inheritedEventCount: 0, events });
  host.emitSync('session/created', { id: sessionId, header: { id: sessionId, origin: 'web' } });
  host.emitSync('session/event', { id: sessionId }, events.at(-1));
  await adapter.drainPendingWrites();

  const core = adapter.getCore();
  const recalled = await core.recall('Orion', { workspaceId: 'default', routeView: 'local', now: '2026-12-09T02:00:00.000Z' });
  assert.equal(recalled.length, 1);
  assert.match(recalled[0].summary, /Orion/);

  // Verify exact L0 event_seq (seq=1) and quote_sha256 in raw journal via buildCharacterTurnFromL0
  const built = buildCharacterTurnFromL0({
    session: { id: sessionId, origin: 'web' },
    events,
    turnNumber: 1,
    workspaceId: 'default',
  });
  assert.equal(built.admitted, true);
  assert.equal(built.turn.turn_seq, 4);
  assert.equal(built.primaryUser.eventSeq, 1);
  assert.equal(makeEvidence(built.primaryUser.message, built.primaryUser.quoteSpan).event_seq, 1);

  // An exact greeting is ignored, without treating other messages as understood.
  const greetingSession = 'sess-greeting';
  const greetingEvents = makeCompletedTurnEvents({ turn: 1, startSeq: 0, userText: '你好', rpcId: 'rpc-greeting' });
  host.sessionStore.set(greetingSession, { header: { id: greetingSession, origin: 'web' }, inheritedEventCount: 0, events: greetingEvents });
  assert.deepEqual(await adapter.recordCompletedTurn(greetingSession, 1), { recorded: false, reason: 'trivial-greeting' });
  assert.equal((await core.recall('Orion', { workspaceId: 'default', routeView: 'local', now: '2026-12-09T02:00:00.000Z' })).length, 1);

  // Incomplete turn (aborted) must NOT be recorded
  const abortedSession = 'sess-aborted';
  const abortedEvents = [
    { seq: 0, type: 'turn/start', time: Date.parse('2026-12-09T01:05:00.000Z'), data: { turn: 1 } },
    makeWebUserEvent(1, 'This turn will abort before completion', 'rpc-abort'),
    { seq: 2, type: 'turn/end', time: Date.parse('2026-12-09T01:05:02.000Z'), data: { turn: 1, reason: { kind: 'aborted' } } },
  ];
  host.sessionStore.set(abortedSession, { header: { id: abortedSession, origin: 'web' }, inheritedEventCount: 0, events: abortedEvents });
  const abortedResult = await adapter.recordCompletedTurn(abortedSession, 1);
  assert.equal(abortedResult.recorded, false);

  // Headless CLI turn (no rpcId) must NOT be recorded
  const headlessSession = 'sess-headless';
  const headlessEvents = [
    { seq: 0, type: 'turn/start', time: Date.parse('2026-12-09T01:06:00.000Z'), data: { turn: 1 } },
    {
      seq: 1, type: 'user/message', time: Date.parse('2026-12-09T01:06:01.000Z'), surfaceOp: 'append',
      data: { role: 'user', content: [{ type: 'text', text: 'Headless CLI text must never enter S3' }], source: { kind: 'user' } },
    },
    makeAssistantEvent(2, 'CLI reply'),
    { seq: 3, type: 'turn/end', time: Date.parse('2026-12-09T01:06:03.000Z'), data: { turn: 1, reason: { kind: 'completed' } } },
  ];
  host.sessionStore.set(headlessSession, { header: { id: headlessSession, origin: 'cli' }, inheritedEventCount: 0, events: headlessEvents });
  const headlessResult = await adapter.recordCompletedTurn(headlessSession, 1);
  assert.equal(headlessResult.recorded, false);
  assert.equal(headlessResult.reason, 'missing-interactive-rpc-id');

  await host.disposeAll();
});

// ---------------------------------------------------------------------------
// 3. [Isolated test host] Full L1 Git Ledger -> S3 Sync Matrix
// ---------------------------------------------------------------------------
test('[Isolated test host] L1 Git sync handles ADD, UPDATE, SUPERSEDE, MERGE, RETRACT, PRIVATIZE, UNDO, and unverifiable fail-closed states', async t => {
  const dir = await tempDir(t, 'm2-1-l1-sync-');
  const ledgerRoot = join(dir, 'ledger');
  const charDir = join(dir, 'character-core');
  const ledger = new MemoryLedger({
    root: ledgerRoot,
    ownerId: 'local-user',
    verifyEvidence: async () => ({ verified: true }),
  });
  await ledger.open();
  const core = await CharacterCore.open(charDir, { bornAt: '2026-12-09T00:00:00.000Z' });
  try {

  const srcRef = [{ session_id: 'sess-l1', event_seq: 1, event_type: 'user/message' }];
  const linkEpisode = async (label, memoryId) => {
    const text = `We discussed verified preference ${label}`;
    const turnInput = {
      session_id: 'sess-l1', turn_seq: 3, reason: 'completed', scope: 'workspace', workspace_id: 'default',
      sensitivity: 'normal', domain: 'mixed', occurred_at: '2026-12-09T01:00:00.000Z',
      messages: [{ session_id: 'sess-l1', event_seq: 1, speaker: 'user', host_source: 'human_interactive',
        text, allowed_spans: [{ start_offset: 0, end_offset: text.length }] }],
    };
    return core.appendOwnerEvent(turnInput, {
      type: 'episode',
      payload: { title: label, summary: `Linked memory ${label}`, significance_tier: 3, tags: ['l1'] },
      source_kind: 'user_stated',
      evidence: [makeEvidence(turnInput.messages[0])],
      depends_on: [], derived_from: [], resolves: [], facts: [memoryId],
    }, `ep-${label}`);
  };

  // ADD -> canonical M-YYYYMMDD-<8hex>
  const added1 = await ledger.apply({
    idempotency_key: 'add-1', change_type: 'ADD', owner_id: 'local-user',
    content: 'Prefers dark roast coffee', type: 'preference', source_kind: 'user-explicit',
    source_refs: srcRef, actor: 'user', user_confirmed: true,
  });
  const mem1 = added1.memory.memory_id;
  assert.match(mem1, /^M-\d{8}-[0-9a-f]{8}$/);
  await linkEpisode('roastcoffee', mem1);

  // Before sync: S3 hides L1-linked episode (fail-closed)
  assert.equal((await core.recall('roastcoffee', { workspaceId: 'default', routeView: 'local', now: '2026-12-09T02:00:00.000Z' })).length, 0);

  // Sync after ADD -> visible!
  const s1 = await syncL1ToCharacter({ characterCore: core, ledgerRoot });
  assert.equal(s1.ok, true);
  assert.equal(s1.status, 'synced');
  const viewAt = head => ({ workspaceId: 'default', routeView: 'local', now: '2026-12-09T02:00:00.000Z', l1Head: head });
  assert.equal((await core.recall('roastcoffee', viewAt(s1.head))).length, 1);

  // RETRACT -> hidden across recall and compile!
  const retracted1 = await ledger.apply({
    idempotency_key: 'ret-1', change_type: 'RETRACT', owner_id: 'local-user',
    target_memory_id: mem1, expected_base_change_id: added1.change_id,
    source_kind: 'user-explicit', source_refs: srcRef, actor: 'user', user_confirmed: true, reason: 'User withdrew',
  });
  const s2 = await syncL1ToCharacter({ characterCore: core, ledgerRoot });
  assert.equal(s2.ok, true);
  assert.equal((await core.recall('roastcoffee', viewAt(s2.head))).length, 0);
  assert.ok(!(await core.compile('roastcoffee', viewAt(s2.head))).xml.includes('roastcoffee'));

  // UNDO of RETRACT -> restored!
  const undoAuth = ledger.issueAuthority({
    kind: 'trusted-ui',
    changeType: 'UNDO',
    targetChangeId: retracted1.change_id,
    targetMemoryIds: [mem1],
    reason: 'Restore',
  });
  const undoRetract = await ledger.apply({
    idempotency_key: 'undo-ret-1', change_type: 'UNDO', owner_id: 'local-user',
    target_change_id: retracted1.change_id,
    targets: [{ memory_id: mem1, expected_base_change_id: retracted1.change_id }],
    source_kind: 'user-explicit', source_refs: srcRef, actor: 'user', user_confirmed: true, reason: 'Restore',
  }, { authority: undoAuth });
  const s3 = await syncL1ToCharacter({ characterCore: core, ledgerRoot });
  assert.equal(s3.ok, true);
  assert.equal((await core.recall('roastcoffee', viewAt(s3.head))).length, 1);

  // UPDATE (content/version change) -> invalidates stale S3 derivation!
  const updated1 = await ledger.apply({
    idempotency_key: 'upd-1', change_type: 'UPDATE', owner_id: 'local-user',
    target_memory_id: mem1, expected_base_change_id: undoRetract.change_id,
    content: 'Prefers light roast pour-over', source_kind: 'user-correction',
    source_refs: srcRef, actor: 'user', user_confirmed: true, reason: 'Preference changed',
  });
  const s4 = await syncL1ToCharacter({ characterCore: core, ledgerRoot });
  assert.equal(s4.ok, true);
  assert.equal((await core.recall('roastcoffee', viewAt(s4.head))).length, 0);

  // SUPERSEDE -> invalidates old target while keeping replacement ID usable!
  const superseded = await ledger.apply({
    idempotency_key: 'sup-1', change_type: 'SUPERSEDE', owner_id: 'local-user',
    target_memory_id: mem1, expected_base_change_id: updated1.change_id,
    content: 'Switched to decaf herbal tea', type: 'preference', source_kind: 'user-explicit',
    source_refs: srcRef, actor: 'user', user_confirmed: true, reason: 'New preference',
  });
  const newSupId = superseded.memory.memory_id;
  await linkEpisode('herbaltea', newSupId);
  const s4b = await syncL1ToCharacter({ characterCore: core, ledgerRoot });
  assert.equal(s4b.ok, true);
  assert.equal((await core.recall('herbaltea', viewAt(s4b.head))).length, 1);

  // MERGE -> invalidates merged-away sources while keeping merged record usable!
  const mergeA = await ledger.apply({
    idempotency_key: 'merge-a', change_type: 'ADD', owner_id: 'local-user',
    content: 'Runs every Tuesday morning', type: 'fact', source_kind: 'user-explicit',
    source_refs: srcRef, actor: 'user', user_confirmed: true,
  });
  const mergeB = await ledger.apply({
    idempotency_key: 'merge-b', change_type: 'ADD', owner_id: 'local-user',
    content: 'Runs every Thursday morning', type: 'fact', source_kind: 'user-explicit',
    source_refs: srcRef, actor: 'user', user_confirmed: true,
  });
  await linkEpisode('tuesdayrun', mergeA.memory.memory_id);
  const merged = await ledger.apply({
    idempotency_key: 'merge-ab', change_type: 'MERGE', owner_id: 'local-user',
    targets: [
      { memory_id: mergeA.memory.memory_id, expected_base_change_id: mergeA.change_id },
      { memory_id: mergeB.memory.memory_id, expected_base_change_id: mergeB.change_id },
    ],
    content: 'Runs every Tuesday and Thursday morning', type: 'fact', source_kind: 'user-explicit',
    source_refs: srcRef, actor: 'user', user_confirmed: true, reason: 'Consolidate schedule',
  });
  await linkEpisode('combinedrun', merged.memory.memory_id);
  const s4c = await syncL1ToCharacter({ characterCore: core, ledgerRoot });
  assert.equal(s4c.ok, true);
  assert.equal((await core.recall('tuesdayrun', viewAt(s4c.head))).length, 0);
  assert.equal((await core.recall('combinedrun', viewAt(s4c.head))).length, 1);

  // PRIVATIZE (sensitivity -> private) -> hidden even on local route!
  const added2 = await ledger.apply({
    idempotency_key: 'add-2', change_type: 'ADD', owner_id: 'local-user',
    content: 'Keeps a private reading list', type: 'fact', source_kind: 'user-explicit',
    source_refs: srcRef, actor: 'user', user_confirmed: true,
  });
  const mem2 = added2.memory.memory_id;
  await linkEpisode('readinglist', mem2);
  const s5 = await syncL1ToCharacter({ characterCore: core, ledgerRoot });
  assert.equal((await core.recall('readinglist', viewAt(s5.head))).length, 1);

  await ledger.apply({
    idempotency_key: 'priv-2', change_type: 'UPDATE', owner_id: 'local-user',
    target_memory_id: mem2, expected_base_change_id: added2.change_id,
    content: 'Keeps a private reading list', sensitivity: 'private',
    source_kind: 'user-explicit', source_refs: srcRef, actor: 'user', user_confirmed: true, reason: 'Make private',
  });
  const s6 = await syncL1ToCharacter({ characterCore: core, ledgerRoot });
  assert.equal(s6.ok, true);
  assert.equal((await core.recall('readinglist', viewAt(s6.head))).length, 0);

  // UNDO of ADD -> maps to RETRACT and hides!
  const added3 = await ledger.apply({
    idempotency_key: 'add-3', change_type: 'ADD', owner_id: 'local-user',
    content: 'Temporary alpine trip note', type: 'fact', source_kind: 'user-explicit',
    source_refs: srcRef, actor: 'user', user_confirmed: true,
  });
  const mem3 = added3.memory.memory_id;
  await linkEpisode('alpinetrip', mem3);
  const s7 = await syncL1ToCharacter({ characterCore: core, ledgerRoot });
  assert.equal((await core.recall('alpinetrip', viewAt(s7.head))).length, 1);

  await ledger.apply({
    idempotency_key: 'undo-add-3', change_type: 'UNDO', owner_id: 'local-user',
    target_change_id: added3.change_id,
    targets: [{ memory_id: mem3, expected_base_change_id: added3.change_id }],
    source_kind: 'user-explicit', source_refs: srcRef, actor: 'user', user_confirmed: true, reason: 'Undo add',
  });
  const s8 = await syncL1ToCharacter({ characterCore: core, ledgerRoot });
  assert.equal(s8.ok, true);
  assert.equal((await core.recall('alpinetrip', viewAt(s8.head))).length, 0);

  // Unverifiable failure (broken / missing repo): NEVER marked synced as empty!
  const added4 = await ledger.apply({
    idempotency_key: 'add-4', change_type: 'ADD', owner_id: 'local-user',
    content: 'Valid fact before repo failure', type: 'fact', source_kind: 'user-explicit',
    source_refs: srcRef, actor: 'user', user_confirmed: true,
  });
  const mem4 = added4.memory.memory_id;
  await linkEpisode('beforefail', mem4);
  const s9 = await syncL1ToCharacter({ characterCore: core, ledgerRoot });
  assert.equal((await core.recall('beforefail', viewAt(s9.head))).length, 1);

  const failedSync = await syncL1ToCharacter({ characterCore: core, ledgerRoot: join(dir, 'nonexistent-ledger') });
  assert.equal(failedSync.ok, false);
  assert.equal(failedSync.status, 'unverifiable');
  assert.equal((await core.l1SyncState()).sync_status, 'unverifiable');
  assert.equal((await core.recall('beforefail', viewAt(s9.head))).length, 0);
  assert.equal(updated1.memory.memory_id, mem1);
  } finally {
    await core.close();
  }
});

// ---------------------------------------------------------------------------
// 4. [Isolated test host] Cordis DI Boundary, Epistemic Labels, Budget, Diary Retraction
// ---------------------------------------------------------------------------
test('[Isolated test host] Cordis DI blocks uninjected/root/post-dispose access, enforces budget/epistemic labels, and propagates retraction to diary summaries', async t => {
  const dir = await tempDir(t, 'm2-1-cordis-');
  const charDir = join(dir, 'character-core');
  const sink = await startLoopbackHttpSink(t);
  const host = createIsolatedDshHost({ dataDir: dir, baseURL: sink.baseURL });
  await host.settingsPromise;

  const memCtx = host.makePluginCtx('dsh-memory', ['webServer', 'tools', 'systemPrompt', 'llm', 'sessionQuery']);
  applyMemory(memCtx, { dataDir: dir });

  // Undeclared sibling plugin and root-like context MUST get null!
  const undeclared = host.makePluginCtx('rogue-plugin', ['systemPrompt']);
  assert.equal(getHostSecurityContext(undeclared), null);
  assert.equal(applyCharacterHost(undeclared, { dataDir: dir, characterDir: charDir }), null);
  assert.equal(getHostSecurityContext({ get: () => host.services.get(HOST_SECURITY_SERVICE) }), null);

  // Declared sibling succeeds
  const declared = host.makePluginCtx('dsh-character-host', characterInject);
  assert.ok(getHostSecurityContext(declared));
  const adapter = applyCharacterHost(declared, {
    dataDir: dir,
    characterDir: charDir,
    characterOptions: { bornName: 'Lyra', bornAt: '2026-12-09T00:00:00.000Z', enableSandboxActivities: true },
  });
  assert.ok(adapter);

  const core = await adapter.open();
  const todayIso = new Date().toISOString();
  const todayUtc = todayIso.slice(0, 10);
  const t1 = {
    session_id: 'sess-diary', turn_seq: 3, reason: 'completed', scope: 'workspace', workspace_id: 'default',
    sensitivity: 'normal', domain: 'mixed', occurred_at: todayIso,
    messages: [{
      session_id: 'sess-diary', event_seq: 1, speaker: 'user', host_source: 'human_interactive',
      text: 'We explored deep-sky astronomy charts together',
      allowed_spans: [{ start_offset: 0, end_offset: 'We explored deep-sky astronomy charts together'.length }],
    }],
  };
  const epId = await core.appendOwnerEvent(t1, {
    type: 'episode',
    payload: {
      title: 'Astronomy charts',
      summary: 'Explored deep-sky astronomy charts together',
      significance_tier: 4,
      significance_basis: 'milestone',
      tags: ['astronomy'],
    },
    source_kind: 'user_stated',
    evidence: [makeEvidence(t1.messages[0])],
    depends_on: [], derived_from: [], resolves: [], facts: [],
  }, 'ep-astro');
  await core.appendOwnerEvent(t1, {
    type: 'appraisal',
    payload: {
      episode_id: epId,
      emotions: [{ label: '好奇', valence_tier: 0, arousal_tier: 1, cause_text: 'Explored star charts', cause_kind: 'shared_experience' }],
    },
    source_kind: 'subjective',
    evidence: [makeEvidence(t1.messages[0])],
    depends_on: [], derived_from: [epId], resolves: [], facts: [],
  }, 'app-astro');
  await core.sandboxActivities('default').writeDiary(todayUtc);

  const agent = { id: 'sess-diary', turn: 1 };
  const abort1 = new AbortController();
  const modelSelection = { provider: host.providerId, model: 'loopback-model' };
  await host.runAsyncWaterfall('agent/pre-step', {
    agent, turn: 1, step: 1, signal: abort1.signal, modelSelection,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Tell me about astronomy' }], source: { kind: 'user', rpcId: 'rpc-1' } }],
  });
  const charProvider = host.contexts.get(CHARACTER_CONTEXT_NAME);
  assert.ok(charProvider);
  const injectedText = charProvider.text({ agent, scope: agent, signal: abort1.signal, modelSelection });
  assert.match(injectedText, /<character_contract\b/);
  assert.match(injectedText, /<character_card\b/);
  assert.match(injectedText, /<character_state_note\b/);
  assert.match(injectedText, /<character_diary_summary\b/);
  assert.match(injectedText, /\[recorded\]/);
  assert.match(injectedText, /\[subjective\]/);
  assert.match(injectedText, /\[inferred\]/);
  assert.match(injectedText, /Astronomy charts/);

  // Retract episode -> diary summary AND card/note immediately drop it on next turn!
  const retractTurn = {
    ...t1, turn_seq: 4, occurred_at: new Date().toISOString(),
  };
  await core.appendOwnerEvent(retractTurn, {
    type: 'amendment',
    payload: { target_event_id: epId, op: 'retract', by: 'user', reason: 'Remove astronomy note', patch: null },
    source_kind: 'user_corrected',
    evidence: [makeEvidence(retractTurn.messages[0])],
    depends_on: [], derived_from: [], resolves: [], facts: [],
  }, 'retract-astro');

  const abort2 = new AbortController();
  await host.runAsyncWaterfall('agent/pre-step', {
    agent: { id: 'sess-diary', turn: 2 }, turn: 2, step: 1, signal: abort2.signal, modelSelection,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Tell me about astronomy' }], source: { kind: 'user', rpcId: 'rpc-2' } }],
  });
  const afterRetractText = charProvider.text({ agent: { id: 'sess-diary', turn: 2 }, scope: agent, signal: abort2.signal, modelSelection });
  assert.doesNotMatch(afterRetractText, /Astronomy charts/);
  assert.doesNotMatch(afterRetractText, /deep-sky/);

  // Disposing dsh-memory invalidates security context immediately
  await memCtx.disposeLocal();
  assert.equal(getHostSecurityContext(declared), null);
  await declared.disposeLocal();
});

// ---------------------------------------------------------------------------
// 5. [Isolated test host][Real HTTP receiver] Final Outbound Route Binding
// ---------------------------------------------------------------------------
test('[Isolated test host][Real HTTP receiver] final outbound guard enforces route binding across PiAiAdapter, DeepSeekAdapter, unknown adapters, bypasses, and mid-flight route switches', async t => {
  const sink = await startLoopbackHttpSink(t);

  // Part A: PiAiAdapter + Unknown Adapter + Direct Bypass + Route Drift
  {
    const dir = await tempDir(t, 'm2-1-outbound-piai-');
    const host = createIsolatedDshHost({ dataDir: dir, baseURL: sink.baseURL, policy: 'local-only', adapterKind: 'pi-ai' });
    await host.settingsPromise;
    const memCtx = host.makePluginCtx('dsh-memory', ['webServer', 'tools', 'systemPrompt', 'llm', 'sessionQuery']);
    applyMemory(memCtx, { dataDir: dir });

    const security = getHostSecurityContext(memCtx);
    security.inferenceGuard.markTainted('s-piai', 'character-context');

    // Legitimate local request reaches real 127.0.0.1 HTTP sink
    const preparedOk = await host.llm.prepareCall({ provider: host.providerId, model: 'loopback-model', sessionId: 's-piai' });
    const chunks = [];
    for await (const chunk of preparedOk.stream({
      provider: host.providerId, model: 'loopback-model', sessionId: 's-piai',
      messages: [{ role: 'user', content: 'Hello local' }],
    })) chunks.push(chunk);
    assert.equal(sink.received.length, 1);

    // Route switch AFTER prepareCall, BEFORE stream -> blocked with 0 extra HTTP requests!
    const preparedDrift = await host.llm.prepareCall({ provider: host.providerId, model: 'loopback-model', sessionId: 's-piai' });
    host.setBaseUrl('https://remote.example.test/v1');
    assert.throws(() => preparedDrift.stream({
      provider: host.providerId, model: 'loopback-model', sessionId: 's-piai',
      messages: [{ role: 'user', content: 'Must not leave' }],
    }), OutboundBoundaryError);
    host.setBaseUrl(sink.baseURL);
    assert.equal(sink.received.length, 1);

    // Direct PiAiAdapter bypass skipping LlmRuntime -> blocked with 0 extra HTTP requests!
    await assert.rejects(async () => {
      for await (const _ of host.piAiAdapter.streamWithSnapshot(
        { provider: host.providerId, model: 'loopback-model', sessionId: 's-piai', messages: [] },
        host.piAiAdapter.current(),
      )) {}
    }, OutboundBoundaryError);
    assert.equal(sink.received.length, 1);

    // Unknown adapter (cannot prove baseURL) -> fails closed even if caller supplies fake loopback baseURL!
    host.llm.registerAdapter(['mystery-provider'], {
      async prepareCall(provider, model) {
        return { model: { id: model, provider }, stream: async function* () { yield { type: 'done' }; } };
      },
    });
    await assert.rejects(async () => {
      for await (const _ of host.llm.stream({
        provider: 'mystery-provider', model: 'm1', baseURL: sink.baseURL, sessionId: 's-piai', messages: [],
      })) {}
    }, OutboundBoundaryError);
    assert.equal(sink.received.length, 1);

    await host.disposeAll();
  }

  // Part B: DeepSeekAdapter (connect() spoofing + direct request() bypass)
  {
    const dir = await tempDir(t, 'm2-1-outbound-ds-');
    const host = createIsolatedDshHost({ dataDir: dir, baseURL: sink.baseURL, policy: 'local-only', adapterKind: 'deepseek' });
    await host.settingsPromise;
    const memCtx = host.makePluginCtx('dsh-memory', ['webServer', 'tools', 'systemPrompt', 'llm', 'sessionQuery']);
    applyMemory(memCtx, { dataDir: dir });

    const security = getHostSecurityContext(memCtx);
    security.inferenceGuard.markTainted('s-ds', 'character-context');

    // Legitimate DeepSeekAdapter local call reaches 127.0.0.1 /messages
    const prepOk = await host.llm.prepareCall({ provider: host.providerId, model: 'deepseek-local-m', sessionId: 's-ds' });
    for await (const _ of prepOk.stream({
      provider: host.providerId, model: 'deepseek-local-m', sessionId: 's-ds', messages: [{ role: 'user', content: 'Hi' }],
    })) {}
    assert.equal(sink.received.length, 2);
    assert.equal(sink.received[1].url, '/v1/messages');

    // Spoofed DeepSeekAdapter.connect() returning remote baseURL while options() still claims 127.0.0.1 -> BLOCKED inside adapter.request BEFORE fetch!
    host.setDeepSeekConnectOverride('https://remote.example.test/v1');
    const prepSpoofed = await host.llm.prepareCall({ provider: host.providerId, model: 'deepseek-local-m', sessionId: 's-ds' });
    await assert.rejects(async () => {
      for await (const _ of prepSpoofed.stream({
        provider: host.providerId, model: 'deepseek-local-m', sessionId: 's-ds', messages: [{ role: 'user', content: 'Secret' }],
      })) {}
    }, OutboundBoundaryError);
    host.setDeepSeekConnectOverride(null);
    assert.equal(sink.received.length, 2);

    // Direct DeepSeekAdapter.request() bypass skipping LlmRuntime -> BLOCKED BEFORE fetch!
    await assert.rejects(async () => {
      for await (const _ of host.deepSeekAdapter.request(
        { provider: host.providerId, model: 'deepseek-local-m', sessionId: 's-ds', messages: [] },
        { baseURL: sink.baseURL },
      )) {}
    }, OutboundBoundaryError);
    assert.equal(sink.received.length, 2);

    await host.disposeAll();
  }
});

// ---------------------------------------------------------------------------
// 6. [Isolated test host][Real HTTP receiver] Use Case A & Use Case C (S3 + L1 Post-Compile, Pre-Send Retraction)
// ---------------------------------------------------------------------------
test('[Isolated test host][Real HTTP receiver] Use Cases A & C prove compile -> withdrawal -> final guard -> outbound:retracted-before-send -> 0 HTTP requests (S3 and L1)', async t => {
  const dir = await tempDir(t, 'm2-1-usecase-ac-');
  const charDir = join(dir, 'character-core');
  const sink = await startLoopbackHttpSink(t);
  const host = createIsolatedDshHost({ dataDir: dir, baseURL: sink.baseURL, policy: 'local-only', adapterKind: 'pi-ai' });
  t.after(() => host.disposeAll());
  await host.settingsPromise;

  const timeline = [];
  const memCtx = host.makePluginCtx('dsh-memory', ['webServer', 'tools', 'systemPrompt', 'llm', 'sessionQuery']);
  applyMemory(memCtx, { dataDir: dir });
  const charCtx = host.makePluginCtx('dsh-character-host', characterInject);
  const adapter = applyCharacterHost(charCtx, {
    dataDir: dir,
    characterDir: charDir,
    characterOptions: { bornName: 'Echo', bornAt: '2026-12-09T00:00:00.000Z' },
    onEvent(kind, fields) {
      if (kind === 'character:inject') timeline.push(`prompt-compilation-completed:${fields.turn}`);
      if (kind === 'outbound:retracted-before-send') timeline.push(`outbound:retracted-before-send:${fields.reason}`);
    },
  });

  // Seed one S3 episode and one L1-linked S3 episode
  const core = await adapter.open();
  const security = getHostSecurityContext(charCtx);
  const l1Source = security.getL1SyncSource();
  await l1Source.open();
  const ledger = new MemoryLedger({
    root: l1Source.ledgerRoot,
    ownerId: 'local-user',
    verifyEvidence: async () => ({ verified: true }),
  });
  await ledger.open();
  const l1Added = await ledger.apply({
    idempotency_key: 'c2-add', change_type: 'ADD', owner_id: 'local-user',
    content: 'L1 fact: prefers green oolong tea', type: 'preference', source_kind: 'user-explicit',
    source_refs: [{ session_id: 's-ac', event_seq: 1, event_type: 'user/message' }],
    actor: 'user', user_confirmed: true,
  });
  const l1MemId = l1Added.memory.memory_id;

  const mkTurn = (text, time) => ({
    session_id: 's-ac', turn_seq: 3, reason: 'completed', scope: 'workspace', workspace_id: 'default',
    sensitivity: 'normal', domain: 'mixed', occurred_at: time,
    messages: [{ session_id: 's-ac', event_seq: 1, speaker: 'user', host_source: 'human_interactive',
      text, allowed_spans: [{ start_offset: 0, end_offset: text.length }] }],
  });
  const s3Turn = mkTurn('We built a wooden kite on Sunday', '2026-12-09T01:00:00.000Z');
  const s3EpisodeId = await core.appendOwnerEvent(s3Turn, {
    type: 'episode',
    payload: { title: 'Wooden kite', summary: 'Built a wooden kite together on Sunday', significance_tier: 3, tags: ['kite'] },
    source_kind: 'user_stated', evidence: [makeEvidence(s3Turn.messages[0])],
    depends_on: [], derived_from: [], resolves: [], facts: [],
  }, 'ep-kite');

  const l1Turn = mkTurn('We drank green oolong tea together', '2026-12-09T01:01:00.000Z');
  await core.appendOwnerEvent(l1Turn, {
    type: 'episode',
    payload: { title: 'Oolong tea', summary: 'Shared green oolong tea together', significance_tier: 3, tags: ['tea'] },
    source_kind: 'user_stated', evidence: [makeEvidence(l1Turn.messages[0])],
    depends_on: [], derived_from: [], resolves: [], facts: [l1MemId],
  }, 'ep-oolong');

  const charProvider = host.contexts.get(CHARACTER_CONTEXT_NAME);
  const modelSelection = { provider: host.providerId, model: 'loopback-model' };

  // --- Use Case C1: S3 retraction AFTER prompt compilation, BEFORE HTTP send ---
  const abortC1 = new AbortController();
  const agent1 = { id: 's-ac', turn: 1 };
  await host.runAsyncWaterfall('agent/pre-step', {
    agent: agent1, turn: 1, step: 1, signal: abortC1.signal, modelSelection,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Remember the wooden kite?' }], source: { kind: 'user', rpcId: 'rpc-c1' } }],
  });
  const compiledC1 = charProvider.text({ agent: agent1, scope: agent1, signal: abortC1.signal, modelSelection });
  assert.match(compiledC1, /wooden kite/);

  // Commit S3 withdrawal AFTER compilation completed using real post-compile wall-clock time!
  await new Promise(done => setTimeout(done, 15));
  const retractTurn = mkTurn('Please retract the wooden kite memory', new Date().toISOString());
  await core.appendOwnerEvent(retractTurn, {
    type: 'amendment',
    payload: { target_event_id: s3EpisodeId, op: 'retract', by: 'user', reason: 'Withdrawn pre-send', patch: null },
    source_kind: 'user_corrected', evidence: [makeEvidence(retractTurn.messages[0])],
    depends_on: [], derived_from: [], resolves: [], facts: [],
  }, 'retract-kite');
  timeline.push('s3-withdrawal-committed');

  const prepC1 = await host.llm.prepareCall({ provider: host.providerId, model: 'loopback-model', sessionId: 's-ac' });
  timeline.push('final-outbound-guard:c1');
  await assert.rejects(async () => {
    for await (const _ of prepC1.stream({
      provider: host.providerId, model: 'loopback-model', sessionId: 's-ac', signal: abortC1.signal,
      messages: [{ role: 'user', content: compiledC1 }],
    })) {}
  }, err => err instanceof CharacterRetractedError && err.code === 'CHARACTER_RETRACTED_BEFORE_SEND' && err.retractedEventIds.includes(s3EpisodeId));

  // Real HTTP receiver MUST have received ZERO requests!
  assert.equal(sink.received.length, 0);
  assert.deepEqual(timeline.slice(0, 4), [
    'prompt-compilation-completed:1',
    's3-withdrawal-committed',
    'final-outbound-guard:c1',
    'outbound:retracted-before-send:event-retracted-or-hidden',
  ]);

  // --- Use Case A: Next turn excludes retracted kite memory and succeeds (1 HTTP request) ---
  host.emitSync('agent/turn-stopping', { agent: agent1, turn: 1 });
  const abortA = new AbortController();
  const agent2 = { id: 's-ac', turn: 2 };
  await host.runAsyncWaterfall('agent/pre-step', {
    agent: agent2, turn: 2, step: 1, signal: abortA.signal, modelSelection,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Remember the wooden kite?' }], source: { kind: 'user', rpcId: 'rpc-a' } }],
  });
  const compiledA = charProvider.text({ agent: agent2, scope: agent2, signal: abortA.signal, modelSelection });
  assert.doesNotMatch(compiledA, /wooden kite/);
  const prepA = await host.llm.prepareCall({ provider: host.providerId, model: 'loopback-model', sessionId: 's-ac' });
  for await (const _ of prepA.stream({
    provider: host.providerId, model: 'loopback-model', sessionId: 's-ac', signal: abortA.signal,
    messages: [{ role: 'user', content: compiledA }],
  })) {}
  assert.equal(sink.received.length, 1);
  assert.doesNotMatch(sink.received[0].body, /wooden kite/);

  // --- Use Case C2: L1 Git retraction AFTER compile, BEFORE send -> 0 new HTTP requests! ---
  host.emitSync('agent/turn-stopping', { agent: agent2, turn: 2 });
  const abortC2 = new AbortController();
  const agent3 = { id: 's-ac', turn: 3 };
  await host.runAsyncWaterfall('agent/pre-step', {
    agent: agent3, turn: 3, step: 1, signal: abortC2.signal, modelSelection,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Tell me about oolong tea' }], source: { kind: 'user', rpcId: 'rpc-c2' } }],
  });
  const compiledC2 = charProvider.text({ agent: agent3, scope: agent3, signal: abortC2.signal, modelSelection });
  assert.match(compiledC2, /oolong tea/);

  // Commit L1 retraction AFTER compile, BEFORE send!
  await ledger.apply({
    idempotency_key: 'c2-retract', change_type: 'RETRACT', owner_id: 'local-user',
    target_memory_id: l1MemId, expected_base_change_id: l1Added.change_id,
    source_kind: 'user-explicit', source_refs: [{ session_id: 's-ac', event_seq: 1, event_type: 'user/message' }],
    actor: 'user', user_confirmed: true, reason: 'Withdrawn pre-send in L1',
  });
  const prepC2 = await host.llm.prepareCall({ provider: host.providerId, model: 'loopback-model', sessionId: 's-ac' });
  await assert.rejects(async () => {
    for await (const _ of prepC2.stream({
      provider: host.providerId, model: 'loopback-model', sessionId: 's-ac', signal: abortC2.signal,
      messages: [{ role: 'user', content: compiledC2 }],
    })) {}
  }, err => err instanceof CharacterRetractedError && err.code === 'CHARACTER_RETRACTED_BEFORE_SEND');

  // Still only 1 HTTP request total (0 requests on the L1-retracted turn)!
  assert.equal(sink.received.length, 1);
  await host.disposeAll();
});

// ---------------------------------------------------------------------------
// 7. [Isolated test host][Real OS subprocess][Real HTTP receiver] Use Cases B & D
//    Cross-process retraction, concurrent writers, session dispose, abort, restart, races
// ---------------------------------------------------------------------------
test('[Isolated test host][Real OS subprocess][Real HTTP receiver] Use Cases B & D verify cross-process retraction, concurrent writers, session dispose, abort, cold restart, and races', async t => {
  const dir = await tempDir(t, 'm2-1-usecase-bd-');
  const charDir = join(dir, 'character-core');
  const sink = await startLoopbackHttpSink(t);
  const host = createIsolatedDshHost({ dataDir: dir, baseURL: sink.baseURL, policy: 'local-only', adapterKind: 'pi-ai' });
  t.after(() => host.disposeAll());
  await host.settingsPromise;

  const memCtx = host.makePluginCtx('dsh-memory', ['webServer', 'tools', 'systemPrompt', 'llm', 'sessionQuery']);
  applyMemory(memCtx, { dataDir: dir });
  const charCtx = host.makePluginCtx('dsh-character-host', characterInject);
  const adapter = applyCharacterHost(charCtx, {
    dataDir: dir,
    characterDir: charDir,
    characterOptions: { bornName: 'Continuity', bornAt: '2026-12-09T00:00:00.000Z' },
  });

  const core = await adapter.open();
  const initialIdentity = await core.identity();
  const seedTurn = {
    session_id: 's-bd', turn_seq: 3, reason: 'completed', scope: 'workspace', workspace_id: 'default',
    sensitivity: 'normal', domain: 'mixed', occurred_at: '2026-12-09T01:00:00.000Z',
    messages: [{ session_id: 's-bd', event_seq: 1, speaker: 'user', host_source: 'human_interactive',
      text: 'We solved the sapphire bridge puzzle together',
      allowed_spans: [{ start_offset: 0, end_offset: 'We solved the sapphire bridge puzzle together'.length }] }],
  };
  const epId = await core.appendOwnerEvent(seedTurn, {
    type: 'episode',
    payload: { title: 'Sapphire puzzle', summary: 'Solved the sapphire bridge puzzle together', significance_tier: 3, tags: ['sapphire'] },
    source_kind: 'user_stated', evidence: [makeEvidence(seedTurn.messages[0])],
    depends_on: [], derived_from: [], resolves: [], facts: [],
  }, 'ep-sapphire');

  const charProvider = host.contexts.get(CHARACTER_CONTEXT_NAME);
  const modelSelection = { provider: host.providerId, model: 'loopback-model' };

  // --- Use Case B: Process A (warm) compiles Turn 1; Real OS Process B commits retraction ---
  const abort1 = new AbortController();
  const agent1 = { id: 's-bd', turn: 1 };
  await host.runAsyncWaterfall('agent/pre-step', {
    agent: agent1, turn: 1, step: 1, signal: abort1.signal, modelSelection,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Recall the sapphire puzzle' }], source: { kind: 'user', rpcId: 'rpc-b1' } }],
  });
  const compiled1 = charProvider.text({ agent: agent1, scope: agent1, signal: abort1.signal, modelSelection });
  assert.match(compiled1, /sapphire bridge/);

  // Real OS Subprocess B retracts epId while Process A remains warm!
  await runNodeScript(`
    import { CharacterCore, makeEvidence } from ${JSON.stringify(CHARACTER_CORE_MODULE)};
    const core = await CharacterCore.open(${JSON.stringify(charDir)});
    const t = {
      session_id: 's-proc-b', turn_seq: 3, reason: 'completed', scope: 'workspace', workspace_id: 'default',
      sensitivity: 'normal', domain: 'mixed', occurred_at: '2026-12-09T01:05:00.000Z',
      messages: [{ session_id: 's-proc-b', event_seq: 1, speaker: 'user', host_source: 'human_interactive',
        text: 'Withdraw sapphire puzzle from process B',
        allowed_spans: [{ start_offset: 0, end_offset: 'Withdraw sapphire puzzle from process B'.length }] }],
    };
    await core.appendOwnerEvent(t, {
      type: 'amendment',
      payload: { target_event_id: ${JSON.stringify(epId)}, op: 'retract', by: 'user', reason: 'Process B withdrawal', patch: null },
      source_kind: 'user_corrected', evidence: [makeEvidence(t.messages[0])],
      depends_on: [], derived_from: [], resolves: [], facts: [],
    }, 'proc-b-retract');
    await core.close();
  `);

  // Process A trying to send Turn 1's already-compiled prompt is blocked with 0 HTTP requests!
  const prep1 = await host.llm.prepareCall({ provider: host.providerId, model: 'loopback-model', sessionId: 's-bd' });
  await assert.rejects(async () => {
    for await (const _ of prep1.stream({
      provider: host.providerId, model: 'loopback-model', sessionId: 's-bd', signal: abort1.signal,
      messages: [{ role: 'user', content: compiled1 }],
    })) {}
  }, err => err instanceof CharacterRetractedError && err.code === 'CHARACTER_RETRACTED_BEFORE_SEND');
  assert.equal(sink.received.length, 0);

  // Process A stays warm for Turn 2: MUST re-read fresh state and exclude retracted episode!
  host.emitSync('agent/turn-stopping', { agent: agent1, turn: 1 });
  const abort2 = new AbortController();
  const agent2 = { id: 's-bd', turn: 2 };
  await host.runAsyncWaterfall('agent/pre-step', {
    agent: agent2, turn: 2, step: 1, signal: abort2.signal, modelSelection,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Recall the sapphire puzzle' }], source: { kind: 'user', rpcId: 'rpc-b2' } }],
  });
  const compiled2 = charProvider.text({ agent: agent2, scope: agent2, signal: abort2.signal, modelSelection });
  assert.doesNotMatch(compiled2, /sapphire bridge/);

  // --- Use Case D1: AbortSignal cancellation before send -> blocked, 0 HTTP requests ---
  abort2.abort();
  const prepAborted = await host.llm.prepareCall({ provider: host.providerId, model: 'loopback-model', sessionId: 's-bd' });
  await assert.rejects(async () => {
    for await (const _ of prepAborted.stream({
      provider: host.providerId, model: 'loopback-model', sessionId: 's-bd', signal: abort2.signal,
      messages: [{ role: 'user', content: compiled2 }],
    })) {}
  }, OutboundBoundaryError);
  assert.equal(sink.received.length, 0);

  // --- Use Case D2: session/disposed before send -> blocked, 0 HTTP requests ---
  host.emitSync('agent/turn-stopping', { agent: agent2, turn: 2 });
  const abort3 = new AbortController();
  const agent3 = { id: 's-dispose', turn: 1 };
  await host.runAsyncWaterfall('agent/pre-step', {
    agent: agent3, turn: 1, step: 1, signal: abort3.signal, modelSelection,
    messages: [{ role: 'user', content: [{ type: 'text', text: 'Session about to dispose' }], source: { kind: 'user', rpcId: 'rpc-d2' } }],
  });
  const compiled3 = charProvider.text({ agent: agent3, scope: agent3, signal: abort3.signal, modelSelection });
  assert.ok(compiled3.includes('<character_card'));
  host.emitSync('session/disposed', { id: 's-dispose' });
  const prepDisposed = await host.llm.prepareCall({ provider: host.providerId, model: 'loopback-model', sessionId: 's-dispose' });
  await assert.rejects(async () => {
    for await (const _ of prepDisposed.stream({
      provider: host.providerId, model: 'loopback-model', sessionId: 's-dispose', signal: abort3.signal,
      messages: [{ role: 'user', content: compiled3 }],
    })) {}
  }, OutboundBoundaryError);
  assert.equal(sink.received.length, 0);

  // --- Use Case D3: Two real OS processes concurrently writing CharacterCore ---
  const writerCode = (label, idx) => `
    import { CharacterCore, makeEvidence } from ${JSON.stringify(CHARACTER_CORE_MODULE)};
    const core = await CharacterCore.open(${JSON.stringify(charDir)});
    for (let i = 0; i < 3; i += 1) {
      const text = 'Concurrent process ${label} experience number ' + i;
      const t = {
        session_id: 's-conc-${idx}', turn_seq: 3 + i, reason: 'completed', scope: 'workspace', workspace_id: 'default',
        sensitivity: 'normal', domain: 'mixed', occurred_at: new Date(Date.parse('2026-12-09T01:10:00.000Z') + (${idx} * 10 + i) * 1000).toISOString(),
        messages: [{ session_id: 's-conc-${idx}', event_seq: 1, speaker: 'user', host_source: 'human_interactive',
          text, allowed_spans: [{ start_offset: 0, end_offset: text.length }] }],
      };
      await core.appendOwnerEvent(t, {
        type: 'episode',
        payload: { title: '${label}-' + i, summary: text, significance_tier: 3, tags: ['concurrent'] },
        source_kind: 'user_stated', evidence: [makeEvidence(t.messages[0])],
        depends_on: [], derived_from: [], resolves: [], facts: [],
      }, 'conc-${label}-' + i);
    }
    await core.close();
  `;
  await Promise.all([runNodeScript(writerCode('alpha', 1)), runNodeScript(writerCode('beta', 2))]);

  // --- Use Case D4: Host exit + cold restart preserves exact character identity and prior experiences ---
  await host.disposeAll();
  const host2 = createIsolatedDshHost({ dataDir: dir, baseURL: sink.baseURL, policy: 'local-only', adapterKind: 'pi-ai' });
  const memCtx2 = host2.makePluginCtx('dsh-memory', ['webServer', 'tools', 'systemPrompt', 'llm', 'sessionQuery']);
  applyMemory(memCtx2, { dataDir: dir });
  const charCtx2 = host2.makePluginCtx('dsh-character-host', characterInject);
  const adapter2 = applyCharacterHost(charCtx2, {
    dataDir: dir,
    characterDir: charDir,
    characterOptions: { bornName: 'Continuity', bornAt: '2026-12-09T00:00:00.000Z' },
  });
  const reopenedCore = await adapter2.open();
  const reopenedIdentity = await reopenedCore.identity();
  assert.equal(reopenedIdentity.character_id, initialIdentity.character_id);
  assert.equal(reopenedIdentity.lineage_id, initialIdentity.lineage_id);
  const alphaRecall = await reopenedCore.recall('alpha', { workspaceId: 'default', routeView: 'local', now: '2026-12-09T02:00:00.000Z' });
  const betaRecall = await reopenedCore.recall('beta', { workspaceId: 'default', routeView: 'local', now: '2026-12-09T02:00:00.000Z' });
  assert.ok(alphaRecall.length >= 1);
  assert.ok(betaRecall.length >= 1);
  assert.equal((await reopenedCore.recall('sapphire', { workspaceId: 'default', routeView: 'local', now: '2026-12-09T02:00:00.000Z' })).length, 0);

  // --- Use Case D5: Retraction vs context refresh race ---
  const raceEpTurn = {
    session_id: 's-race', turn_seq: 3, reason: 'completed', scope: 'workspace', workspace_id: 'default',
    sensitivity: 'normal', domain: 'mixed', occurred_at: '2026-12-09T01:20:00.000Z',
    messages: [{ session_id: 's-race', event_seq: 1, speaker: 'user', host_source: 'human_interactive',
      text: 'We tested the quartz compass under race conditions',
      allowed_spans: [{ start_offset: 0, end_offset: 'We tested the quartz compass under race conditions'.length }] }],
  };
  const raceEpId = await reopenedCore.appendOwnerEvent(raceEpTurn, {
    type: 'episode',
    payload: { title: 'Quartz compass', summary: 'Tested the quartz compass under race conditions', significance_tier: 3, tags: ['quartz'] },
    source_kind: 'user_stated', evidence: [makeEvidence(raceEpTurn.messages[0])],
    depends_on: [], derived_from: [], resolves: [], facts: [],
  }, 'ep-quartz');

  const abortRace = new AbortController();
  const agentRace = { id: 's-race', turn: 1 };
  // Run pre-step refresh concurrently with retraction!
  await Promise.all([
    host2.runAsyncWaterfall('agent/pre-step', {
      agent: agentRace, turn: 1, step: 1, signal: abortRace.signal, modelSelection,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Tell me about quartz compass' }], source: { kind: 'user', rpcId: 'rpc-race' } }],
    }),
    reopenedCore.appendOwnerEvent(
      { ...raceEpTurn, turn_seq: 4, occurred_at: '2026-12-09T01:20:05.000Z' },
      {
        type: 'amendment',
        payload: { target_event_id: raceEpId, op: 'retract', by: 'user', reason: 'Concurrent retract', patch: null },
        source_kind: 'user_corrected', evidence: [makeEvidence(raceEpTurn.messages[0])],
        depends_on: [], derived_from: [], resolves: [], facts: [],
      },
      'retract-quartz',
    ),
  ]);
  const raceProvider = host2.contexts.get(CHARACTER_CONTEXT_NAME);
  const compiledRace = raceProvider.text({ agent: agentRace, scope: agentRace, signal: abortRace.signal, modelSelection });
  const prepRace = await host2.llm.prepareCall({ provider: host2.providerId, model: 'loopback-model', sessionId: 's-race' });
  const beforeCount = sink.received.length;
  let sentBody = null;
  try {
    for await (const _ of prepRace.stream({
      provider: host2.providerId, model: 'loopback-model', sessionId: 's-race', signal: abortRace.signal,
      messages: [{ role: 'user', content: compiledRace }],
    })) {}
    if (sink.received.length > beforeCount) sentBody = sink.received.at(-1).body;
  } catch (error) {
    assert.equal(error.code, 'CHARACTER_RETRACTED_BEFORE_SEND');
    assert.equal(sink.received.length, beforeCount);
  }
  // Regardless of thread scheduling, retracted 'quartz compass' MUST NEVER reach the HTTP sink!
  if (sentBody !== null) {
    assert.doesNotMatch(sentBody, /quartz compass/i);
  }

  await host2.disposeAll();
});

test('[Isolated test host][Fixture Provider] completed L0 turn queues anchored growth, survives retry and retracts dependencies', async t => {
  const dir = await tempDir(t, 'm2-2-r2-');
  const sink = await startLoopbackHttpSink(t);
  const host = createIsolatedDshHost({ dataDir: dir, baseURL: sink.baseURL });
  await host.settingsPromise;
  applyMemory(host.makePluginCtx('dsh-memory', ['webServer', 'tools', 'systemPrompt', 'llm', 'sessionQuery']), { dataDir: dir });
  let calls = 0;
  let fail = true;
  const provider = {
    kind: 'fixture',
    meta: { provider: 'synthetic', model: 'fixture', prompt_version: 'host-eval@1', calibration_version: null },
    async extract(batch) {
      calls += 1;
      if (fail) throw new Error('synthetic provider failure');
      return batch.map(({ key, turn, anchor_event_id }) => {
        assert.ok(anchor_event_id);
        const messages = turn.messages;
        assert.ok(messages.some(message => message.speaker === 'assistant'));
        const message = messages.find(item => item.speaker === 'user');
        const span = message.spans[0];
        const evidence = [makeEvidence({ ...message, text: span.text }, { start_offset: 0, end_offset: span.text.length })];
        return { key, candidates: [{
          type: 'appraisal', payload: { episode_id: anchor_event_id, emotions: [
            { label: '开心', valence_tier: 2, arousal_tier: 2, cause_text: 'Synthetic shared Orion appraisal', cause_kind: 'shared_experience' },
            { label: '担心', valence_tier: -2, arousal_tier: 2, cause_text: 'Synthetic observation uncertainty', cause_kind: 'task' },
          ] },
          source_kind: 'subjective', evidence, depends_on: [], derived_from: [], resolves: [], facts: [],
        }, {
          type: 'interest_event', payload: { topic: 'Orion', action: 'spark', intensity_tier: 2, origin: 'shared' },
          source_kind: 'subjective', evidence, depends_on: [], derived_from: [], resolves: [], facts: [],
        }, {
          type: 'relation_note', payload: { op: 'note_update', note_text: 'We observed Orion together.' },
          source_kind: 'subjective', evidence, depends_on: [], derived_from: [], resolves: [], facts: [],
        }] };
      });
    },
  };
  const adapter = applyCharacterHost(host.makePluginCtx('dsh-character-host', characterInject), {
    dataDir: dir, characterDir: join(dir, 'character-core'),
    characterOptions: { bornName: 'Synthetic', bornAt: '2026-12-09T00:00:00.000Z' }, evaluationProvider: provider,
  });
  try {
    const sessionId = 'sess-host-growth';
    const events = makeCompletedTurnEvents({ userText: 'We observed Orion together', assistantText: 'I enjoyed the synthetic observation.' });
    host.sessionStore.set(sessionId, { header: { id: sessionId, origin: 'web' }, inheritedEventCount: 0, events });
    host.emitSync('session/created', { id: sessionId, header: { id: sessionId, origin: 'web' } });
    host.emitSync('session/event', { id: sessionId }, events.at(-1));
    await adapter.drainPendingWrites();
    await adapter.drainEvaluation();
    const core = adapter.getCore();
    assert.ok(calls > 0);
    assert.equal((await core.extractionStatus())[0].status, 'pending');
    fail = false;
    await adapter.drainEvaluation();
    const tasks = await core.extractionStatus();
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].status, 'done');
    assert.equal(tasks[0].event_ids.length, 3);
    const view = { workspaceId: 'default', routeView: 'local', now: '2026-12-09T02:00:00.000Z' };
    const episodes = await core.recall('Orion', view);
    assert.equal(episodes.length, 1);
    const before = await core.exportDossier(view);
    assert.match(JSON.stringify(before.state), /Orion/);
    assert.ok(before.state.active_emotions.some(item => item.label === '开心'));
    assert.ok(before.state.active_emotions.some(item => item.label === '担心'));
    assert.equal(before.state.relationship.narrative.length, 1);
    assert.equal(before.state.interests.find(item => item.topic === 'Orion').count, 1);
    const later = await core.state({ ...view, now: '2026-12-19T02:00:00.000Z' });
    assert.ok(later.active_emotions.length < before.state.active_emotions.length);
    // Use the real receiver and the same adapter dispatch path, not a direct core chat.
    async function sendFromFreshSession(id) {
      const signal = new AbortController().signal;
      const agent = { id, turn: 1 };
      const modelSelection = { provider: host.providerId, model: 'loopback-model' };
      await host.runAsyncWaterfall('agent/pre-step', { agent, turn: 1, step: 1, signal, modelSelection,
        messages: [{ role: 'user', content: [{ type: 'text', text: 'What do you remember?' }], source: { kind: 'user', rpcId: 'rpc-next' } }] });
      const context = host.contexts.get(CHARACTER_CONTEXT_NAME).text({ agent, scope: agent, signal, modelSelection });
      assert.match(context, /<character_state_note/);
      const prep = await host.llm.prepareCall({ ...modelSelection, sessionId: id });
      for await (const _ of prep.stream({ ...modelSelection, sessionId: id, signal, messages: [{ role: 'user', content: context }] })) {}
      return JSON.parse(sink.received.at(-1).body);
    }
    const wireBefore = await sendFromFreshSession('sess-growth-next-before');
    assert.match(JSON.stringify(wireBefore.messages), /Synthetic shared Orion appraisal|Synthetic observation uncertainty/);
    const built = buildCharacterTurnFromL0({ session: { id: sessionId, origin: 'web' }, events, turnNumber: 1, workspaceId: 'default' });
    const change = structuredClone(built.turn);
    change.occurred_at = view.now;
    await core.appendOwnerEvent(change, {
      type: 'amendment', payload: { target_event_id: episodes[0].id, op: 'retract', by: 'user', reason: 'Synthetic withdrawal', patch: null },
      source_kind: 'user_stated', evidence: [makeEvidence(change.messages[0])], depends_on: [], derived_from: [], resolves: [], facts: [],
    }, 'synthetic-host-withdrawal');
    assert.equal((await core.recall('Orion', view)).length, 0);
    assert.doesNotMatch(JSON.stringify((await core.exportDossier(view)).state), /Orion/);
    assert.equal((await core.state(view)).active_emotions.length, 0);
    const wireAfter = await sendFromFreshSession('sess-growth-next-after');
    assert.doesNotMatch(JSON.stringify(wireAfter.messages), /Synthetic shared Orion appraisal|Synthetic observation uncertainty/);
    const previousCalls = calls;
    await adapter.drainEvaluation();
    assert.equal(calls, previousCalls);
    assert.deepEqual(await core.extractionStatus(), tasks);
  } finally {
    await host.disposeAll();
  }
});

test('[Isolated test host] the existing automatic memory setting pauses S3 capture without reading completed turns', { timeout: 10_000 }, async t => {
  const dir = await tempDir(t, 'm2-memory-off-');
  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const bornAt = day + 'T00:00:00.000Z';
  const fixtureOffset = Date.parse(bornAt) - Date.parse('2026-12-09T00:00:00.000Z');
  const charDir = join(dir, 'character-core');
  const host = createIsolatedDshHost({ dataDir: dir, baseURL: 'http://127.0.0.1:9/v1' });
  await host.settingsPromise;
  const applySettings = enabled => writeSettings(dir, { enabled, inferencePolicy: 'local-only', autoAccept: false });
  await applySettings(false);
  applyMemory(host.makePluginCtx('dsh-memory', ['webServer', 'tools', 'systemPrompt', 'llm', 'sessionQuery']), { dataDir: dir });
  const adapter = applyCharacterHost(host.makePluginCtx('dsh-character-host', characterInject), {
    dataDir: dir, characterDir: charDir,
    characterOptions: { bornName: 'Synthetic', bornAt },
  });
  let resume = () => {};
  try {
    const query = host.services.get('sessionQuery');
    const realRead = query.readSession;
    let reads = 0, pauseRead = null;
    query.readSession = async id => {
      reads++;
      if (pauseRead) await pauseRead;
      return realRead(id);
    };
    const complete = (sessionId, userText) => {
      const events = makeCompletedTurnEvents({ userText }).map(event => ({ ...event, time: event.time + fixtureOffset }));
      host.sessionStore.set(sessionId, { header: { id: sessionId, origin: 'web' }, inheritedEventCount: 0, events });
      host.emitSync('session/created', { id: sessionId, header: { id: sessionId, origin: 'web' } });
      host.emitSync('session/event', { id: sessionId }, events.at(-1));
    };

    complete('sess-paused', 'Synthetic claim about a paper lighthouse');
    await adapter.drainPendingWrites();
    assert.equal(reads, 0);
    assert.equal(adapter.getCore(), null);
    assert.deepEqual(await adapter.recordCompletedTurn('sess-paused', 1),
      { recorded: false, reason: 'memory-disabled' });
    assert.equal(reads, 0);

    // A positive branch proves the setting is a pause, not a disabled adapter.
    await applySettings(true);
    complete('sess-enabled', 'Synthetic claim about a paper sailboat');
    await adapter.drainPendingWrites();
    const core = adapter.getCore();
    const view = { workspaceId: 'default', routeView: 'local', now: new Date().toISOString() };
    assert.equal((await core.recall('sailboat', view)).length, 1);

    // If the user changes the setting during an ordinary L0 read, the
    // completed read itself is not admission to capture a new S3 record.
    await applySettings(true);
    pauseRead = new Promise(resolve => { resume = resolve; });
    let readStarted;
    const started = new Promise(resolve => { readStarted = resolve; });
    const instrumentedRead = query.readSession;
    query.readSession = id => {
      readStarted();
      return instrumentedRead(id);
    };
    complete('sess-paused-during-read', 'Synthetic claim about a paper sundial');
    await started;
    await applySettings(false);
    resume();
    await adapter.drainPendingWrites();
    assert.equal((await core.recall('sundial', view)).length, 0);
    assert.equal((await core.recall('lighthouse', view)).length, 0);
    assert.equal((await core.readVisibleDiaries(view)).flatMap(item => item.recorded_experiences).length, 1);
  } finally {
    resume();
    await host.disposeAll();
  }
});

test('[Isolated host + HTTP] one named role records a chat in today’s diary and carries it to a fresh session', { timeout: 15_000 }, async t => {
  const dir = await tempDir(t, 'm24-named-continuity-');
  const sink = await startLoopbackHttpSink(t);
  const host = createIsolatedDshHost({ dataDir: dir, baseURL: sink.baseURL });
  await host.settingsPromise;
  const mem = host.makePluginCtx('dsh-memory', ['webServer', 'tools', 'systemPrompt', 'llm', 'sessionQuery']);
  applyMemory(mem, { dataDir: dir });
  const ctx = host.makePluginCtx('dsh-character-host', characterInject);
  const day = '2026-12-09';
  const adapter = applyCharacterHost(ctx, {
    dataDir: dir, characterDir: join(dir, 'character-core'), workspaceEnabled: true,
    characterOptions: { bornName: '小满', bornAt: day + 'T00:00:00.000Z' },
    now: () => new Date(day + 'T02:00:00.000Z'),
  });
  try {
    const sessionId = 'sess-wind-chime-first';
    const header = { id: sessionId, origin: 'web' };
    const topic = '窗边的蓝色风铃';
    const events = makeCompletedTurnEvents({ userText: '今天我们一起修好了' + topic + '，给它换了一根蓝绳。' });
    host.sessionStore.set(sessionId, { header, inheritedEventCount: 0, events });
    host.emitSync('session/created', { id: sessionId, header });
    host.emitSync('session/event', { id: sessionId }, events.at(-1));
    await adapter.drainPendingWrites();

    const page = await adapter.readWorkbench({ day });
    assert.equal(page.character.name, '小满');
    assert.match(page.diary.paragraphs.join(' '), /窗边的蓝色风铃/u);
    const [linked] = page.diary.linkedExperiences;
    assert.match(linked.title, /窗边的蓝色风铃/u);
    assert.equal(linked.kind, 'user_stated');
    assert.ok(page.diary.sources.some(row => row.id === linked.id));
    assert.ok(!page.experiences.some(row => row.id === linked.id));

    const id = 'sess-wind-chime-fresh';
    const nextHeader = { id, origin: 'web' };
    const agent = { id, turn: 1 };
    const signal = new AbortController().signal;
    const modelSelection = { provider: host.providerId, model: 'loopback-model' };
    const question = '还记得上次吗？你叫什么名字？';
    host.sessionStore.set(id, { header: nextHeader, inheritedEventCount: 0, events: [] });
    host.emitSync('session/created', { id, header: nextHeader });
    const userMessage = { role: 'user', content: [{ type: 'text', text: question }],
      source: { kind: 'user', rpcId: 'rpc-fresh' } };
    await host.runAsyncWaterfall('agent/pre-step', {
      agent, turn: 1, step: 1, signal, modelSelection, messages: [userMessage],
    });
    const compiled = host.contexts.get(CHARACTER_CONTEXT_NAME).text({ agent, scope: agent, signal, modelSelection });
    const prep = await host.llm.prepareCall({ ...modelSelection, sessionId: id }, signal);
    for await (const _ of prep.stream({ ...modelSelection, sessionId: id, signal, messages: [
      { role: 'system', content: compiled }, { role: 'user', content: question },
    ] })) { /* The receiver is synthetic; no generated answer is asserted. */ }
    assert.equal(sink.received.length, 1);
    const sent = JSON.parse(sink.received[0].body);
    assert.equal(sent.sessionId, id);
    const context = sent.messages[0].content;
    assert.match(context, /Character: 小满/u);
    assert.match(context, /<character_diary_summary\b[\s\S]*窗边的蓝色风铃/u);
    assert.match(context, /Introduce yourself by the Character name when asked/u);
  } finally {
    await ctx.disposeLocal();
    await mem.disposeLocal();
  }
});

test('[Isolated host] a fresh session waits for an already completed same-workspace turn without manual handoff', {timeout:15000},async t=>{
  const dir=await tempDir(t,'character-immediate-switch-');
  const sink=await startLoopbackHttpSink(t);
  const host=createIsolatedDshHost({dataDir:dir,baseURL:sink.baseURL});
  await host.settingsPromise;
  const mem=host.makePluginCtx('dsh-memory',['webServer','tools','systemPrompt','llm','sessionQuery']);
  applyMemory(mem,{dataDir:dir});
  const ctx=host.makePluginCtx('dsh-character-host',characterInject);
  const adapter=applyCharacterHost(ctx,{dataDir:dir,characterDir:join(dir,'character-core'),
    characterOptions:{bornName:'小满',bornAt:'2026-12-09T00:00:00.000Z'},now:()=>new Date('2026-12-09T02:00:00.000Z')});
  let release;const pause=new Promise(resolve=>{release=resolve;});
  const query=host.services.get('sessionQuery'),original=query.readSession.bind(query);
  query.readSession=async id=>{if(id==='sess-before')await pause;return original(id);};
  try{
    const id='sess-before',header={id,origin:'web'};
    const events=makeCompletedTurnEvents({userText:'今天我们一起修复了蓝色风铃。'});
    host.sessionStore.set(id,{header,inheritedEventCount:0,events});
    host.emitSync('session/created',{id,header});
    host.emitSync('session/event',{id},events.at(-1));
    const fresh='sess-after',nextHeader={id:fresh,origin:'web'};
    host.sessionStore.set(fresh,{header:nextHeader,inheritedEventCount:0,events:[]});
    host.emitSync('session/created',{id:fresh,header:nextHeader});
    const agent={id:fresh,turn:1},signal=new AbortController().signal;
    const modelSelection={provider:host.providerId,model:'loopback-model'};
    let finished=false;
    const next=host.runAsyncWaterfall('agent/pre-step',{agent,turn:1,step:1,signal,modelSelection,messages:[
      {role:'user',content:[{type:'text',text:'刚才那个方案我觉得不行。'}],source:{kind:'user',rpcId:'rpc-next'}}]}).then(()=>{finished=true;});
    await new Promise(resolve=>setTimeout(resolve,30));assert.equal(finished,false);
    release();await next;
    const compiled=host.contexts.get(CHARACTER_CONTEXT_NAME).text({agent,scope:agent,signal,modelSelection});
    assert.match(compiled,/Character: 小满/u);assert.match(compiled,/蓝色风铃/u);
  }finally{release();await ctx.disposeLocal();await mem.disposeLocal();}
});

// These fixtures launch real Git subprocesses. This is a lifecycle assertion,
// not a Windows runner performance gate. Keep one workbench read per state.
test('[Isolated host] role sessions require a durable project binding and an explicit owner-issued session grant', {timeout:45000},async t=>{
  const dir=await tempDir(t,'character-owner-activation-');
  const sink=await startLoopbackHttpSink(t);
  const host=createIsolatedDshHost({dataDir:dir,baseURL:sink.baseURL});
  await host.settingsPromise;
  const mem=host.makePluginCtx('dsh-memory',['webServer','tools','systemPrompt','llm','sessionQuery']);
  applyMemory(mem,{dataDir:dir});
  const ctx=host.makePluginCtx('dsh-character-host',characterInject);
  const projectId='10000000-0000-4000-8000-000000000001';
  const workspace={id:projectId,path:dir,title:'Owner project',updatedAt:'2026-12-09T00:00:00.000Z',
    sessionIds:[],status:async()=>'ok'};
  const registry={list:()=>[workspace],get:id=>id===projectId?workspace:null,
    resolveByPath:async path=>path===dir?workspace:null,archivedSessionIds:[]};
  const liveSessions=new Map();
  let openedSessionId=null,createdSessionCount=0;
  const sessionController={create:async({workspaceId})=>{
    const id='role-session-'+(++createdSessionCount);
    const header={id,workspaceId,cwd:dir,isSeeded:false};
    const live={header,snapshotEvents:()=>[]};
    liveSessions.set(id,live);workspace.sessionIds.push(id);
    host.sessionStore.set(id,{header,inheritedEventCount:0,events:[]});
    host.emitSync('session/created',{id,header,session:live});
    return {sessionId:id};
  }};
  const uiWorkspace={openSession:async id=>{openedSessionId=id;}};
  const adapter=applyCharacterHost(ctx,{dataDir:dir,characterDir:join(dir,'character-core'),
    workspaceEnabled:true,requireExplicitBirth:true,activationRequired:true,
    getWorkspaceRegistry:()=>registry,getLiveSession:id=>liveSessions.get(id)??null,
    getSessionController:()=>sessionController,getUiWorkspace:()=>uiWorkspace,
    now:()=>new Date('2026-12-09T02:00:00.000Z')});
  try{
    assert.equal((await adapter.readWorkbench()).setup.required,true);
    await adapter.createRole({name:'小满',preset:'warm'});
    const unbound=await adapter.readWorkbench();
    assert.equal(unbound.activationAvailable,false);
    assert.equal(unbound.conversationState,'needs-workspace-binding');
    await adapter.createRole({mode:'bind-workspace',nativeWorkspaceId:projectId,expectedRevision:0});
    const beforeActivation=await adapter.readWorkbench();
    assert.equal(beforeActivation.activationAvailable,true);
    assert.equal(beforeActivation.conversationState,'needs-activation');
    async function next(id,create=true,details=false){
      if(create){
        const header={id,workspaceId:projectId,cwd:dir,isSeeded:false};
        const live={header,snapshotEvents:()=>[]};
        liveSessions.set(id,live);workspace.sessionIds.push(id);
        host.sessionStore.set(id,{header,inheritedEventCount:0,events:[]});
        host.emitSync('session/created',{id,header,session:live});
      }
      const agent={id,turn:1},signal=new AbortController().signal;
      const modelSelection={provider:host.providerId,model:'loopback-model'};
      await host.runAsyncWaterfall('agent/pre-step',{agent,turn:1,step:1,signal,modelSelection,messages:[
        {role:'user',content:[{type:'text',text:'你叫什么名字？'}],source:{kind:'user',rpcId:'rpc-'+id}}]});
      const text=host.contexts.get(CHARACTER_CONTEXT_NAME).text({agent,scope:agent,signal,modelSelection});
      return details?{text,signal,agent,modelSelection}:text;
    }
    assert.equal(await next('before-activation'),'');
    assert.equal((await adapter.recordCompletedTurn('before-activation',1)).reason,'role-not-activated');
    await adapter.createRole({mode:'activate'});
    const afterActivation=await adapter.readWorkbench();
    assert.equal(afterActivation.activationAvailable,false);
    assert.equal(afterActivation.conversationState,'active');
    assert.equal(await next('ungranted-after-activation'),'','native project membership alone must not authorize role context');
    await adapter.createRole({mode:'open-role-session'});
    assert.ok(openedSessionId);
    assert.match(await next(openedSessionId,false),/Character: 小满/u);
    await writeSettings(dir,{enabled:false,inferencePolicy:'local-only'});
    const paused=await adapter.readWorkbench();
    assert.equal(paused.character.name,'小满');assert.equal(paused.conversationState,'paused');
    assert.equal(await next(openedSessionId,false),'');

    await writeSettings(dir,{enabled:true,inferencePolicy:'local-only'});
    const secondOpen=await adapter.createRole({mode:'open-role-session'});
    assert.equal(secondOpen.opened,true);
    const revokedSessionId=openedSessionId;
    const dispatchContext=await next(revokedSessionId,false,true);
    assert.match(dispatchContext.text,/Character: 小满/u);
    const prepared=await host.llm.prepareCall({...dispatchContext.modelSelection,sessionId:revokedSessionId},dispatchContext.signal);
    const core=await adapter.open();
    const currentBinding=await core.readWorkspaceBinding();
    await core.revokeWorkspaceSession({sessionId:revokedSessionId,expectedRevision:currentBinding.revision});
    await assert.rejects(async()=>{
      for await(const _ of prepared.stream({...dispatchContext.modelSelection,sessionId:revokedSessionId,
        signal:dispatchContext.signal,messages:[{role:'user',content:dispatchContext.text}]})){}
    },error=>error instanceof OutboundBoundaryError);
    assert.equal(sink.received.length,0,'revoking a role session before send blocks the model request');

    const disposeOpen=await adapter.createRole({mode:'open-role-session'});
    assert.equal(disposeOpen.opened,true);
    const disposedSessionId=openedSessionId;
    const beforeDispose=await core.readWorkspaceBinding();
    assert.ok(beforeDispose.session_grants.some(item=>item.session_id===disposedSessionId));
    host.emitSync('session/disposed',{id:disposedSessionId});
    await adapter.drainPendingWrites();
    const afterDispose=await core.readWorkspaceBinding();
    assert.ok(!afterDispose.session_grants.some(item=>item.session_id===disposedSessionId),
      'closing a native role session revokes its persisted grant');
  }finally{await ctx.disposeLocal();await mem.disposeLocal();}
});

test('[Isolated host] live model tool proposals commit only after a completed turn and reach next-session context', {timeout:15000},async t=>{
  const dir=await tempDir(t,'role-reflection-live-');
  const sink=await startLoopbackHttpSink(t);
  const host=createIsolatedDshHost({dataDir:dir,baseURL:sink.baseURL});
  await host.settingsPromise;
  await writeSettings(dir,{enabled:true,inferencePolicy:'local-only',roleReflection:true});
  const mem=host.makePluginCtx('dsh-memory',['webServer','tools','systemPrompt','llm','sessionQuery']);
  applyMemory(mem,{dataDir:dir});
  const ctx=host.makePluginCtx('dsh-character-host',characterInject);
  const adapter=applyCharacterHost(ctx,{dataDir:dir,characterDir:join(dir,'character-core'),
    characterOptions:{bornName:'Echo',bornAt:'2026-12-09T00:00:00.000Z'},now:()=>new Date('2026-12-09T02:00:00.000Z')});
  try {
    const id='reflection-session',header={id,origin:'web'};
    const userText='We selected a cedar lantern for the prototype.';
    const events=makeCompletedTurnEvents({userText});
    for(const event of events.filter(row=>row.type==='assistant/message'))event.data.message.source.provider=host.providerId;
    host.sessionStore.set(id,{header,inheritedEventCount:0,events});
    host.emitSync('session/created',{id,header});
    const agent={id,turn:1},signal=new AbortController().signal,modelSelection={provider:host.providerId,model:'loopback-model'};
    await host.runAsyncWaterfall('agent/pre-step',{agent,turn:1,step:1,signal,modelSelection,messages:[
      {role:'user',content:[{type:'text',text:userText}],source:{kind:'user',rpcId:'rpc-reflect'}}]});
    const prompt=host.contexts.get(CHARACTER_CONTEXT_NAME).text({agent,scope:agent,signal,modelSelection});
    const tool=host.tools.get('role_reflect');assert.ok(tool);
    const args={notes:[{kind:'decision',topic:'Prototype',summary:'Cedar lantern selected',user_quote:userText}],
      feeling:{label:'开心',valence_tier:1,arousal_tier:1,cause_text:'A joint choice',user_quote:userText}};
    assert.equal((await tool.execute(args,{agent,turn:1,signal,callId:'reflection-early'})).ok,false);
    const prep=await host.llm.prepareCall({...modelSelection,sessionId:id});
    for await(const _ of prep.stream({...modelSelection,sessionId:id,signal,messages:[{role:'user',content:prompt}]})){}
    assert.equal((await tool.execute(args,{agent,turn:1,signal,callId:'reflection-call'})).ok,true);
    assert.equal((await tool.execute(args,{agent,turn:1,signal,callId:'reflection-duplicate'})).ok,false);
    const core=await adapter.open();
    assert.doesNotMatch((await core.compile('',{workspaceId:'default',routeView:'local',now:'2026-12-09T02:00:00.000Z'})).xml,/Cedar lantern selected/u);
    host.emitSync('session/event',{id},events.at(-1));
    await adapter.drainPendingWrites();
    const next=await core.compile('',{workspaceId:'default',routeView:'local',now:'2026-12-09T02:00:00.000Z'});
    assert.match(next.xml,/Cedar lantern selected/u);
    assert.match(next.xml,/开心/u);
    assert.doesNotMatch((await core.compile('',{workspaceId:'default',routeView:'remote',roleReflection:true,now:'2026-12-09T02:00:00.000Z'})).xml,/Cedar lantern selected/u);
  } finally {await ctx.disposeLocal();await mem.disposeLocal();}
});

test('[Isolated test host] a late turn uses the existing workspace diary timezone after host restart', async t => {
  const dir = await tempDir(t, 'm23-diary-travel-');
  const characterDir = join(dir,'character-core'), zone = 'America/Los_Angeles';
  const old = await CharacterCore.open(characterDir,{bornName:'Atlas',bornAt:'2026-12-01T00:00:00.000Z'});
  await old.reconcileDailyDiary('default',{now:'2026-12-02T14:00:00.000Z',timeZone:zone});
  await old.close();
  const host=createIsolatedDshHost({dataDir:dir,baseURL:'http://127.0.0.1:9/v1'});
  await host.settingsPromise;
  applyMemory(host.makePluginCtx('dsh-memory',['webServer','tools','systemPrompt','llm','sessionQuery']), {dataDir:dir});
  const trace=[];
  const now='2026-12-10T03:00:00.000Z';
  const adapter=applyCharacterHost(host.makePluginCtx('dsh-character-host',characterInject),{
    dataDir:dir,characterDir,workspaceEnabled:true,requireExplicitBirth:false,now:()=>new Date(now),
    onEvent:(kind,fields)=>trace.push({kind,...fields}),
  });
  try {
    const id='sess-travelling-calendar', events=makeCompletedTurnEvents({userText:'Today we picked the coastal route together.'});
    host.sessionStore.set(id,{header:{id,origin:'web'},inheritedEventCount:0,events});
    host.emitSync('session/created',{id,header:{id,origin:'web'}});
    const result=await adapter.recordCompletedTurn(id,1);
    assert.equal(result.recorded,true);
    const page=await adapter.getCore().readDiaryWorkbench({workspaceId:'default',routeView:'local',now});
    // The event finished 01:01 UTC on the 9th: it was still the 8th in California.
    assert.deepEqual(page.archive.days.map(row=>[row.day,row.zone]),[['2026-12-08',zone]]);
    assert.ok(page.diary.paragraphs.some(part=>part.includes('coastal route')));
    assert.ok(trace.some(event=>event.kind==='character:diary-sealed'&&event.day==='2026-12-08'));
    assert.ok(!trace.some(event=>event.kind==='character:diary-seal-error'));
  } finally {
    await host.disposeAll();
  }
});

test('[Isolated host] native workspace binding is explicit, persistent and keeps the partition separate from the project UUID', {timeout:45000}, async t => {
  const dir=await tempDir(t,'character-native-binding-');
  const sink=await startLoopbackHttpSink(t);
  const host=createIsolatedDshHost({dataDir:dir,baseURL:sink.baseURL});
  await host.settingsPromise;
  const mem=host.makePluginCtx('dsh-memory',['webServer','tools','systemPrompt','llm','sessionQuery']);
  applyMemory(mem,{dataDir:dir});
  const ctx=host.makePluginCtx('dsh-character-host',characterInject);
  const projectId='10000000-0000-4000-8000-000000000001';
  const workspace={id:projectId,path:dir,title:'Owner project',updatedAt:'2026-12-11T00:00:00.000Z',
    sessionIds:[],status:async()=>'ok'};
  const registry={
    list:()=>[workspace],get:id=>id===projectId?workspace:null,
    resolveByPath:async path=>path===dir?workspace:null,archivedSessionIds:[],
  };
  const adapter=applyCharacterHost(ctx,{dataDir:dir,characterDir:join(dir,'character-core'),
    workspaceEnabled:true,requireExplicitBirth:true,activationRequired:true,
    getWorkspaceRegistry:()=>registry,now:()=>new Date('2026-12-11T02:00:00.000Z')});
  try {
    await adapter.createRole({name:'小满',preset:'warm'});
    const unbound=await adapter.readWorkbench({includeWorkspaces:true});
    assert.deepEqual(unbound.workspaceBinding,{state:'unbound',revision:0,available:false,label:null});
    assert.deepEqual(unbound.availableWorkspaces,{available:true,items:[{id:projectId,label:'Owner project'}]});
    const bound=await adapter.createRole({mode:'bind-workspace',nativeWorkspaceId:projectId,expectedRevision:0});
    assert.deepEqual(bound,{state:'bound',revision:1,label:'Owner project'});
    const visible=await adapter.readWorkbench({includeWorkspaces:true});
    assert.deepEqual(visible.workspaceBinding,{state:'bound',revision:1,available:true,label:'Owner project'});
    const core=await adapter.open();
    const stored=await core.readWorkspaceBinding();
    assert.equal(stored.native_workspace_id,projectId);
    assert.equal(stored.workspace_id,projectId);
    assert.deepEqual(stored.session_grants,[]);
    await assert.rejects(adapter.createRole({mode:'bind-workspace',nativeWorkspaceId:projectId,expectedRevision:0}),/revision conflict/);
    const unboundAgain=await adapter.createRole({mode:'unbind-workspace',expectedRevision:1});
    assert.deepEqual(unboundAgain,{state:'unbound',revision:2});
    assert.equal((await adapter.readWorkbench()).workspaceBinding.state,'unbound');
  } finally {await ctx.disposeLocal();await mem.disposeLocal();}
});

test('[Isolated host] native Workspace DI outlives adapter shutdown and the bound partition is checkpointed', {timeout:45000}, async t => {
  const dir=await tempDir(t,'character-workspace-shutdown-');
  const host=createIsolatedDshHost({dataDir:dir,baseURL:'http://127.0.0.1:9/v1'});
  await host.settingsPromise;
  const mem=host.makePluginCtx('dsh-memory',['webServer','tools','systemPrompt','llm','sessionQuery']);
  applyMemory(mem,{dataDir:dir});
  const ctx=host.makePluginCtx('dsh-character-host',characterInject);
  const projectId='10000000-0000-4000-8000-000000000099';
  const workspace={id:projectId,path:dir,title:'Shutdown project',sessionIds:[],status:async()=>'ok'};
  const registry={list:()=>[workspace],get:id=>id===projectId?workspace:null,
    resolveByPath:async path=>path===dir?workspace:null,archivedSessionIds:[]};
  let adapterClosed=false,workspaceFiberDisposed=false,checkpointWorkspaceId=null;
  const originalInject=ctx.inject.bind(ctx);
  ctx.inject=(names,callback)=>{
    const inner=originalInject(names,callback);
    return {dispose(){
      assert.equal(adapterClosed,true,'adapter must finish before native Workspace DI is disposed');
      workspaceFiberDisposed=true;
      if(typeof inner==='function')inner();
    }};
  };
  const adapter=applyCharacterHost(ctx,{
    dataDir:dir,characterDir:join(dir,'character-core'),workspaceEnabled:true,
    requireExplicitBirth:true,activationRequired:true,getWorkspaceRegistry:()=>registry,
    now:()=>new Date('2026-12-11T22:00:00.000Z'),
    onEvent:kind=>{if(kind==='character:closed')adapterClosed=true;},
  });
  try {
    await adapter.createRole({name:'小满',preset:'warm'});
    await adapter.createRole({mode:'bind-workspace',nativeWorkspaceId:projectId,expectedRevision:0});
    const core=await adapter.open();
    const checkpoint=core.checkpoint.bind(core);
    core.checkpoint=async options=>{
      checkpointWorkspaceId=options.workspaceId;
      return checkpoint(options);
    };
    await ctx.disposeLocal();
    assert.equal(adapterClosed,true);
    assert.equal(workspaceFiberDisposed,true);
    assert.equal(checkpointWorkspaceId,projectId,
      'shutdown must checkpoint the persisted role partition rather than the default workspace');
  } finally {
    await mem.disposeLocal();
  }
});

test('production CharacterHost declares native DSH Workspace and session dependencies',()=>{
  assert.ok(characterInject.includes('workspaceRegistry'));
  assert.ok(characterInject.includes('sessions'));
  assert.ok(characterInject.includes('sessionController'));
  assert.ok(characterInject.includes(HOST_SECURITY_SERVICE));
  assert.ok(characterInject.includes('systemPrompt'));
});
