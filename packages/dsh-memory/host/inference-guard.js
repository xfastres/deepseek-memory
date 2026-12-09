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

const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
const endpoints = ['url', 'endpoint', 'baseURL', 'baseUrl', 'apiBase', 'host'];
const configFields = ['config', 'callConfig', 'requestConfig', 'initialConfig', 'resolvedConfig', 'llmConfig'];
const routeFields = ['target', 'modelTarget', 'modelSelection', 'model', 'provider', 'providerConfig', 'adapterOptions', ...configFields];
const directTargetFields = [...endpoints, 'target', 'modelTarget', 'model', 'provider', 'providerId', 'providerConfig', 'adapterOptions', ...configFields, 'locality', 'isLocal'];
const isObject = value => value && typeof value === 'object';
const CORDIS_ORIGINAL = Symbol.for('cordis.original');

function unwrapCordisService(service) {
  let current = service;
  const seen = new Set();
  while (current && (typeof current === 'object' || typeof current === 'function') && !seen.has(current)) {
    seen.add(current);
    let next;
    try { next = current[CORDIS_ORIGINAL]; } catch { break; }
    if (!next || next === current) break;
    current = next;
  }
  return current;
}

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
  if (typeof target === 'string') return target.includes('://') ? endpointLocality(target) : 'unknown';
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

const memoryMarker = /(?:以下是用户已确认的长期记忆|\bdsh[-_]memory[-_](?:injection|context)\b|<memory(?:[-_]injection|[-_]context)\b|<character_(?:contract|card|state_note|diary_summary)\b|[MDH]#[\w.-]+~[\w-]+|"status"\s*:\s*"saved_private")/iu;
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
  if (directTargetFields.some(key => value[key] != null)) return value;
  if (value.modelSelection != null) return value.modelSelection;
  const agentModel = value.agent?.model;
  const currentSelection = typeof agentModel?.current === 'function' ? agentModel.current() : undefined;
  return modelTargetOf(value.request) ?? value.agent?.modelTarget ?? modelTargetOf(value.agent?.config)
    ?? (currentSelection != null ? currentSelection
      : modelTargetOf(agentModel === undefined ? undefined : { model: agentModel, provider: value.agent.provider }));
}

