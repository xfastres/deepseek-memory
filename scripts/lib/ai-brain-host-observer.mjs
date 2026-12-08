// Loaded only by the isolated M2-Pre harness. Uses the actual DSH services.
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const inject = ['llm', 'sessions', 'sessionController', 'systemPrompt'];
const evidence = (kind, fields = {}) => appendFileSync(join(process.env.DSH_HOME, 'probe.jsonl'),
  JSON.stringify({ kind, ...fields }) + '\n');
const route = options => ({
  provider: typeof options?.provider === 'string' ? options.provider : null,
  model: typeof options?.model === 'string' ? options.model : null,
  baseURL: typeof options?.baseURL === 'string' ? options.baseURL : null,
  sessionIdPresent: typeof options?.sessionId === 'string',
});

export function apply(ctx) {
  let marker = 0;
  ctx.systemPrompt.context({ name: 'm2-pre-first', order: 89, interpolate: false, text: () => 'probe fixed section' });
  ctx.systemPrompt.context({ name: 'm2-pre-second', order: 90, interpolate: false, text: () => 'probe revision ' + marker });
  ctx.on('llm/stream', (options, next) => {
    if (options?.provider === 'probe-loopback') evidence('llm/stream', route(options));
    return next();
  });
  // The pinned pi-ai adapter passes resolved per-call routing metadata here.
  // Diagnostic only: never read/record headers, arbitrary URLs or message bodies.
  ctx.on('llm-pi-ai/request-headers', (request, _headers, next) => {
    if (request?.provider === 'probe-loopback' && request?.model === 'probe-model') {
      evidence('adapter-route', {
        provider: 'probe-loopback',
        model: 'probe-model',
        exactLoopbackRoute: request.baseURL === 'http://127.0.0.1:' + process.env.DSH_M2_PROBE_PORT + '/v1',
        sessionIdPresent: typeof request.sessionId === 'string',
      });
    }
    return next();
  });
  ctx.on('session/created', session => {
    if (session.id === 'm2-pre-probe') evidence('session/created', { live: Boolean(ctx.sessions.get(session.id)) });
  });
  ctx.on('session/disposed', session => {
    if (session.id !== 'm2-pre-probe') return;
    evidence('session/disposed', { live: Boolean(ctx.sessions.get(session.id)) });
    void ctx.sessions.flush(session).then(() => evidence('disposed-flush', { accepted: true }),
      () => evidence('disposed-flush', { accepted: false }));
  });
  const timer = setTimeout(() => {
    void run(ctx, next => { marker = next; }).catch(error => evidence('observer-error', { code: error.code ?? error.name, message: error.message }))
      .finally(() => {
        writeFileSync(join(process.env.DSH_HOME, 'probe-done'), 'done');
        setTimeout(() => process.emit('SIGINT'), 100);
      });
  }, 100);
  ctx.effect(() => () => clearTimeout(timer));
}

async function run(ctx, setMarker) {
  const model = { provider: 'probe-loopback', model: 'probe-model', maxTokens: 8 };
  const prepared = await ctx.llm.prepareCall(model, AbortSignal.timeout(2500));
  evidence('prepareCall', route(prepared.config));
  const session = ctx.sessions.prepare('m2-pre-probe', { cwd: process.cwd() });
  const detach = ctx.sessions.enter(session);
  try {
    ctx.sessions.announce(session);
    const messages = [{ role: 'user', content: [{ type: 'text', text: 'synthetic probe' }], source: { kind: 'user' } }];
    for await (const item of ctx.llm.stream({ ...model, messages, signal: AbortSignal.timeout(2500) })) {
      if (item.type === 'finish') evidence('idle-finish', { result: item.reason?.kind ?? item.kind ?? item.finish?.kind ?? null });
    }
    evidence('idle-stream-ended', { sessionIdPresent: false });
  } finally {
    await detach();
  }
  const controller = ctx.sessionController;
  const sessionId = 'm2-pre-web';
  await controller.create({ sessionId, cwd: process.cwd() });
  await controller.selectModel({ sessionId, provider: model.provider, model: model.model });
  const webSession = ctx.sessions.get(sessionId);
  let seq = 0;
  for (let i = 1; i <= 3; i++) {
    setMarker(i === 3 ? 2 : 1);
    await controller.prompt({ sessionId, mode: 'queue', requestId: 'synthetic-web-' + i,
      content: [{ type: 'text', text: 'Synthetic Web turn ' + i }] }, AbortSignal.timeout(3000));
    const messages = [];
    let reason;
    const limit = Date.now() + 5000;
    while (Date.now() < limit && reason === undefined) {
      for (let event; (event = webSession.eventAt(seq)); seq++) {
        if (event.type === 'user/message') {
          const { source, content } = event.data;
          const joined = Array.isArray(content) ? content.map(block => block.text ?? '').join('') : String(content ?? '');
          const data = { sourceKind: source?.kind, hasRpcId: typeof source?.rpcId === 'string' };
          if (source?.kind === 'runtime-context') {
            data.contentBytes = Buffer.byteLength(joined);
            data.eventBytes = Buffer.byteLength(JSON.stringify(event));
            data.containsBoth = joined.includes('probe fixed section') && joined.includes('probe revision');
          }
          messages.push(data);
        }
        if (event.type === 'turn/end') { reason = event.data?.reason?.kind ?? 'unclassified'; seq++; break; }
      }
      if (reason === undefined) await new Promise(resolve => setTimeout(resolve, 20));
    }
    evidence('web-turn', { number: i, reason: reason ?? 'timeout', messages });
    if (reason === undefined) break;
  }
}

