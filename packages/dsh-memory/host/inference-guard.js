import { AsyncLocalStorage } from 'node:async_hooks';
import { checkOutboundBoundary, redactSecrets, scanSecrets } from '../../memory-engine/src/security.js';

export const sessionIdOf = value => value?.agent?.id ?? value?.sessionId ?? value?.agent?.session?.id;

export function sessionStartInfo(payload) {
  const session = payload?.agent?.session ?? payload?.session;
  const header = payload?.header ?? session?.header;
  return {
    parentSession: payload?.parentSession ?? header?.parentSession ?? session?.parentSession ?? payload?.agent?.parentSession,
    inheritedEventCount: payload?.inheritedEventCount ?? header?.inheritedEventCount
      ?? session?.inheritedEventCount ?? payload?.agent?.inheritedEventCount,
    source: payload?.source,
  };
}

const cloudProviders = new Set([
  'deepseek', 'openai', 'anthropic', 'google', 'gemini', 'azure', 'bedrock', 'vertex',
  'openrouter', 'groq', 'together', 'mistral', 'cohere', 'xai', 'moonshot', 'qwen',
  'dashscope', 'zhipu', 'siliconflow',
]);
const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
const endpoints = ['url', 'endpoint', 'baseURL', 'baseUrl', 'apiBase', 'host'];
const configFields = ['config', 'callConfig', 'requestConfig', 'initialConfig', 'resolvedConfig', 'llmConfig'];
const routeFields = ['target', 'modelTarget', 'model', 'provider', 'providerConfig', 'adapterOptions', ...configFields];
const isObject = value => value && typeof value === 'object';

function endpointLocality(value) {
  if (value instanceof URL) value = value.href;
  if (typeof value !== 'string' || /[\s\\\p{Cc}]/u.test(value)) return 'unknown';
  const authority = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]+)/iu.exec(value)?.[2];
  if (!authority) return 'unknown';
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return url.hostname ? 'remote' : 'unknown';
    const host = /^(\[[^\]]+\]|[^:]+)(?::\d+)?$/u.exec(authority.split('@').at(-1))?.[1]?.toLowerCase();
    return loopback.has(host) && loopback.has(url.hostname) ? 'local' : 'remote';
  } catch {
    return 'unknown';
  }
}

export function classifyModelLocality(target) {
  if (target instanceof URL) return endpointLocality(target);
  if (typeof target === 'string') {
    return target.includes('://') ? endpointLocality(target)
      : cloudProviders.has(target.toLowerCase().split(/[/:]/u, 1)[0]) ? 'remote' : 'unknown';
  }
  if (!isObject(target)) return 'unknown';
  const parts = [];
  const locations = [];
  const seen = new WeakSet();
  const pending = [target];
  while (pending.length) {
    const part = pending.pop();
    if (part instanceof URL) locations.push(endpointLocality(part));
    else if (typeof part === 'string' && part.includes('://')) locations.push(endpointLocality(part));
    else if (isObject(part) && !seen.has(part)) {
      parts.push(part);
      seen.add(part);
      for (const key of endpoints) if (part[key] !== undefined) locations.push(endpointLocality(part[key]));
      for (const key of routeFields) pending.push(part[key]);
    }
  }
  if (locations.includes('remote')) return 'remote';
  if (locations.includes('unknown')) return 'unknown';
  if (locations.includes('local')) return 'local';
  const providers = parts.flatMap(part => [part.provider, part.providerId, part.model, part.target, part.modelTarget,
    typeof part.id === 'string' ? part.id : part.name]);
  if (providers.some(provider => typeof provider === 'string'
    && cloudProviders.has(provider.toLowerCase().split(/[/:]/u, 1)[0]))) return 'remote';
  if (parts.some(part => part.locality === 'remote' || part.isLocal === false)) return 'remote';
  return parts.some(part => part.locality === 'local' || part.isLocal === true) ? 'local' : 'unknown';
}

export class OutboundBoundaryError extends Error {
  constructor() {
    super('Local-only memory blocked this model request. Start a brand-new clean session with no inherited messages, summaries, or tool results.');
    this.name = 'OutboundBoundaryError';
    this.code = 'REMOTE_TAINT_BLOCKED';
    this.status = 403;
  }
}