export function createInferenceGuard({ getPolicy, trace, getTrustedExtractionRoutes = () => [], beforeSend }) {
  const sessions = new Map();
  const requestScope = new AsyncLocalStorage();
  const requestIdentity = new WeakMap();
  const beforeSendHooks = new Set();
  if (typeof beforeSend === 'function') beforeSendHooks.add(beforeSend);
  const span = typeof trace === 'function' ? trace : trace?.emit;
  const validSession = sessionId => typeof sessionId === 'string' && sessionId.length > 0;

  function registerBeforeSend(verifier) {
    if (typeof verifier !== 'function') throw new TypeError('beforeSend verifier must be a function');
    beforeSendHooks.add(verifier);
    return () => { beforeSendHooks.delete(verifier); };
  }

  function wrapScopedIterable(scopeData, value) {
    if (!value || typeof value !== 'object') return value;
    const asyncIterMethod = value[Symbol.asyncIterator];
    if (typeof asyncIterMethod !== 'function') return value;
    const wrapIterator = iterator => ({
      next(...args) { return requestScope.run(scopeData, () => iterator.next(...args)); },
      return(...args) {
        return typeof iterator.return === 'function'
          ? requestScope.run(scopeData, () => iterator.return(...args))
          : Promise.resolve({ value: args[0], done: true });
      },
      throw(...args) {
        return typeof iterator.throw === 'function'
          ? requestScope.run(scopeData, () => iterator.throw(...args))
          : Promise.reject(args[0]);
      },
      [Symbol.asyncIterator]() { return this; },
    });
    if (typeof value.next === 'function') return wrapIterator(value);
    return {
      [Symbol.asyncIterator]() {
        return wrapIterator(requestScope.run(scopeData, () => asyncIterMethod.call(value)));
      },
    };
  }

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
      signal: value?.signal ?? config?.signal ?? signal ?? fallback.signal,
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
  const outboundMethods = ['stream', 'prepareCall', 'generate', 'complete', 'streamWithRegistration'];
  const compactionMethods = [['compactIfNeeded', 0], ['compactNow', 0], ['compactRegion', 2], ['summarize', 1]];
  const wrappedLlm = new WeakMap();
  const wrappedCompaction = new WeakMap();
  const wrappedAdapters = new WeakMap();
  let disposed = false;
  let hostInstallation;

  const keep = off => {
    if (typeof off === 'function') disposers.push(off);
    else if (typeof off?.dispose === 'function') disposers.push(() => off.dispose());
    else return false;
    return true;
  };

  function extractRouteHints(target) {
    if (!isObject(target) || target instanceof URL) return { provider: undefined, model: undefined, callerEndpoints: [], conflict: false };
    const providers = new Set();
    const models = new Set();
    const callerEndpoints = [];
    const seen = new WeakSet();
    const pending = [target];
    while (pending.length) {
      const part = pending.pop();
      if (!isObject(part) || part instanceof URL || seen.has(part)) continue;
      seen.add(part);
      for (const key of endpoints) {
        if (part[key] !== undefined && part[key] !== null) callerEndpoints.push(part[key]);
      }
      for (const key of ['provider', 'providerId']) {
        if (typeof part[key] === 'string' && part[key].trim()) providers.add(part[key].trim());
      }
      if (typeof part.model === 'string' && part.model.trim()) models.add(part.model.trim());
      else if (isObject(part.model)) {
        const modelId = typeof part.model.id === 'string' ? part.model.id : typeof part.model.name === 'string' ? part.model.name : undefined;
        if (modelId?.trim()) models.add(modelId.trim());
      }
      for (const key of routeFields) {
        if (key === 'model' && typeof part.model === 'string') continue;
        if (isObject(part[key])) pending.push(part[key]);
      }
    }
    const provider = providers.size === 1 ? [...providers][0] : undefined;
    const model = models.size === 1 ? [...models][0] : undefined;
    const conflict = providers.size > 1 || models.size > 1;
    return { provider, model, callerEndpoints, conflict };
  }

  function resolveAdapterEndpoint(llm, provider, model) {
    if (!(llm?.adapters instanceof Map)) return { knownRegistry: false, found: false };
    const registration = llm.adapters.get(provider);
    const adapter = registration?.adapter;
    if (!adapter || typeof adapter !== 'object') return { knownRegistry: true, found: false };
    try {
      // PiAiAdapter (DSH 0.2.2-rc.5): resolve exact model descriptor from current host config snapshot.
      if (typeof adapter.current === 'function' && typeof adapter.modelOf === 'function') {
        const snapshot = adapter.current();
        const resolvedModel = adapter.modelOf(snapshot, provider, model);
        const baseURL = resolvedModel?.baseUrl ?? resolvedModel?.baseURL;
        if (typeof baseURL === 'string' && baseURL.trim()) {
          return { knownRegistry: true, found: true, adapterKind: 'pi-ai', registration, adapter, snapshot, baseURL: baseURL.trim() };
        }
        return { knownRegistry: true, found: false, adapterKind: 'pi-ai', registration, adapter };
      }
      // DeepSeekAdapter (DSH 0.2.2-rc.5): resolve endpoint from trusted connection options.
      if (typeof adapter.dependencies?.options === 'function') {
        const opts = adapter.dependencies.options();
        const baseURL = opts?.baseURL ?? opts?.baseUrl;
        if (typeof baseURL === 'string' && baseURL.trim()) {
          return { knownRegistry: true, found: true, adapterKind: 'deepseek', registration, adapter, baseURL: baseURL.trim() };
        }
        return { knownRegistry: true, found: false, adapterKind: 'deepseek', registration, adapter };
      }
    } catch {
      return { knownRegistry: true, found: false, adapterKind: 'unknown', registration, adapter };
    }
    return { knownRegistry: true, found: false, adapterKind: 'unknown', registration, adapter };
  }

  function resolveBoundTarget(llm, target) {
    if (target === undefined) return { target, routeSnapshot: null, adapterRoute: null, conflict: false };
    if (!(llm?.adapters instanceof Map)) {
      const hints = extractRouteHints(target);
      const endpointLike = target instanceof URL || (typeof target === 'string' && target.includes('://'));
      return {
        // Keep identity hints for diagnostics, but never retain caller endpoint/locality claims.
        target: hints.provider || hints.model ? { provider: hints.provider, model: hints.model } : {},
        routeSnapshot: null,
        adapterRoute: { knownRegistry: false, found: false },
        conflict: hints.conflict || hints.callerEndpoints.length > 0 || endpointLike,
      };
    }
    const { provider, model, callerEndpoints, conflict: hintConflict } = extractRouteHints(target);
    if (hintConflict) {
      return { target: {}, routeSnapshot: null, adapterRoute: null, conflict: true };
    }
    if (!provider || !model) {
      return { target: provider ? { provider } : {}, routeSnapshot: null, adapterRoute: null, conflict: false };
    }
    const resolved = resolveAdapterEndpoint(llm, provider, model);
    if (!resolved.found) {
      // On a real host LlmRuntime, an unregistered or endpoint-less adapter never
      // inherits caller-claimed baseURL or locality hints.
      return {
        target: { provider, model },
        routeSnapshot: null,
        adapterRoute: resolved,
        conflict: callerEndpoints.length > 0,
      };
    }
    const adapterSnapshot = routeSnapshotOf({ provider, model, baseURL: resolved.baseURL });
    if (!adapterSnapshot) {
      return { target: { provider, model }, routeSnapshot: null, adapterRoute: resolved, conflict: true };
    }
    for (const ep of callerEndpoints) {
      const callerSnap = routeSnapshotOf({ provider, model, baseURL: ep });
      if (!callerSnap || !sameRoute(callerSnap, adapterSnapshot)) {
        return {
          target: { provider, model, baseURL: ep, endpoint: resolved.baseURL },
          routeSnapshot: null,
          adapterRoute: resolved,
          conflict: true,
        };
      }
    }
    return {
      target: { provider, model, baseURL: resolved.baseURL },
      routeSnapshot: adapterSnapshot,
      adapterRoute: resolved,
      conflict: false,
    };
  }

  function currentHostLlm(ctx) {
    const targetCtx = ctx ?? hostInstallation?.ctx;
    if (!targetCtx) return undefined;
    const lookup = resolveOptionalService(targetCtx, 'llm');
    return lookup.status === 'present' ? lookup.service : undefined;
  }

  function resolveTarget(ctx, target) {
    if (target === undefined) return undefined;
    const llm = currentHostLlm(ctx);
    return resolveBoundTarget(llm, target).target;
  }

  function resolveTrustedRoute(ctx, target) {
    const llm = currentHostLlm(ctx);
    const bound = resolveBoundTarget(llm, target);
    return Object.freeze({
      target: bound.target,
      routeSnapshot: bound.routeSnapshot,
      locality: bound.conflict ? 'unknown' : classifyModelLocality(bound.target),
      adapterKind: bound.adapterRoute?.adapterKind ?? 'unknown',
      found: bound.adapterRoute?.found === true,
      knownRegistry: bound.adapterRoute?.knownRegistry === true,
      conflict: bound.conflict === true,
    });
  }

  function associateSignal(signal, sessionId) {
    if (isObject(signal) && validSession(sessionId)) {
      requestIdentity.set(signal, [...new Set([...(requestIdentity.get(signal) ?? []), sessionId])]);
    }
  }

  function check(value, fallback, signal, wrapperService) {
    const raw = bindings(value, fallback, signal);
    const llm = wrapperService ?? currentHostLlm();
    const extractionBinding = fallback?.extraction?.binding;
    const bound = extractionBinding && !(llm?.adapters instanceof Map)
      ? (() => {
        const routeSnapshot = routeSnapshotOf(raw.target);
        return {
          target: raw.target,
          routeSnapshot,
          adapterRoute: null,
          conflict: !sameRoute(routeSnapshot, extractionBinding.routeSnapshot),
        };
      })()
      : resolveBoundTarget(llm, raw.target);
    if (bound.conflict) throw new OutboundBoundaryError();
    if (fallback?.expectedAdapterRegistry && llm?.adapters !== fallback.expectedAdapterRegistry) {
      throw new OutboundBoundaryError();
    }
    if (fallback?.expectedRegistration && bound.adapterRoute?.registration !== fallback.expectedRegistration) {
      throw new OutboundBoundaryError();
    }
    if (fallback?.expectedAdapter && bound.adapterRoute?.adapter !== fallback.expectedAdapter) {
      throw new OutboundBoundaryError();
    }
    if (fallback?.expectedRoute && (!bound.routeSnapshot || !sameRoute(bound.routeSnapshot, fallback.expectedRoute))) {
      throw new OutboundBoundaryError();
    }
    const data = {
      ...raw,
      target: bound.target,
      expectedRoute: bound.routeSnapshot ?? fallback?.expectedRoute,
      expectedAdapterRegistry: bound.adapterRoute?.knownRegistry ? llm.adapters : fallback?.expectedAdapterRegistry,
      expectedRegistration: bound.adapterRoute?.registration ?? fallback?.expectedRegistration,
      expectedAdapter: bound.adapterRoute?.adapter ?? fallback?.expectedAdapter,
    };
    if (fallback?.extraction) {
      const { binding: extraction, transport } = fallback.extraction;
      requireExtractionTransport(transport, wrapperService);
      // Recheck the actual wrapped host request, including asynchronous callbacks.
      // Missing endpoint information is intentionally a rejection, not an inference.
      const actualRoute = bound.routeSnapshot ?? routeSnapshotOf(modelTargetOf(value));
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
    if (isObject(signal) && data.sessionId) {
      requestIdentity.set(signal, [...new Set([...(requestIdentity.get(signal) ?? []), ...data.sessionIds])]);
    }
    return data;
  }

  function resolveOptionalService(ctx, name) {
    if (!ctx || (typeof ctx !== 'object' && typeof ctx !== 'function')) return { status: 'absent' };
    if (typeof ctx.get === 'function') {
      let strict;
      try {
        strict = ctx.get(name);
      } catch (error) {
        return { status: 'unavailable', error };
      }
      if (strict !== undefined && strict !== null) return { status: 'present', service: unwrapCordisService(strict) };
      if (!ctx.reflect && Object.hasOwn(ctx, name)) {
        try {
          const own = ctx[name];
          if (own !== undefined && own !== null) return { status: 'present', service: unwrapCordisService(own) };
        } catch (error) {
          return { status: 'unavailable', error };
        }
      }
      // Cordis RC.5: distinguish genuinely absent service from one that exists in the
      // host store (e.g. inactive/unready fiber) but cannot be injected yet.
      if (ctx.reflect && typeof ctx.reflect === 'object') {
        try {
          const nonStrict = ctx.get(name, false);
          if (nonStrict !== undefined && nonStrict !== null) return { status: 'unavailable' };
          if (typeof ctx.reflect._getImpl === 'function' && ctx.reflect._getImpl(name, false)) {
            return { status: 'unavailable' };
          }
        } catch (error) {
          return { status: 'unavailable', error };
        }
      }
      return { status: 'absent' };
    }
    try {
      const value = ctx[name];
      return value !== undefined && value !== null ? { status: 'present', service: unwrapCordisService(value) } : { status: 'absent' };
    } catch (error) {
      return { status: 'unavailable', error };
    }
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
    if (!llm || typeof llm !== 'object') return null;
    const wrappers = wrappedLlm.get(llm);
    if (!wrappers || [...wrappers].some(([name, wrapper]) => llm[name] !== wrapper)) return null;
    const present = outboundMethods.filter(name => typeof llm[name] === 'function');
    if (typeof llm.adapterStream === 'function' && !wrappers.has('adapterStream')) return null;
    return present.length && present.every(name => wrappers.has(name)) ? wrappers : null;
  }

  function verifiedCompactionWrappers(compaction) {
    if (!compaction || typeof compaction !== 'object') return null;
    const wrappers = wrappedCompaction.get(compaction);
    if (!wrappers || [...wrappers].some(([name, wrapper]) => compaction[name] !== wrapper)) return null;
    const present = compactionMethods.map(([name]) => name).filter(name => typeof compaction[name] === 'function');
    return present.length && present.every(name => wrappers.has(name)) ? wrappers : null;
  }

  function extractionTransport() {
    const installation = hostInstallation;
    if (disposed || !installation?.sessionDisposalHook) return null;
    try {
      const lookup = resolveOptionalService(installation.ctx, 'llm');
      if (lookup.status !== 'present') return null;
      const llm = lookup.service;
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

  function guardAdapterInstance(llm, adapter) {
    if (!adapter || typeof adapter !== 'object' || wrappedAdapters.has(adapter)) return;
    const isPiAi = typeof adapter.streamWithSnapshot === 'function'
      && typeof adapter.current === 'function'
      && typeof adapter.modelOf === 'function';
    const isDeepSeek = typeof adapter.request === 'function'
      && typeof adapter.generate === 'function'
      && typeof adapter.dependencies?.options === 'function';
    if (!isPiAi && !isDeepSeek) return;

    guardService(adapter, wrappedAdapters, wrap => {
      if (isPiAi) {
        wrap('streamWithSnapshot', original => async function* (options, snapshot) {
          const captured = requestScope.getStore();
          if (!captured || (captured.expectedAdapter && captured.expectedAdapter !== adapter)) {
            try { span?.('outbound:blocked', { code: 'ADAPTER_BYPASS_BLOCKED', adapterKind: 'pi-ai' }); } catch {}
            throw new OutboundBoundaryError();
          }
          if (captured.expectedAdapterRegistry && llm?.adapters !== captured.expectedAdapterRegistry) {
            throw new OutboundBoundaryError();
          }
          let snapModel;
          try { snapModel = adapter.modelOf(snapshot, options?.provider, options?.model); } catch { snapModel = null; }
          const snapBaseUrl = snapModel?.baseUrl ?? snapModel?.baseURL;
          const snapRoute = routeSnapshotOf({ provider: options?.provider, model: options?.model, baseURL: snapBaseUrl });
          const liveBound = resolveBoundTarget(llm, { provider: options?.provider, model: options?.model });
          if (!snapRoute || liveBound.conflict || !liveBound.routeSnapshot || !sameRoute(snapRoute, liveBound.routeSnapshot)) {
            throw new OutboundBoundaryError();
          }
          if (captured.expectedRoute && !sameRoute(snapRoute, captured.expectedRoute)) {
            throw new OutboundBoundaryError();
          }
          if (captured.expectedRegistration && liveBound.adapterRoute?.registration !== captured.expectedRegistration) {
            throw new OutboundBoundaryError();
          }
          const sessionIds = [...new Set([options?.sessionId, ...(captured.sessionIds ?? [])].filter(validSession))];
          if (captured.sessionIds?.length && options?.sessionId && !captured.sessionIds.includes(options.sessionId)) {
            throw new OutboundBoundaryError();
          }
          const target = { provider: options?.provider, model: options?.model, baseURL: snapBaseUrl };
          for (const sessionId of sessionIds.length ? sessionIds : [undefined]) {
            assertOutboundAllowed({
              sessionId,
              target,
              purpose: options?.purpose ?? captured.purpose,
              messages: [options?.messages, options?.system, captured.messages],
            });
          }
          const nextScope = { ...captured, expectedRoute: snapRoute, expectedAdapter: adapter };
          yield* wrapScopedIterable(nextScope, requestScope.run(nextScope, () => original.call(this, options, snapshot)));
        });
      }
      if (isDeepSeek) {
        wrap('request', original => async function* (options, connection, signal, activity) {
          const captured = requestScope.getStore();
          if (!captured || (captured.expectedAdapter && captured.expectedAdapter !== adapter)) {
            try { span?.('outbound:blocked', { code: 'ADAPTER_BYPASS_BLOCKED', adapterKind: 'deepseek' }); } catch {}
            throw new OutboundBoundaryError();
          }
          if (captured.expectedAdapterRegistry && llm?.adapters !== captured.expectedAdapterRegistry) {
            throw new OutboundBoundaryError();
          }
          const actualBaseUrl = connection?.baseURL ?? connection?.baseUrl;
          const actualRoute = routeSnapshotOf({ provider: options?.provider, model: options?.model, baseURL: actualBaseUrl });
          const liveBound = resolveBoundTarget(llm, { provider: options?.provider, model: options?.model });
          if (!actualRoute || liveBound.conflict || !liveBound.routeSnapshot || !sameRoute(actualRoute, liveBound.routeSnapshot)) {
            throw new OutboundBoundaryError();
          }
          if (captured.expectedRoute && !sameRoute(actualRoute, captured.expectedRoute)) {
            throw new OutboundBoundaryError();
          }
          if (captured.expectedRegistration && liveBound.adapterRoute?.registration !== captured.expectedRegistration) {
            throw new OutboundBoundaryError();
          }
          const sessionIds = [...new Set([options?.sessionId, ...(captured.sessionIds ?? [])].filter(validSession))];
          if (captured.sessionIds?.length && options?.sessionId && !captured.sessionIds.includes(options.sessionId)) {
            throw new OutboundBoundaryError();
          }
          const target = { provider: options?.provider, model: options?.model, baseURL: actualBaseUrl };
          for (const sessionId of sessionIds.length ? sessionIds : [undefined]) {
            assertOutboundAllowed({
              sessionId,
              target,
              purpose: options?.purpose ?? captured.purpose,
              messages: [options?.messages, options?.system, captured.messages],
            });
          }
          const nextScope = { ...captured, expectedRoute: actualRoute, expectedAdapter: adapter };
          yield* wrapScopedIterable(nextScope, requestScope.run(nextScope, () => original.call(this, options, connection, signal, activity)));
        });
      }
    });
  }

  function guardRegisteredAdapters(llm) {
    if (!(llm?.adapters instanceof Map)) return;
    for (const registration of llm.adapters.values()) {
      guardAdapterInstance(llm, registration?.adapter);
    }
  }

  function ensureServicesGuarded(ctx) {
    if (disposed) return false;
    const llmLookup = resolveOptionalService(ctx, 'llm');
    if (llmLookup.status === 'unavailable') throw llmLookup.error ?? new Error('llm service unavailable');
    const llm = llmLookup.status === 'present' ? llmLookup.service : undefined;
    guardService(llm, wrappedLlm, wrap => {
      wrap('registerAdapter', original => function (providers, adapter, ...rest) {
        guardAdapterInstance(llm, adapter);
        return original.call(this, providers, adapter, ...rest);
      });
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
          const preparedBound = name === 'prepareCall' ? resolveBoundTarget(llm, modelTargetOf(value) ?? captured?.target) : null;
          const data = check(value, captured, args[0], llm);
          const output = requestScope.run(data, () => original.call(this, value, ...args));
          if (name !== 'prepareCall') return wrapScopedIterable(data, output);
          const preparedRoute = preparedBound?.routeSnapshot ?? data.expectedRoute ?? null;
          const preparedRegistry = preparedBound?.adapterRoute?.knownRegistry ? llm.adapters : data.expectedAdapterRegistry ?? null;
          const preparedRegistration = preparedBound?.adapterRoute?.registration ?? data.expectedRegistration ?? null;
          const preparedAdapter = preparedBound?.adapterRoute?.adapter ?? data.expectedAdapter ?? null;
          const guardPrepared = prepared => {
            if (!prepared) return prepared;
            const preparedData = check(prepared.config, data, undefined, llm);
            if (typeof prepared.stream !== 'function') return prepared;
            const properties = Object.getOwnPropertyDescriptors(prepared);
            properties.stream = { configurable: true, value(options, ...rest) {
              // The registry object, registration and adapter must remain identical to prepareCall.
              if (preparedRegistry && llm?.adapters !== preparedRegistry) throw new OutboundBoundaryError();
              const liveTarget = modelTargetOf(options) ?? modelTargetOf(prepared.config) ?? preparedData.target;
              const extractionBinding = preparedData.extraction?.binding;
              const liveBound = extractionBinding && !(llm?.adapters instanceof Map)
                ? { routeSnapshot: routeSnapshotOf(liveTarget), adapterRoute: null, conflict: false }
                : resolveBoundTarget(llm, liveTarget);
              if (liveBound.conflict) throw new OutboundBoundaryError();
              if (preparedRoute && (!liveBound.routeSnapshot || !sameRoute(liveBound.routeSnapshot, preparedRoute))) {
                throw new OutboundBoundaryError();
              }
              if (preparedRegistration && liveBound.adapterRoute?.registration !== preparedRegistration) {
                throw new OutboundBoundaryError();
              }
              if (preparedAdapter && liveBound.adapterRoute?.adapter !== preparedAdapter) {
                throw new OutboundBoundaryError();
              }
              // A stream request may omit the already prepared route.
              const streamFallback = {
                ...preparedData,
                expectedRoute: preparedRoute ?? preparedData.expectedRoute,
                expectedAdapterRegistry: preparedRegistry ?? preparedData.expectedAdapterRegistry,
                expectedRegistration: preparedRegistration ?? preparedData.expectedRegistration,
                expectedAdapter: preparedAdapter ?? preparedData.expectedAdapter,
              };
              const streamData = check(options, streamFallback, options?.signal, llm);
              for (const sessionId of streamData.sessionIds.length ? streamData.sessionIds : [undefined]) {
                assertOutboundAllowed({ ...streamData, sessionId, target: preparedData.target });
              }
              const streamOut = requestScope.run(streamData, () => prepared.stream(options, ...rest));
              return wrapScopedIterable(streamData, streamOut);
            } };
            return Object.create(Object.getPrototypeOf(prepared), properties);
          };
          return typeof output?.then === 'function' ? output.then(guardPrepared) : guardPrepared(output);
        });
      }
      wrap('adapterStream', original => async function* (options, prepared) {
        const captured = requestScope.getStore();
        const assertLivePreparedRoute = () => {
          if (captured?.expectedAdapterRegistry && llm?.adapters !== captured.expectedAdapterRegistry) {
            throw new OutboundBoundaryError();
          }
          const liveTarget = modelTargetOf(options) ?? captured?.target;
          const extractionBinding = captured?.extraction?.binding;
          const liveBound = extractionBinding && !(llm?.adapters instanceof Map)
            ? { routeSnapshot: routeSnapshotOf(liveTarget), adapterRoute: null, conflict: false }
            : resolveBoundTarget(llm, liveTarget);
          if (liveBound.conflict) throw new OutboundBoundaryError();
          // Unknown or unresolvable adapters on a live LlmRuntime registry fail closed.
          if (llm?.adapters instanceof Map && !liveBound.routeSnapshot) {
            throw new OutboundBoundaryError();
          }
          if (captured?.expectedRoute && (!liveBound.routeSnapshot || !sameRoute(liveBound.routeSnapshot, captured.expectedRoute))) {
            throw new OutboundBoundaryError();
          }
          if (captured?.expectedRegistration && liveBound.adapterRoute?.registration !== captured.expectedRegistration) {
            throw new OutboundBoundaryError();
          }
          if (captured?.expectedAdapter && liveBound.adapterRoute?.adapter !== captured.expectedAdapter) {
            throw new OutboundBoundaryError();
          }
          if (prepared?.registration) {
            const provider = extractRouteHints(modelTargetOf(options) ?? captured?.target).provider;
            if (!(llm?.adapters instanceof Map) || llm.adapters.get(provider) !== prepared.registration) {
              throw new OutboundBoundaryError();
            }
          }
          if (liveBound.adapterRoute?.adapter) guardAdapterInstance(llm, liveBound.adapterRoute.adapter);
        };
        assertLivePreparedRoute();
        const data = check(options, captured, options?.signal, llm);
        const sharedFences = new Map();
        const releaseFences = [];
        const releaseAllFences = async () => {
          let firstError;
          while (releaseFences.length > 0) {
            const release = releaseFences.pop();
            try {
              await release();
            } catch (error) {
              firstError ??= error;
            }
          }
          if (firstError) throw firstError;
        };
        try {
          for (const verifier of [...beforeSendHooks]) {
            const release = await verifier({
              options,
              sessionIds: data.sessionIds,
              signal: data.signal,
              routeSnapshot: data.expectedRoute,
              target: data.target,
              sharedFences,
            });
            if (typeof release === 'function') releaseFences.push(release);
          }
          // Revalidate after asynchronous visibility checks and immediately before starting transport.
          assertLivePreparedRoute();
          const iter = requestScope.run(data, () => original.call(this, options, prepared));
          const iterator = iter?.[Symbol.asyncIterator]?.() ?? iter?.[Symbol.iterator]?.();
          if (!iterator) {
            await releaseAllFences();
            yield* iter;
            return;
          }
          let completed = false;
          try {
            // Keep the writer/visibility fences until transport has actually begun and yielded its first result.
            const first = await requestScope.run(data, () => iterator.next());
            await releaseAllFences();
            if (first.done) {
              completed = true;
              return;
            }
            yield first.value;
            while (true) {
              const next = await requestScope.run(data, () => iterator.next());
              if (next.done) {
                completed = true;
                break;
              }
              yield next.value;
            }
          } finally {
            try {
              if (!completed) await requestScope.run(data, () => iterator.return?.());
            } finally {
              await releaseAllFences();
            }
          }
        } finally {
          await releaseAllFences();
        }
      });
    });
    guardRegisteredAdapters(llm);
    const compLookup = resolveOptionalService(ctx, 'compaction');
    if (compLookup.status === 'unavailable') {
      throw compLookup.error ?? new Error('compaction service exists but cannot be injected');
    }
    if (compLookup.status === 'present') {
      guardService(compLookup.service, wrappedCompaction, wrap => {
        for (const [name, agentIndex] of compactionMethods) {
          wrap(name, original => function (...args) {
            if (requestScope.getStore()?.extraction) throw new OutboundBoundaryError();
            const agent = args[agentIndex];
            const sessionId = sessionIdOf({ agent }) ?? sessionIdOf(agent);
            return requestScope.run({ sessionId, purpose: 'compaction' }, () => original.apply(this, args));
          });
        }
      });
      if (!verifiedCompactionWrappers(compLookup.service)) {
        throw new Error('compaction service could not be wrapped');
      }
    }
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
          const incoming = bindings(payload, captured, payload?.signal);
          associate(payload, incoming);
          const hasCallerEndpoint = endpoints.some(key =>
            payload?.[key] != null || configFields.some(field => payload?.[field]?.[key] != null));
          if (incoming.extraction || hasCallerEndpoint) check(payload, captured, payload?.signal);
          return requestScope.run(incoming, async () => {
            const result = await next();
            const outgoing = check(result, { ...incoming, target: undefined }, payload?.signal);
            if (outgoing.target !== undefined) setSessionModel(outgoing.sessionId, outgoing.target);
            return result;
          });
        }));
        // Defense-in-depth route recheck at PiAiAdapter header preparation (before HTTP leaves).
        // Never treated as a replacement for blocking transport wrappers in ensureServicesGuarded().
        keep(ctx.on('llm-pi-ai/request-headers', (request, headers, next) => {
          const captured = requestScope.getStore();
          const actual = routeSnapshotOf(request);
          const llm = currentHostLlm();
          const guardedLlm = !!verifiedWrappers(llm);
          if (guardedLlm && (!captured || !actual)) {
            throw new OutboundBoundaryError();
          }
          if (captured?.expectedRoute && (!actual || !sameRoute(actual, captured.expectedRoute))) {
            throw new OutboundBoundaryError();
          }
          if (llm?.adapters instanceof Map && request?.provider) {
            const liveBound = resolveBoundTarget(llm, { provider: request.provider, model: request.model });
            if (liveBound.conflict || !liveBound.routeSnapshot || !sameRoute(actual, liveBound.routeSnapshot)) {
              throw new OutboundBoundaryError();
            }
            if (captured?.expectedAdapter && liveBound.adapterRoute?.adapter !== captured.expectedAdapter) {
              throw new OutboundBoundaryError();
            }
            if (captured?.expectedRegistration && liveBound.adapterRoute?.registration !== captured.expectedRegistration) {
              throw new OutboundBoundaryError();
            }
          }
          const sessionIds = [...new Set([request?.sessionId, ...(captured?.sessionIds ?? [])].filter(validSession))];
          if (captured?.sessionIds?.length && request?.sessionId && !captured.sessionIds.includes(request.sessionId)) {
            throw new OutboundBoundaryError();
          }
          const target = isObject(request)
            ? { provider: request.provider, model: request.model, baseURL: request.baseURL }
            : request;
          for (const sessionId of sessionIds.length ? sessionIds : [undefined]) {
            assertOutboundAllowed({ sessionId, target, purpose: request?.purpose ?? captured?.purpose });
          }
          return next();
        }));
        keep(ctx.on('llm/adapters-updated', () => {
          const llm = currentHostLlm();
          if (llm) guardRegisteredAdapters(llm);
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
    canInjectForSession, assertOutboundAllowed, assertTrustedExtraction, dispatchTrustedExtraction,
    ensureServicesGuarded, installHooks, resolveTarget, resolveTrustedRoute, associateSignal,
    registerBeforeSend,
  };
}