const memoryMarker = /(?:以下是用户已确认的长期记忆|\bdsh[-_]memory[-_](?:injection|context)\b|<memory(?:[-_]injection|[-_]context)\b|<character_(?:card|state_note)\b|[MDH]#[\w.-]+~[\w-]+|"status"\s*:\s*"saved_private")/iu;
const memoryTool = /^(?:memory_(?:write|search|propose)|knowledge_(?:search|read))$/u;
const toolResult = /^(?:tool(?:[-_/](?:result|output))?|function)$/u;

function hasMemoryContext(value) {
  const seen = new WeakSet();
  const pending = [[value, false]];
  while (pending.length) {
    const [part, inTool] = pending.pop();
    if (typeof part === 'string' && memoryMarker.test(part)) return true;
    if (inTool && typeof part === 'string' && memoryTool.test(part)) return true;
    if (isObject(part) && !seen.has(part)) {
      seen.add(part);
      const fields = Object.getOwnPropertyDescriptors(part);
      const context = inTool || ['role', 'type', 'kind'].some(key => toolResult.test(fields[key]?.value ?? ''));
      for (const [key, descriptor] of Object.entries(fields)) {
        if (memoryMarker.test(key)) return true;
        if (Object.hasOwn(descriptor, 'value')) pending.push([descriptor.value, context]);
      }
    }
  }
  return false;
}

export function modelTargetOf(value) {
  if (!value) return undefined;
  if (typeof value !== 'object' || value instanceof URL) return value;
  // Keep endpoint and provider on the same object, so an endpoint takes
  // precedence over a provider alias and over a claimed locality.
  if ([...endpoints, ...routeFields, 'providerId', 'locality', 'isLocal'].some(key => value[key] != null)) return value;
  return modelTargetOf(value.request) ?? value.agent?.modelTarget ?? modelTargetOf(value.agent?.config)
    ?? modelTargetOf(value.agent?.model === undefined ? undefined : { model: value.agent.model, provider: value.agent.provider });
}

export function createInferenceGuard({ getPolicy, trace, getTrustedExtractionRoutes = () => [] }) {
  const sessions = new Map();
  const requestScope = new AsyncLocalStorage();
  const requestIdentity = new WeakMap();
  const span = typeof trace === 'function' ? trace : trace?.emit;
  const validSession = sessionId => typeof sessionId === 'string' && sessionId.length > 0;

  function stateFor(sessionId) {
    if (!sessions.has(sessionId)) {
      sessions.set(sessionId, { tainted: false, reasons: new Set(), modelLocality: 'unknown', routeSnapshot: null, inherited: false, clearedAt: null });
    }
    return sessions.get(sessionId);
  }

  function markTainted(sessionId, reason) {
    if (!validSession(sessionId)) return;
    const state = stateFor(sessionId);
    if (state.retired) return;
    state.tainted = true;
    state.clearedAt = null;
    state.reasons.add(reason);
  }

  function registerSessionStart(sessionId, { parentSession, inheritedEventCount, source } = {}) {
    if (!validSession(sessionId)) return;
    const parentId = typeof parentSession === 'string' ? parentSession : sessionIdOf(parentSession) ?? parentSession?.id;
    const state = stateFor(sessionId);
    if (state.retired) return;
    const resumed = ['resume', 'compact', 'compaction'].includes(source);
    if (parentSession != null || inheritedEventCount > 0 || resumed) {
      state.inherited = true;
      const parent = sessions.get(parentId);
      if (parent?.tainted || !parent || inheritedEventCount > 0 || resumed) {
        markTainted(sessionId, 'inherited-context');
      }
    } else if (!state.inherited && !state.tainted && inheritedEventCount === 0) {
      state.clearedAt ??= Date.now();
    }
  }

  function retireSession(sessionId) {
    if (!validSession(sessionId)) return;
    // A delayed agent event must not turn the same closed session into a clean session.
    // Drop route/evidence metadata while recording the fact that this identity was used.
    sessions.set(sessionId, { retired: true, tainted: true, modelLocality: 'unknown', clearedAt: null });
  }

  function routeSnapshotOf(value) {
    if (!isObject(value) || value instanceof URL) return null;
    const provider = value.provider ?? value.providerId;
    const rawModel = value.model;
    const model = typeof rawModel === 'string' ? rawModel : rawModel?.id ?? rawModel?.name;
    const endpointValues = endpoints.map(key => value[key]).filter(item => item !== undefined && item !== null);
    const endpoint = endpointValues[0];
    // Conflicting aliases must not let an allowlisted endpoint hide another route.
    if (endpointValues.some(item => item !== endpoint)) return null;
    if (typeof provider !== 'string' || !provider.trim() || typeof model !== 'string' || !model.trim()
        || typeof endpoint !== 'string' || scanSecrets([provider, model, endpoint])) return null;
    try {
      const url = new URL(endpoint);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
      return Object.freeze({ provider: provider.trim().toLowerCase(), model: model.trim(),
        endpoint: url.origin + url.pathname.replace(/\/+$/u, '') });
    } catch {
      return null;
    }
  }

  function sameRoute(left, right) {
    return !!left && !!right && left.provider === right.provider && left.model === right.model && left.endpoint === right.endpoint;
  }

  function setSessionModel(sessionId, modelTarget) {
    const locality = classifyModelLocality(modelTarget);
    if (validSession(sessionId)) {
      const state = stateFor(sessionId);
      if (state.retired) return 'unknown';
      state.modelLocality = locality;
      state.routeSnapshot = routeSnapshotOf(modelTarget);
    }
    return locality;
  }

  function checkExtractionBinding(binding) {
    if (!isObject(binding) || Array.isArray(binding)) throw new OutboundBoundaryError();
    const { sessionId, routeSnapshot, messages } = binding;
    if (!validSession(sessionId) || !Array.isArray(messages) || messages.length === 0) throw new OutboundBoundaryError();
    let safeMessages;
    try { safeMessages = structuredClone(messages); } catch { throw new OutboundBoundaryError(); }
    const session = sessions.get(sessionId);
    const requested = routeSnapshotOf(routeSnapshot);
    const current = session?.routeSnapshot;
    let allowed = [];
    try {
      const configured = getTrustedExtractionRoutes();
      if (!Array.isArray(configured)) throw new Error('invalid route allowlist');
      allowed = configured.map(routeSnapshotOf).filter(Boolean);
    } catch {
      throw new OutboundBoundaryError();
    }
    if (!session || session.retired || session.clearedAt == null || session.tainted || session.inherited
        || hasMemoryContext(safeMessages) || !requested || !sameRoute(requested, current)
        || !allowed.some(route => sameRoute(route, requested))) {
      if (session && hasMemoryContext(safeMessages)) markTainted(sessionId, 'trusted-extraction-context');
      try { span?.('outbound:blocked', { code: 'TRUSTED_EXTRACTION_BINDING_REQUIRED', sessionId: redactSecrets(sessionId) }); } catch {}
      throw new OutboundBoundaryError();
    }
    assertOutboundAllowed({ sessionId, target: requested, purpose: 'trusted-extraction', messages: safeMessages });
    return Object.freeze({ sessionId, routeSnapshot: requested, messages: Object.freeze(safeMessages) });
  }

  function assertTrustedExtraction(binding) {
    const transport = extractionTransport();
    if (!transport) throw new OutboundBoundaryError();
    const verified = checkExtractionBinding(binding);
    requireExtractionTransport(transport);
    return verified;
  }

  async function dispatchTrustedExtraction(binding, dispatch) {
    if (typeof dispatch !== 'function') throw new OutboundBoundaryError();
    const transport = extractionTransport();
    if (!transport) throw new OutboundBoundaryError();
    // No await between the final route/identity/readiness checks and dispatch.
    const final = checkExtractionBinding(checkExtractionBinding(binding));
    requireExtractionTransport(transport);
    return requestScope.run({ sessionId: final.sessionId, sessionIds: [final.sessionId],
      extraction: { binding: final, transport } }, () => dispatch(final));
  }

  const getSessionLocality = sessionId => sessions.get(sessionId)?.modelLocality ?? 'unknown';

  function hasSession(sessionId) {
    const state = sessions.get(sessionId);
    return !!state && (state.retired || state.clearedAt !== null || state.tainted || state.inherited);
  }

  function canInjectForSession(sessionId, modelTarget) {
    if (sessions.get(sessionId)?.retired) return { allowed: false, code: 'NO_TURN_CONTEXT' };
    const modelLocality = modelTarget === undefined ? getSessionLocality(sessionId) : classifyModelLocality(modelTarget);
    return getPolicy() !== 'local-only' || modelLocality === 'local'
      ? { allowed: true }
      : { allowed: false, code: 'LOCAL_ONLY_BLOCKED' };
  }

  function assertOutboundAllowed({ sessionId, target, purpose, contextCleared = false, messages }) {
    const inferencePolicy = getPolicy();
    const modelLocality = classifyModelLocality(target);
    const markers = hasMemoryContext(messages);
    if (markers) markTainted(sessionId, 'outbound-context');
    const session = sessions.get(sessionId);
    const clean = validSession(sessionId) && session?.clearedAt != null && !session.tainted && !session.inherited && !markers;
    const decision = checkOutboundBoundary({
      inferencePolicy, modelLocality, sessionTainted: !clean, contextCleared: contextCleared && clean,
    });
    if (!decision.allowed) {
      try {
        span?.('outbound:blocked', {
          code: decision.code, modelLocality, inferencePolicy,
          sessionId: validSession(sessionId) ? redactSecrets(sessionId) : null,
          purpose: typeof purpose === 'string' ? redactSecrets(purpose) : null,
        });
      } catch { /* The trace cannot suppress an outbound block. */ }
      throw new OutboundBoundaryError();
    }
    return decision;
  }

  function bindings(value, fallback = {}, signal) {
    const config = configFields.map(key => value?.[key] ?? value?.request?.[key]).find(candidate => candidate !== undefined);
    const associated = [value, config, value?.signal, config?.signal, signal]
      .filter(isObject).flatMap(item => requestIdentity.get(item) ?? []);
    const sessionIds = [...new Set([
      fallback.sessionId, sessionIdOf(value), sessionIdOf(config), sessionIdOf(value?.request),
      ...associated, ...(fallback.sessionIds ?? []),
    ].filter(validSession))];
    return {
      sessionId: sessionIds[0], sessionIds,
      target: modelTargetOf(value) ?? fallback.target,
      purpose: value?.purpose ?? config?.purpose ?? fallback.purpose,
      contextCleared: value?.contextCleared === true,
      extraction: fallback.extraction,
      messages: [value?.messages, value?.system, config?.messages, config?.system, value?.context,
        value?.request?.messages, value?.request?.system, fallback.messages],
    };
  }

  function associate(value, data) {
    for (const item of [value, value?.signal, value?.config?.signal, value?.request?.signal]) {
      if (isObject(item) && data.sessionId) {
        requestIdentity.set(item, [...new Set([...(requestIdentity.get(item) ?? []), ...data.sessionIds])]);
      }
    }
  }

  const disposers = [];
  const outboundMethods = ['stream', 'prepareCall', 'generate', 'complete'];
  const wrappedLlm = new WeakMap();
  const wrappedCompaction = new WeakMap();
  let disposed = false;
  let hostInstallation;

  const keep = off => {
    if (typeof off === 'function') disposers.push(off);
    else if (typeof off?.dispose === 'function') disposers.push(() => off.dispose());
    else return false;
    return true;
  };

  function check(value, fallback, signal, wrapperService) {
    const data = bindings(value, fallback, signal);
    if (fallback?.extraction) {
      const { binding: extraction, transport } = fallback.extraction;
      requireExtractionTransport(transport, wrapperService);
      // Recheck the actual wrapped host request, including asynchronous callbacks.
      // Missing endpoint information is intentionally a rejection, not an inference.
      const actualRoute = routeSnapshotOf(modelTargetOf(value));
      if (data.sessionIds.length !== 1 || data.sessionId !== extraction.sessionId
          || !sameRoute(actualRoute, extraction.routeSnapshot)) throw new OutboundBoundaryError();
      checkExtractionBinding({ sessionId: extraction.sessionId, routeSnapshot: actualRoute,
        messages: [extraction.messages, data.messages] });
      requireExtractionTransport(transport, wrapperService);
    }
    for (const sessionId of data.sessionIds.length ? data.sessionIds : [undefined]) {
      assertOutboundAllowed({ ...data, sessionId });
    }
    associate(value, data);
    return data;
  }

  function optionalService(ctx, name) {
    let service;
    try { service = ctx.get?.(name); } catch { /* Optional Cordis service. */ }
    return service ?? ctx[name];
  }

  function guardService(service, wrapped, wrap) {
    if (!service || wrapped.has(service)) return;
    const restore = [];
    const wrappers = new Map();
    const restoreMethods = () => {
      for (const off of restore.reverse()) off();
    };
    const wrapMethod = (name, makeWrapper) => {
      const original = service[name];
      if (typeof original !== 'function') return;
      const descriptor = Object.getOwnPropertyDescriptor(service, name);
      const wrapper = makeWrapper(original);
      Object.defineProperty(service, name, descriptor && !descriptor.configurable
        ? { value: wrapper } : { configurable: true, writable: true, enumerable: descriptor?.enumerable ?? false, value: wrapper });
      wrappers.set(name, wrapper);
      restore.push(() => {
        if (service[name] !== wrapper) return;
        if (descriptor) Object.defineProperty(service, name, descriptor);
        else Reflect.deleteProperty(service, name);
      });
    };
    try {
      wrap(wrapMethod);
    } catch (error) {
      restoreMethods();
      throw error;
    }
    if (restore.length === 0) return;
    wrapped.set(service, wrappers);
    keep(() => {
      wrapped.delete(service);
      restoreMethods();
    });
  }

  function verifiedWrappers(llm) {
    // Hook registration alone does not show that the currently installed service is wrapped.
    const wrappers = wrappedLlm.get(llm);
    if (!wrappers || [...wrappers].some(([name, wrapper]) => llm[name] !== wrapper)) return null;
    const present = outboundMethods.filter(name => typeof llm[name] === 'function');
    return present.length && present.every(name => wrappers.has(name)) ? wrappers : null;
  }

  function extractionTransport() {
    const installation = hostInstallation;
    if (disposed || !installation?.sessionDisposalHook) return null;
    try {
      const llm = optionalService(installation.ctx, 'llm');
      const wrappers = verifiedWrappers(llm);
      return wrappers ? { installation, llm, wrappers } : null;
    } catch {
      return null;
    }
  }

  function requireExtractionTransport(expected, wrapperService) {
    const current = extractionTransport();
    if (!current || current.installation !== expected.installation || current.llm !== expected.llm
        || current.wrappers !== expected.wrappers || (wrapperService !== undefined && wrapperService !== current.llm)) {
      throw new OutboundBoundaryError();
    }
  }

  function ensureServicesGuarded(ctx) {
    if (disposed) return false;
    const llm = optionalService(ctx, 'llm');
    guardService(llm, wrappedLlm, wrap => {
      wrap('resolveCallConfig', original => function (value, ...args) {
        const scope = requestScope.getStore();
        const captured = { ...bindings(value, scope, args[0]), target: undefined, extraction: scope?.extraction };
        const enforce = resolved => {
          check(resolved, captured, undefined, llm);
          return resolved;
        };
        const output = requestScope.run(captured, () => original.call(this, value, ...args));
        return typeof output?.then === 'function' ? output.then(enforce) : enforce(output);
      });
      for (const name of outboundMethods) {
        wrap(name, original => function (value, ...args) {
          const captured = requestScope.getStore();
          const data = check(value, captured, args[0], llm);
          const output = requestScope.run(data, () => original.call(this, value, ...args));
          if (name !== 'prepareCall') return output;
          const guardPrepared = prepared => {
            if (!prepared) return prepared;
            const preparedData = check(prepared.config, data, undefined, llm);
            if (typeof prepared.stream !== 'function') return prepared;
            const properties = Object.getOwnPropertyDescriptors(prepared);
            properties.stream = { configurable: true, value(options, ...rest) {
              // A stream request may omit the already prepared route.
              const streamData = check(options, preparedData, undefined, llm);
              for (const sessionId of streamData.sessionIds.length ? streamData.sessionIds : [undefined]) {
                assertOutboundAllowed({ ...streamData, sessionId, target: preparedData.target });
              }
              return requestScope.run(streamData, () => prepared.stream(options, ...rest));
            } };
            return Object.create(Object.getPrototypeOf(prepared), properties);
          };
          return typeof output?.then === 'function' ? output.then(guardPrepared) : guardPrepared(output);
        });
      }
    });
    guardService(optionalService(ctx, 'compaction'), wrappedCompaction, wrap => {
      for (const [name, agentIndex] of [['compactIfNeeded', 0], ['compactNow', 0], ['compactRegion', 2]]) {
        wrap(name, original => function (...args) {
          if (requestScope.getStore()?.extraction) throw new OutboundBoundaryError();
          const agent = args[agentIndex];
          const sessionId = sessionIdOf({ agent }) ?? sessionIdOf(agent);
          return requestScope.run({ sessionId, purpose: 'compaction' }, () => original.apply(this, args));
        });
      }
    });
    return !!verifiedWrappers(llm);
  }

  function installHooks(ctx) {
    if (hostInstallation) throw new Error('inference guard is already installed');
    disposed = false;
    const installation = { ctx, sessionDisposalHook: false };
    hostInstallation = installation;
    const dispose = () => {
      if (hostInstallation !== installation) return;
      disposed = true;
      hostInstallation = undefined;
      sessions.clear();
      for (const off of disposers.splice(0).reverse()) off();
    };
    const start = payload => {
      const sessionId = sessionIdOf(payload);
      registerSessionStart(sessionId, sessionStartInfo(payload));
      const target = modelTargetOf(payload);
      if (target !== undefined) setSessionModel(sessionId, target);
    };
    const attach = sub => {
      try {
        ensureServicesGuarded(sub ?? ctx);
      } catch {
        // The adapter retries at each memory boundary and blocks under local-only.
      }
    };

    try {
      if (typeof ctx.on === 'function') {
        installation.sessionDisposalHook = keep(ctx.on('session/disposed', session => retireSession(sessionIdOf(session) ?? session?.id)));
        keep(ctx.on('agent/session-start', start));
        keep(ctx.on('agent/created', start));
        keep(ctx.on('agent/request', async (payload, next) => {
          const captured = requestScope.getStore();
          const incoming = bindings(payload, captured);
          if (incoming.extraction || classifyModelLocality(incoming.target) === 'remote') check(payload, captured);
          return requestScope.run(incoming, async () => {
            const result = await next();
            const outgoing = check(result, { ...incoming, target: undefined });
            if (outgoing.target !== undefined) setSessionModel(outgoing.sessionId, outgoing.target);
            return result;
          });
        }));
        keep(ctx.on('agent/request-error', async (payload, next) => {
          const incoming = bindings(payload, requestScope.getStore());
          return requestScope.run(incoming, async () => {
            const action = await next();
            const kind = typeof action === 'string' ? action : action?.kind ?? action?.action;
            const target = modelTargetOf(action?.target ?? action?.fallbackTarget ?? action?.fallback ?? action?.retry
              ?? action?.compaction) ?? (isObject(action) ? modelTargetOf(action) : undefined);
            if (target !== undefined || /retry|fallback|switch|compact|summari[sz]/iu.test(String(kind ?? ''))) {
              const sameTargetRetry = kind === 'retry' && target === undefined;
              check({ ...action, target }, {
                ...incoming, purpose: kind, target: sameTargetRetry ? incoming.target : undefined,
              });
            }
            return action;
          });
        }));
      }

      attach(ctx);
      if (typeof ctx.inject === 'function') {
        for (const name of ['llm', 'compaction']) {
          try { keep(ctx.inject([name], attach)); } catch { /* Some hosts only expose property lookup. */ }
        }
      }
    } catch (error) {
      dispose();
      throw error;
    }
    return dispose;
  }

  return {
    markTainted, registerSessionStart, hasSession, setSessionModel, getSessionLocality,
    canInjectForSession, assertOutboundAllowed, assertTrustedExtraction, dispatchTrustedExtraction, ensureServicesGuarded, installHooks,
  };
}
