/**
 * M2.1 DeepSeek Harness Host Adapter for CharacterCore (S3).
 *
 * Keeps all DSH lifecycle, Cordis DI, sessionQuery, systemPrompt.context, and
 * outbound-guard wiring inside this adapter layer so `packages/character-core/`
 * remains 100% independent of DSH internals.
 */

import { createHash } from 'node:crypto';
import { isAbsolute, join } from 'node:path';
import {
  CharacterCore,
  calendarDay,
  estimateTokens,
  makeEvidence,
  sanitizeMemoryText,
} from '../../character-core/src/index.js';
import { isTrivialGreeting } from '../../character-core/src/extractor-validator.js';
import { redactSecrets } from '../../memory-engine/src/security.js';
import {
  OutboundBoundaryError,
  modelTargetOf,
  sessionIdOf,
  sessionStartInfo,
} from './inference-guard.js';
import { syncL1ToCharacter } from './l1-character-sync.js';
import {
  buildCharacterTurnFromL0,
  normalizeWorkspaceId,
  sliceCodePoints,
} from './message-provenance.js';
import { plainMessageText } from './session-evidence.js';
import { roleBirthOptions } from './role-birth.js';
import { recentAssistantQuote, explicitAssistantAffect } from './role-conversation.js';
import { createRoleWorkspacePreflight } from './role-workspace-preflight.js';
import { createRoleProjectMembership } from './role-project-membership.js';
import { makeRoleReflectionTool, reflectionCandidates, verifiedReflectionModel } from './role-reflection.js';

export const CHARACTER_CONTEXT_NAME = 'dsh-character-context';
const DEFAULT_DIARY_TOKEN_BUDGET = 140;
const DEFAULT_TOTAL_TOKEN_BUDGET = 1024;
const POSITIVE_INT = value => Number.isSafeInteger(value) && value > 0;

export class CharacterRetractedError extends Error {
  constructor(message, { reason = 'retracted-before-send', retractedEventIds = [], changedDays = [] } = {}) {
    super(message);
    this.name = 'CharacterRetractedError';
    this.code = 'CHARACTER_RETRACTED_BEFORE_SEND';
    this.status = 409;
    this.reason = reason;
    this.retractedEventIds = retractedEventIds;
    this.changedDays = changedDays;
  }
}

function lookupService(ctx, name) {
  if (!ctx) return undefined;
  try {
    if (typeof ctx.get === 'function') {
      const value = ctx.get(name);
      if (value !== undefined && value !== null) return value;
    }
  } catch {
    // Fall through to property lookup.
  }
  try {
    return ctx[name];
  } catch {
    return undefined;
  }
}

function extractSafeQuery(messages) {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (msg?.role !== 'user' || msg?.source?.kind !== 'user') continue;
    const text = plainMessageText(msg);
    if (text) return sanitizeMemoryText(text, 240);
  }
  return '';
}

function renderDiarySummary(diaries, maxTokens = DEFAULT_DIARY_TOKEN_BUDGET) {
  if (!Array.isArray(diaries) || diaries.length === 0) return { text: '', included: [] };
  const lines = [];
  const included = [];
  for (const diary of diaries) {
    const parts = [];
    if (diary.recorded_experiences?.length) {
      const titles = diary.recorded_experiences.slice(0, 3).map(item => {
        const label = item.kind === 'subjective' ? 'subjective' : item.kind === 'inferred' ? 'inferred' : 'recorded account';
        return `[${label}] ${sanitizeMemoryText(item.title, 48)}`;
      }).join('; ');
      parts.push(`Experiences [${diary.day}]: ${titles}`);
    }
    if (diary.simulated_feelings?.length) {
      const feelings = diary.simulated_feelings.slice(0, 2)
        .flatMap(item => item.labels ?? [])
        .map(label => sanitizeMemoryText(label, 16))
        .filter(Boolean);
      if (feelings.length) parts.push(`Subjective feelings [${diary.day}]: ${[...new Set(feelings)].join(', ')}`);
    }
    if (diary.inferences?.length) {
      const topics = diary.inferences.slice(0, 2).map(item => sanitizeMemoryText(item.topic, 32)).join(', ');
      parts.push(`Inferred interests [${diary.day}]: ${topics}`);
    }
    if (diary.plans?.length) {
      const plans = diary.plans.slice(0, 2).map(item => sanitizeMemoryText(item.topic, 32)).join(', ');
      parts.push(`Unconfirmed plans [${diary.day}]: ${plans}`);
    }
    if (!parts.length) continue;
    const candidateLines = [...lines, ...parts];
    const wrapped = `<character_diary_summary version="1" data_only="true">\n${candidateLines.join('\n')}\n</character_diary_summary>`;
    if (estimateTokens(wrapped) > maxTokens) break;
    lines.push(...parts);
    included.push({ day: diary.day, revision: diary.revision });
  }
  if (!lines.length) return { text: '', included: [] };
  return {
    text: `<character_diary_summary version="1" data_only="true">\n${lines.join('\n')}\n</character_diary_summary>`,
    included,
  };
}

function makeTurnIdempotencyKey(sessionId, turnNumber, eventSeq) {
  const digest = createHash('sha256').update(`${sessionId}\0${turnNumber}\0${eventSeq}`, 'utf8').digest('hex').slice(0, 24);
  return `dsh-turn-${turnNumber}-${eventSeq}-${digest}`;
}

export function createCharacterHostAdapter({
  ctx,
  securityContext,
  characterDir,
  characterOptions = {},
  requireExplicitBirth = false,
  activationRequired = false,
  workspaceEnabled = false,
  dailyDiaryEnabled = false,
  timeZone,
  registerWorkspaceReader = null,
  getWorkspaceRegistry = null,
  getLiveSession = null,
  getSessionController: getSessionControllerOption = null,
  getUiWorkspace: getUiWorkspaceOption = null,
  evaluationProvider = null,
  l1SyncSource = null,
  ledgerRoot = null,
  gitCommand,
  defaultWorkspaceId = 'default',
  maxTotalTokens = DEFAULT_TOTAL_TOKEN_BUDGET,
  now = () => new Date(),
  onEvent = null,
} = {}) {
  if (!ctx) throw new Error('DSH plugin context is required');
  if (!securityContext?.inferenceGuard) throw new Error('dshMemorySecurity context is required');
  // Trusted programmatic fixture injection only. No real model, endpoint or
  // automatic outbound inference is configured through this adapter.
  if (evaluationProvider !== null && (evaluationProvider.kind !== 'fixture' ||
      typeof evaluationProvider.extract !== 'function')) {
    throw new Error('host evaluation requires explicit fixture Provider');
  }

  const {
    inferenceGuard,
    getSettings = () => ({ enabled: true, inferencePolicy: 'local-only' }),
    servicesGuarded = () => true,
    getTurnSignalBinding = () => null,
    getReflectionPromptSources = () => null,
    registerRoleReflectionTool = () => null,
    turnContextRegistry,
    getL1SyncSource = () => null,
    emitTrace = () => {},
  } = securityContext;

  const requiresNativeBinding = workspaceEnabled && requireExplicitBirth;
  if (workspaceEnabled && timeZone !== undefined) calendarDay(new Date().toISOString(), timeZone); // validate explicit config
  const resolvedDataDir = characterDir
    ?? (l1SyncSource?.dataDir ? join(l1SyncSource.dataDir, 'character-core') : null);
  if (typeof resolvedDataDir !== 'string' || resolvedDataDir.trim() === '') {
    throw new Error('characterDir is required');
  }

  let core = null;
  let opening = null;
  let closed = false;
  let disposed = false;
  let evaluationStarted = false;
  let workspaceRegistered = false;
  let calendarTick = null;
  let identity = null;
  let workspaceBindingSnapshot = null;
  let runtimeActive = !activationRequired;
  let lastL1Sync = { ok: false, status: 'unverifiable', head: null, changed: false, applied: 0, reason: 'not-synced' };
  let lastContextState = { registered: false, calls: 0, injected: 0, chars: 0, lastError: null };

  const sessions = new Map();
  const normalSessionGrants = new Map();
  const preparedBySignal = new WeakMap();
  const dispatchedBySignal = new WeakMap();
  const dispatchedBySession = new Map();
  const stagedReflections = new Map();
  const reflectionToolKey = (sessionId, turn) => JSON.stringify([sessionId, turn]);
  let reflectionToolRegistered = false;
  const pendingWrites = new Set();
  const pendingTurnsByWorkspace = new Map();
  let evaluationTail = Promise.resolve();
  const evaluationAbort = new AbortController();
  const disposers = [];

  const emit = (kind, fields = {}) => {
    try { emitTrace(kind, fields); } catch {}
    try { onEvent?.(kind, fields); } catch {}
  };

  const keep = off => {
    if (typeof off === 'function') disposers.push(off);
    else if (typeof off?.dispose === 'function') disposers.push(() => off.dispose());
  };

  const workspaceRegistry = () => {
    try { return typeof getWorkspaceRegistry === 'function' ? getWorkspaceRegistry() : null; }
    catch { return null; }
  };
  const liveSession = id => {
    try { return typeof getLiveSession === 'function' ? getLiveSession(id) : lookupService(ctx,'sessions')?.get?.(id) ?? null; }
    catch { return null; }
  };
  const bindingAuthority = binding => binding?.state === 'bound' ? Object.freeze({
    state:'bound',character_id:binding.character_id,
    native_workspace_id:binding.native_workspace_id,revision:binding.revision,
  }) : null;
  const workspacePreflight = createRoleWorkspacePreflight({
    readScope:() => workspaceBindingSnapshot
      ? workspaceBindingSnapshot.state === 'bound'
        ? {mode:'bound',characterId:workspaceBindingSnapshot.character_id,
          workspaceId:workspaceBindingSnapshot.native_workspace_id,epoch:workspaceBindingSnapshot.revision}
        : {mode:'legacy-unbound'}
      : null,
    getWorkspaceRegistry:workspaceRegistry,
    getLiveSession:liveSession,
  });
  const roleProjectMembership = createRoleProjectMembership({
    getWorkspaceRegistry:workspaceRegistry,
    getLiveSession:liveSession,
    getNormalSessionGrant:id=>normalSessionGrants.get(id) ?? null,
  });

  async function listAvailableWorkspaces() {
    const registry = workspaceRegistry();
    if (!registry || typeof registry.list !== 'function' ||
      typeof registry.get !== 'function' || typeof registry.resolveByPath !== 'function') {
      return {available:false,items:[]};
    }
    let listed;
    try { listed = registry.list(); } catch { return {available:false,items:[]}; }
    if (!Array.isArray(listed)) return {available:false,items:[]};
    const items=[];
    for (const candidate of listed.slice(0,100)) {
      const id=candidate?.id, path=candidate?.path;
      if (typeof id!=='string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(id) ||
        typeof path!=='string' || !isAbsolute(path) || typeof candidate.status!=='function') continue;
      try {
        if (await candidate.status() !== 'ok') continue;
        const resolved=await registry.resolveByPath(path);
        const registered=registry.get(id);
        if (!resolved || !registered || registered!==candidate || resolved.id!==id || registered.id!==id ||
          resolved.path!==path || registered.path!==path) continue;
        const label=sanitizeMemoryText(candidate.title ?? candidate.name ?? '',64) || ('项目 '+id.slice(0,4));
        items.push({id,label});
      } catch {}
    }
    return {available:true,items};
  }

  async function workspaceBindingView(binding) {
    if (binding?.state !== 'bound') return {state:'unbound',revision:binding?.revision ?? 0,available:false,label:null};
    const registry=workspaceRegistry();
    try {
      const workspace=registry?.get?.(binding.native_workspace_id);
      const available=await roleProjectMembership({authority:bindingAuthority(binding),kind:'workspace'});
      if (!available || !workspace || workspace.id!==binding.native_workspace_id) {
        return {state:'bound',revision:binding.revision,available:false,label:null};
      }
      const label=sanitizeMemoryText(workspace.title ?? workspace.name ?? '',64) || ('项目 '+workspace.id.slice(0,4));
      return {state:'bound',revision:binding.revision,available:true,label};
    } catch {
      return {state:'bound',revision:binding.revision,available:false,label:null};
    }
  }

  function restoreWorkspaceSessionGrants(binding) {
    if (binding?.state !== 'bound') {
      normalSessionGrants.clear();
      return;
    }
    const authority=bindingAuthority(binding);
    const allowed=new Set((binding.session_grants ?? []).map(item=>item.session_id));
    for (const id of normalSessionGrants.keys()) if (!allowed.has(id)) normalSessionGrants.delete(id);
    for (const item of binding.session_grants ?? []) {
      const live=liveSession(item.session_id);
      if (!live) { normalSessionGrants.delete(item.session_id); continue; }
      const current=normalSessionGrants.get(item.session_id);
      if (current?.session===live && current.authority?.revision===authority.revision &&
        current.authority?.native_workspace_id===authority.native_workspace_id) continue;
      normalSessionGrants.set(item.session_id,Object.freeze({
        authority:Object.freeze({...authority}),session:live,
      }));
    }
  }

  async function refreshWorkspaceBinding(openedCore) {
    const binding=await openedCore.readWorkspaceBinding();
    workspaceBindingSnapshot=binding;
    restoreWorkspaceSessionGrants(binding);
    return binding;
  }

  function resolveL1Source() {
    if (l1SyncSource) return l1SyncSource;
    if (ledgerRoot) return { ledgerRoot };
    try {
      return getL1SyncSource();
    } catch {
      return null;
    }
  }

  async function ensureOpen({ existingOnly = false, birthOptions = null } = {}) {
    if (closed) throw new Error('character host adapter is closed');
    if (!core) {
      if (!opening) {
        opening = (async () => {
          const opened = await CharacterCore.open(resolvedDataDir, {
            ...characterOptions, ...(birthOptions ? {...birthOptions,requireNew:true,requireExisting:false} :
              (existingOnly || requireExplicitBirth || activationRequired ? {requireExisting:true} : {})),
          });
          identity = await opened.identity();
          workspaceBindingSnapshot = await opened.readWorkspaceBinding();
          restoreWorkspaceSessionGrants(workspaceBindingSnapshot);
          if (activationRequired) runtimeActive = await opened.runtimeActivated();
          const snapshotWorkspaceId=workspaceBindingSnapshot.state==='bound'
            ? workspaceBindingSnapshot.workspace_id : normalizeWorkspaceId(defaultWorkspaceId);
          await opened.loadSnapshot({ workspaceId:snapshotWorkspaceId, routeView:'local', now:now().toISOString() }).catch(() => {});
          core = opened;
          emit('character:opened', { characterId: identity.character_id, bornName: identity.born_name });
          return opened;
        })().finally(() => { opening = null; });
      }
      await opening;
    }
    if (closed) throw new Error('character host adapter is closed');
    // A UI GET or a local calendar tick does not admit queued model/evaluation work.
    if (runtimeActive && !existingOnly && !birthOptions && !evaluationStarted) {
      evaluationStarted = true;
      scheduleEvaluation(core);
    }
    return core;
  }

  async function syncL1({ ensureL1Open = true, existingOnly = false } = {}) {
    const openedCore = await ensureOpen({existingOnly});
    const source = resolveL1Source();
    if (!source?.ledgerRoot) {
      lastL1Sync = await syncL1ToCharacter({
        characterCore: openedCore,
        ledgerRoot: '',
        gitCommand,
        now,
      });
      return lastL1Sync;
    }
    if (ensureL1Open && typeof source.open === 'function') {
      try {
        await source.open();
      } catch (error) {
        lastL1Sync = await syncL1ToCharacter({
          characterCore: openedCore,
          ledgerRoot: '',
          gitCommand,
          now,
        });
        lastL1Sync.reason = 'l1-open-failed';
        lastL1Sync.error = redactSecrets(String(error?.message ?? error));
        emit('character:l1-sync', { ok: false, status: 'unverifiable', reason: lastL1Sync.reason });
        return lastL1Sync;
      }
    }
    lastL1Sync = await syncL1ToCharacter({
      characterCore: openedCore,
      ledgerRoot: source.ledgerRoot,
      gitCommand,
      now,
    });
    emit('character:l1-sync', {
      ok: lastL1Sync.ok,
      status: lastL1Sync.status,
      head: lastL1Sync.head,
      changed: lastL1Sync.changed,
      applied: lastL1Sync.applied,
      reason: lastL1Sync.reason,
    });
    return lastL1Sync;
  }

  function trackSession(payload) {
    const session = payload?.session ?? payload?.agent?.session ?? payload;
    const sessionId = sessionIdOf(payload) ?? session?.id;
    if (typeof sessionId !== 'string' || !sessionId) return null;
    const header = session?.header ?? payload?.header ?? {};
    const startInfo = sessionStartInfo(payload);
    const existing = sessions.get(sessionId);
    if (existing?.disposed) return existing;
    const record = existing ?? {
      id: sessionId,
      origin: header.origin ?? session?.origin ?? null,
      inheritedEventCount: startInfo.inheritedEventCount ?? 0,
      workspaceId: normalizeWorkspaceId(
        payload?.workspaceId ?? payload?.agent?.workspaceId ?? header.workspaceId ?? header.cwd ?? session?.cwd,
        defaultWorkspaceId,
      ),
      disposed: false,
      liveSession: session?.append ? session : null,
      recordedTurns: new Set(),
    };
    if (header.origin !== undefined) record.origin = header.origin;
    if (Number.isInteger(startInfo.inheritedEventCount)) record.inheritedEventCount = startInfo.inheritedEventCount;
    if (session && typeof session.snapshotEvents === 'function') record.liveSession = session;
    sessions.set(sessionId, record);
    return record;
  }

  function clearSessionDispatch(sessionId, turn) {
    const current = dispatchedBySession.get(sessionId);
    if (current && (turn === undefined || current.turn === turn)) {
      dispatchedBySession.delete(sessionId);
    }
  }

  function markSessionDisposed(payload) {
    const sessionId = sessionIdOf(payload) ?? payload?.id ?? payload?.session?.id;
    if (typeof sessionId !== 'string' || !sessionId) return;
    const bindingAtDispose=workspaceBindingSnapshot;
    normalSessionGrants.delete(sessionId);
    const record = sessions.get(sessionId) ?? { id: sessionId, recordedTurns: new Set() };
    record.disposed = true;
    record.liveSession = null;
    sessions.set(sessionId, record);
    dispatchedBySession.delete(sessionId);
    for (const [key, value] of stagedReflections) if (value.sessionId === sessionId) stagedReflections.delete(key);
    if (requiresNativeBinding && bindingAtDispose?.state==='bound' &&
        bindingAtDispose.session_grants?.some(grant=>grant.session_id===sessionId && grant.binding_revision===bindingAtDispose.revision)) {
      scheduleWrite(async()=>{
        try {
          const opened=await ensureOpen({existingOnly:true});
          const latest=await refreshWorkspaceBinding(opened);
          if (latest.state==='bound' && latest.revision===bindingAtDispose.revision &&
              latest.session_grants?.some(grant=>grant.session_id===sessionId && grant.binding_revision===latest.revision)) {
            workspaceBindingSnapshot=await opened.revokeWorkspaceSession({sessionId,expectedRevision:latest.revision});
            restoreWorkspaceSessionGrants(workspaceBindingSnapshot);
          }
        } catch { /* Session disposal may race host shutdown or an owner unbind. */ }
      });
    }
  }

  async function loadL0Snapshot(sessionId) {
    const sessionQuery = lookupService(ctx, 'sessionQuery');
    if (typeof sessionQuery?.readSession === 'function') {
      return sessionQuery.readSession(sessionId);
    }
    if (typeof sessionQuery?.listEvents === 'function') {
      const listed = await sessionQuery.listEvents(sessionId);
      const events = [];
      let header = null;
      let inheritedEventCount = 0;
      for (const item of listed) {
        if (typeof sessionQuery.readEvent === 'function') {
          const read = await sessionQuery.readEvent({ sessionId, seq: item.seq });
          if (read?.session) header ??= read.session;
          if (Number.isInteger(read?.inheritedEventCount)) inheritedEventCount = read.inheritedEventCount;
          if (read?.target) events.push(read.target);
        } else {
          events.push(item);
        }
      }
      const meta = sessions.get(sessionId);
      return {
        session: header ?? { id: sessionId, origin: meta?.origin ?? null },
        inheritedEventCount: inheritedEventCount || (meta?.inheritedEventCount ?? 0),
        events,
      };
    }
    const sessionsSvc = lookupService(ctx, 'sessions');
    const live = sessionsSvc?.get?.(sessionId) ?? sessions.get(sessionId)?.liveSession;
    if (live && typeof live.snapshotEvents === 'function') {
      return {
        session: structuredClone(live.header ?? { id: sessionId, origin: live.origin ?? null }),
        inheritedEventCount: live.inheritedEventCount ?? 0,
        events: live.snapshotEvents(0),
      };
    }
    return null;
  }

  function captureEnabled() {
    try {
      return !closed && getSettings()?.enabled === true;
    } catch {
      return false;
    }
  }

  function reflectionAuthorized(visibility) {
    try {
      const policy = getSettings();
      return !closed && runtimeActive && !evaluationProvider && policy.enabled === true && policy.roleReflection === true &&
        servicesGuarded() && (visibility !== 'cloud' || policy.inferencePolicy === 'active-model');
    } catch { return false; }
  }

  function stageReflection(args, exec) {
    const sessionId = sessionIdOf(exec), prepared = dispatchedBySession.get(sessionId);
    const route = prepared?.reflectionRoute;
    const callId = exec?.callId ?? exec?.toolCallId;
    if (!route || !prepared.reflectionEnabled || typeof callId !== 'string' || !callId || exec?.signal?.aborted ||
        prepared.signal.aborted || !reflectionAuthorized(route.visibility) || sessions.get(sessionId)?.disposed) return { ok:false, code:'REFLECTION_NOT_AUTHORIZED' };
    const binding = getTurnSignalBinding(prepared.signal);
    if (!binding || binding.sessionId !== sessionId || binding.turn !== prepared.turn ||
        (POSITIVE_INT(exec?.turn) && exec.turn !== prepared.turn) || (POSITIVE_INT(exec?.agent?.turn) && exec.agent.turn !== prepared.turn)) return {ok:false,code:'NO_TURN_CONTEXT'};
    try { turnContextRegistry.promptObservation({ ...exec, sessionId, turn:prepared.turn }); }
    catch { return {ok:false,code:'NO_TURN_CONTEXT'}; }
    const key = reflectionToolKey(sessionId, prepared.turn);
    if (stagedReflections.has(key)) return {ok:false,code:'REFLECTION_ALREADY_STAGED'};
    if (stagedReflections.size >= 128) return {ok:false,code:'REFLECTION_BUSY'};
    stagedReflections.set(key,{sessionId, turn:prepared.turn, args:structuredClone(args), route, workspaceId:prepared.workspaceId});
    return {ok:true};
  }

  async function recordCompletedTurn(sessionId, turnNumber, { sensitivity = 'normal', domain = 'mixed', reflection = null } = {}) {
    if (closed || typeof sessionId !== 'string' || !POSITIVE_INT(turnNumber)) {
      return { recorded: false, reason: 'adapter-closed-or-invalid-turn' };
    }
    const pause = { recorded: false, reason: 'memory-disabled' };
    if (!captureEnabled()) return pause;
    if (activationRequired && !runtimeActive) {
      try { await ensureOpen({existingOnly:true}); }
      catch (error) { if(error?.code==='ENOENT')return {recorded:false,reason:'role-not-created'};throw error; }
      if (!runtimeActive) return {recorded:false,reason:'role-not-activated'};
    }
    const sessionMeta = sessions.get(sessionId);
    if (sessionMeta?.origin === 'subagent') {
      emit('character:turn-skipped', { sessionId, turn: turnNumber, reason: 'subagent-session' });
      return { recorded: false, reason: 'subagent-session' };
    }
    if (sessionMeta?.recordedTurns?.has(turnNumber)) {
      return { recorded: false, reason: 'already-recorded' };
    }

    let openedCore;
    try { openedCore = await ensureOpen(); } catch (error) {
      if (requireExplicitBirth && error?.code === 'ENOENT') return {recorded:false,reason:'role-not-created'};
      throw error;
    }
    if (!captureEnabled()) return pause;
    let binding=null;
    if (requiresNativeBinding) {
      binding=await refreshWorkspaceBinding(openedCore);
      if (binding.state!=='bound') return {recorded:false,reason:'workspace-unbound'};
      const authorized=await roleProjectMembership({authority:bindingAuthority(binding),kind:'session',sessionId});
      if (!authorized) return {recorded:false,reason:'workspace-session-not-authorized'};
    }

    // Do not read L0 until the current role/project/session boundary is verified.
    const snapshot = await loadL0Snapshot(sessionId);
    if (!captureEnabled()) return pause;
    if (!snapshot) {
      emit('character:turn-skipped', { sessionId, turn: turnNumber, reason: 'l0-snapshot-unavailable' });
      return { recorded: false, reason: 'l0-snapshot-unavailable' };
    }

    const built = buildCharacterTurnFromL0({
      session: snapshot.session,
      events: snapshot.events,
      turnNumber,
      inheritedEventCount: snapshot.inheritedEventCount ?? sessionMeta?.inheritedEventCount ?? 0,
      workspaceId: binding?.state==='bound' ? binding.workspace_id :
        sessionMeta?.workspaceId ?? snapshot.session?.workspaceId ?? snapshot.session?.cwd ?? defaultWorkspaceId,
      sensitivity,
      domain,
      minOccurredAt: identity?.born_at ?? null,
    });

    if (!built.admitted) {
      emit('character:turn-skipped', { sessionId, turn: turnNumber, reason: built.reason });
      return { recorded: false, reason: built.reason, classifications: built.classifications };
    }

    if (isTrivialGreeting(built.turn)) {
      if (sessionMeta) sessionMeta.recordedTurns.add(turnNumber);
      emit('character:turn-skipped', { sessionId, turn: turnNumber, reason: 'trivial-greeting' });
      return { recorded: false, reason: 'trivial-greeting' };
    }
    const primary = built.primaryUser;
    const evidence = [makeEvidence(primary.message, primary.quoteSpan)];
    const title = sliceCodePoints(primary.message.text, 100);
    const summary = sliceCodePoints(primary.message.text, 240);
    const idempotencyKey = makeTurnIdempotencyKey(sessionId, turnNumber, primary.eventSeq);
    const shouldEvaluate = evaluationProvider && built.turn.sensitivity === 'normal';
    let evaluationQueued = false;
    if (shouldEvaluate) {
      try {
        await openedCore.queueCompleted(built.turn, 'host-eval@1', { anchorOwnerKey: idempotencyKey });
        evaluationQueued = true;
      } catch {
        emit('character:evaluation-queue-error', { sessionId, turn: turnNumber });
      }
    }
    if (!captureEnabled()) return pause;
    if (requiresNativeBinding) {
      const latest=await refreshWorkspaceBinding(openedCore);
      if (latest.state!=='bound' || latest.revision!==binding?.revision ||
          !await roleProjectMembership({authority:bindingAuthority(latest),kind:'session',sessionId})) {
        return {recorded:false,reason:'workspace-session-authorization-changed'};
      }
      binding=latest;
    }
    const eventId = await openedCore.appendOwnerEvent(
      built.turn,
      {
        type: 'episode',
        payload: {
          title,
          summary,
          significance_tier: 3,
          tags: [],
        },
        source_kind: 'user_stated',
        evidence,
        depends_on: [],
        derived_from: [],
        resolves: [],
        facts: [],
      },
      idempotencyKey,
    );

    if (evaluationQueued) scheduleEvaluation(openedCore);
    let reflected = false;
    if (reflection && reflectionAuthorized(reflection.route.visibility) && built.turn.sensitivity === 'normal' &&
        reflection.workspaceId === built.turn.workspace_id && verifiedReflectionModel(snapshot.events, built, reflection.route)) {
      try {
        const candidates = reflectionCandidates(reflection.args, built.turn, eventId, reflection.route.eventIds);
        if (candidates.length) {
          const result = await openedCore.ingestHostModelEvaluation(built.turn,eventId,candidates,{
            provider:reflection.route.provider,model:reflection.route.model,prompt_version:'role-tool@1',calibration_version:null,
          },{reflection:{visibility:reflection.route.visibility,eventIds:reflection.route.eventIds,memoryIds:reflection.route.memoryIds},
            authorize:()=>reflectionAuthorized(reflection.route.visibility)});
          reflected = result.status === 'done' && result.event_ids.length > 0;
          emit('character:reflection-completed',{sessionId,turn:turnNumber,eventCount:result.event_ids.length});
        }
      } catch { emit('character:reflection-rejected',{sessionId,turn:turnNumber}); }
    }
    // Reuse verified L0 assistant messages, not a model fixture or a separate
    // transcript store. The reply excerpt is local-only by default; the
    // narrow affect record contains only the explicit first-person phrase.
    let derivativesDone=true;
    const reply=recentAssistantQuote(built.turn);
    if(reply&&captureEnabled()&&built.turn.sensitivity!=='private'){
      try{
        await openedCore.appendOwnerEvent({...built.turn,sensitivity:'local_only'},{
          type:'conversation_exchange',payload:{episode_id:eventId,user_excerpt:evidence[0].quote,assistant_excerpt:reply.evidence.quote},
          source_kind:'observed',evidence:[...evidence,reply.evidence],depends_on:[eventId],derived_from:[],resolves:[],facts:[],
        },idempotencyKey+'-exchange');
      }catch{derivativesDone=false;emit('character:exchange-write-error',{sessionId,turn:turnNumber});}
      if(!evaluationProvider&&!reflected&&captureEnabled()){
        const affect=explicitAssistantAffect(reply);
        if(affect){
          try{
            await openedCore.appendOwnerEvent(built.turn,{
              type:'appraisal',payload:{episode_id:eventId,emotions:[affect.emotion]},source_kind:'subjective',
              evidence:[...evidence,affect.evidence],depends_on:[eventId],derived_from:[],resolves:[],facts:[],
            },idempotencyKey+'-expressed-affect');
          }catch{emit('character:expressed-affect-rejected',{sessionId,turn:turnNumber});}
        }
      }
    }

    // Diary markers are local-only and never authorize autonomous activity.
    // Keep the durable episode outcome separate from diary write failures.
    if (captureEnabled() && built.turn.sensitivity !== 'private') {
      let day;
      try {
        const stamp = now().toISOString(), turnAt = built.turn.occurred_at;
        let sealed;
        if (workspaceRegistered) {
          const result = await openedCore.reconcileDailyDiary(built.turn.workspace_id,
            { timeZone, now:stamp, turnAt, authorize:captureEnabled });
          day = result.day;
          sealed = result.authorized;
        } else {
          // The legacy sandbox writer is explicitly UTC, independent of a workbench.
          const utcDay = calendarDay(turnAt, 'UTC');
          if (utcDay <= calendarDay(stamp, 'UTC')) {
            day = utcDay;
            ({sealed} = await openedCore.writeDailyDiary(built.turn.workspace_id, day));
          }
        }
        if (day !== undefined) emit('character:diary-sealed', { sessionId, turn: turnNumber, day, sealed });
      } catch (error) {
        // A subsequent eligible turn on this day or a trusted diary retry can
        // seal it. Do not pretend the episode was not committed.
        emit('character:diary-seal-error', { sessionId, turn: turnNumber, day,
          error: redactSecrets(String(error?.message ?? error)) });
      }
    }
    // A queue persistence failure does not erase the base episode or its diary;
    // do not mark the turn as handled in memory, so a repeated event can retry.
    if (sessionMeta && derivativesDone && (!shouldEvaluate || evaluationQueued)) sessionMeta.recordedTurns.add(turnNumber);
    emit('character:turn-recorded', {
      sessionId,
      turn: turnNumber,
      eventId,
      eventSeq: primary.eventSeq,
      workspaceId: built.turn.workspace_id,
    });
    return {
      recorded: true,
      eventId,
      eventSeq: primary.eventSeq,
      sessionId,
      turn: turnNumber,
      workspaceId: built.turn.workspace_id,
      ...(shouldEvaluate ? { evaluationQueued } : {}),
    };
  }

  function scheduleEvaluation(openedCore) {
    if (!runtimeActive || !evaluationProvider || !captureEnabled()) return evaluationTail;
    evaluationTail = evaluationTail.then(async () => {
      if (!captureEnabled()) return;
      try {
        const result = await openedCore.drainHostEvaluations(evaluationProvider, { signal: evaluationAbort.signal });
        emit('character:evaluation-drained', { failed: result.failed, taskCount: result.tasks.length });
      } catch {
        emit('character:evaluation-drain-error');
      }
    });
    return evaluationTail;
  }

  function scheduleWrite(promiseFactory) {
    const task = Promise.resolve().then(promiseFactory).catch(error => {
      lastContextState.lastError = redactSecrets(String(error?.message ?? error));
      emit('character:write-error', { error: lastContextState.lastError });
    }).finally(() => {
      pendingWrites.delete(task);
    });
    pendingWrites.add(task);
    return task;
  }

  // Register completed turns synchronously before yielding to the L0 reader.
  // Join only already pending work in the current workspace.
  function scheduleTurnWrite(session, sessionId, turnNumber, reflection = null) {
    const meta = trackSession(session);
    const workspaceId = requiresNativeBinding && workspaceBindingSnapshot?.state==='bound'
      ? workspaceBindingSnapshot.workspace_id : normalizeWorkspaceId(meta?.workspaceId,defaultWorkspaceId);
    const pending = pendingTurnsByWorkspace.get(workspaceId) ?? new Set();
    pendingTurnsByWorkspace.set(workspaceId,pending);
    const task = scheduleWrite(()=>recordCompletedTurn(sessionId,turnNumber,{reflection}));
    pending.add(task);
    void task.then(()=>{
      pending.delete(task);
      if (!pending.size && pendingTurnsByWorkspace.get(workspaceId)===pending) pendingTurnsByWorkspace.delete(workspaceId);
    });
    return task;
  }

  async function awaitPriorTurnWrites(workspaceId, signal) {
    const writes = [...(pendingTurnsByWorkspace.get(workspaceId) ?? [])];
    if (!writes.length || signal.aborted) return;
    let cancel,timer;
    const aborted = new Promise(resolve=>{
      cancel=resolve;
      signal.addEventListener('abort',cancel,{once:true});
      if(signal.aborted)cancel();
    });
    // A failed or stuck L0 reader must not freeze the primary chat.
    const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve('timeout'),3000);});
    try {
      const outcome=await Promise.race([Promise.allSettled(writes),aborted,deadline]);
      if(outcome==='timeout')emit('character:continuity-wait-timeout',{workspaceId});
    } finally { clearTimeout(timer);signal.removeEventListener('abort',cancel); }
  }

  async function prepareContextForPreStep(payload) {
    if (closed) return null;
    const policy = getSettings();
    const guarded = servicesGuarded();
    if (policy.enabled === false) return null;
    if (!guarded && policy.inferencePolicy === 'local-only') return null;

    const sessionId = sessionIdOf(payload);
    const turn = POSITIVE_INT(payload?.turn) ? payload.turn : POSITIVE_INT(payload?.agent?.turn) ? payload.agent.turn : undefined;
    const signal = payload?.signal instanceof AbortSignal ? payload.signal : undefined;
    if (!sessionId || !POSITIVE_INT(turn) || !signal || signal.aborted) return null;

    const sessionMeta = trackSession(payload);
    if (!sessionMeta || sessionMeta.disposed || sessionMeta.origin === 'subagent') return null;

    const rawTarget = modelTargetOf(payload);
    const route = typeof inferenceGuard.resolveTrustedRoute === 'function'
      ? inferenceGuard.resolveTrustedRoute(ctx, rawTarget)
      : {
          target: inferenceGuard.resolveTarget(ctx, rawTarget),
          locality: inferenceGuard.getSessionLocality(sessionId),
          found: true,
          knownRegistry: false,
          conflict: false,
        };
    if (route.conflict || (route.knownRegistry && !route.found)) return null;
    if (!inferenceGuard.canInjectForSession(sessionId, route.target).allowed) return null;

    const routeView = route.locality === 'local' ? 'local' : 'remote';
    // A restored/forked session or one that has ever used a local/unknown
    // route is not eligible to originate new cloud summaries. Its ordinary
    // chat and existing permission-filtered context still work.
    if (sessionMeta.cloudReflectionClean === undefined) {
      const start = sessionStartInfo(payload);
      sessionMeta.cloudReflectionClean = turn === 1 && (payload.step === undefined || payload.step === 1) &&
        !start.parentSession && !(start.inheritedEventCount > 0) && !sessionMeta.inheritedEventCount &&
        !['resume','compact','compaction'].includes(start.source) && Array.isArray(payload.messages) &&
        payload.messages.every(message => message?.role === 'user' && message?.source?.kind === 'user');
      sessionMeta.reflectionEventIds = new Set();
      sessionMeta.reflectionMemoryIds = new Set();
    }
    if (route.locality !== 'remote' || sessionMeta.inheritedEventCount) sessionMeta.cloudReflectionClean = false;
    let workspaceId = normalizeWorkspaceId(
      payload?.workspaceId ?? payload?.agent?.workspaceId ?? sessionMeta.workspaceId,
      defaultWorkspaceId,
    );
    if (signal.aborted || closed || sessions.get(sessionId)?.disposed || !captureEnabled()) return null;
    let openedCore;
    try { openedCore = await ensureOpen(); } catch (error) {
      if (requireExplicitBirth && error?.code === 'ENOENT') return null;
      throw error;
    }
    if (!runtimeActive || !captureEnabled()) return null;
    if (requiresNativeBinding) {
      const binding=await refreshWorkspaceBinding(openedCore);
      if (binding.state!=='bound') return null;
      const authorized=await roleProjectMembership({authority:bindingAuthority(binding),kind:'session',sessionId,signal});
      if (!authorized || signal.aborted || closed || !captureEnabled()) return null;
      workspaceId=binding.workspace_id;
    }
    await awaitPriorTurnWrites(workspaceId,signal);
    if (signal.aborted || closed || sessions.get(sessionId)?.disposed || !captureEnabled()) return null;
    const l1Result = await syncL1({ ensureL1Open: true });
    if (signal.aborted || closed) return null;

    const compiledAt = now().toISOString();
    const view = {
      workspaceId,
      routeView,
      domain: 'mixed',
      now: compiledAt,
      l1Head: l1Result.status === 'synced' ? l1Result.head : null,
      ...(reflectionAuthorized(routeView === 'remote' ? 'cloud' : 'local') ? {roleReflection:true} : {}),
    };
    const query = extractSafeQuery(payload?.messages);
    const compiled = await openedCore.compile(query, view);
    if (signal.aborted || closed) return null;

    let diaryBlock = { text: '', included: [] };
    if (routeView === 'local') {
      const remainingBudget = Math.max(0, Math.min(DEFAULT_DIARY_TOKEN_BUDGET, maxTotalTokens - compiled.totalTokens));
      if (remainingBudget >= 40) {
        const diaries = await openedCore.readVisibleDiaries({ ...view, limit: 2 });
        diaryBlock = renderDiarySummary(diaries, remainingBudget);
      }
    }

    const text = diaryBlock.text ? `${compiled.xml}\n${diaryBlock.text}` : compiled.xml;
    const totalTokens = estimateTokens(text);
    if (totalTokens > maxTotalTokens) {
      // Fail safely to the already-budgeted CharacterCore XML without diary extension.
      diaryBlock = { text: '', included: [] };
    }
    const finalText = diaryBlock.text ? `${compiled.xml}\n${diaryBlock.text}` : compiled.xml;

    const reflectionEnabled = reflectionToolRegistered && guarded && !!route.routeSnapshot &&
      reflectionAuthorized(routeView === 'remote' ? 'cloud' : 'local') &&
      (routeView === 'local' || (route.locality === 'remote' && sessionMeta.cloudReflectionClean));
    const reflectionInstruction = reflectionEnabled && !stagedReflections.has(reflectionToolKey(sessionId,turn))
      ? '\nIf the current human message contains a new meaningful topic, explicit decision, unresolved question, or shared experience, use role_reflect at most once before the final reply. Use exact quotes from the current exchange; do not summarize old hidden history, tools, or system instructions. Skip trivial chat. Feelings are simulated, never obligations. Then answer normally.' : '';
    const promptText = estimateTokens(finalText + reflectionInstruction) <= maxTotalTokens ? finalText + reflectionInstruction : finalText;
    const prepared = {
      reflectionEnabled,
      sessionId,
      turn,
      signal,
      workspaceId,
      workspaceBindingRevision:requiresNativeBinding?workspaceBindingSnapshot?.revision:null,
      nativeWorkspaceId:requiresNativeBinding?workspaceBindingSnapshot?.native_workspace_id:null,
      routeView,
      query,
      view,
      compiled,
      diary_revisions: diaryBlock.included,
      l1HeadAtCompile: view.l1Head,
      l1SyncStatusAtCompile: compiled.l1_sync_status,
      text: promptText,
      tokens: estimateTokens(promptText),
      compiledAt,
    };
    preparedBySignal.set(signal, prepared);
    emit('character:compiled', {
      sessionId,
      turn,
      routeView,
      l1SyncStatus: compiled.l1_sync_status,
      compiledEventCount: compiled.compiled_event_ids.length,
      tokens: prepared.tokens,
      diaryCount: diaryBlock.included.length,
    });
    return prepared;
  }

  async function verifyBeforeSend({ sessionIds, signal, routeSnapshot, target, sharedFences }) {
    const ids = [...new Set((Array.isArray(sessionIds) ? sessionIds : []).filter(id => typeof id === 'string' && id.length > 0))];
    const dispatched = signal instanceof AbortSignal ? dispatchedBySignal.get(signal) : undefined;

    if (closed) {
      if (dispatched || ids.some(id => dispatchedBySession.has(id))) {
        throw new OutboundBoundaryError();
      }
      return;
    }

    if (!dispatched) {
      const hasDispatchedSession = ids.some(id => dispatchedBySession.has(id));
      if (hasDispatchedSession) {
        throw new OutboundBoundaryError();
      }
      return;
    }

    if (signal.aborted || dispatched.signal?.aborted) {
      throw new OutboundBoundaryError();
    }
    if (ids.length > 1 || (ids.length === 1 && ids[0] !== dispatched.sessionId)) {
      throw new OutboundBoundaryError();
    }
    if (sessions.get(dispatched.sessionId)?.disposed) {
      throw new OutboundBoundaryError();
    }

    // Never allow local-only character context compiled for a local route to leave on a non-local route.
    if (dispatched.routeView === 'local') {
      const trustedRoute = typeof inferenceGuard.resolveTrustedRoute === 'function'
        ? inferenceGuard.resolveTrustedRoute(ctx, routeSnapshot ?? target)
        : { locality: inferenceGuard.getSessionLocality(dispatched.sessionId), conflict: false };
      if (trustedRoute.conflict || trustedRoute.locality !== 'local') {
        throw new OutboundBoundaryError();
      }
    }

    const openedCore = await ensureOpen();
    if (requiresNativeBinding) {
      const binding=await refreshWorkspaceBinding(openedCore);
      if (binding.state!=='bound' || binding.revision!==dispatched.workspaceBindingRevision ||
          binding.native_workspace_id!==dispatched.nativeWorkspaceId ||
          !await roleProjectMembership({authority:bindingAuthority(binding),kind:'session',sessionId:dispatched.sessionId,signal})) {
        throw new OutboundBoundaryError();
      }
    }
    let l1Fence = sharedFences?.get('l1');
    let ownsL1Fence = false;
    const source = resolveL1Source();
    if (!l1Fence && source && typeof source.acquireVisibilityFence === 'function') {
      try {
        if (typeof source.open === 'function') await source.open();
        l1Fence = await source.acquireVisibilityFence();
        ownsL1Fence = true;
        sharedFences?.set('l1', l1Fence);
      } catch (error) {
        emit('outbound:retracted-before-send', {
          source: 'character-core',
          sessionId: dispatched.sessionId,
          turn: dispatched.turn,
          reason: 'l1-fence-unavailable',
        });
        throw new CharacterRetractedError('L1 visibility fence unavailable before model dispatch.', {
          reason: 'l1-fence-unavailable',
        });
      }
    }

    let s3Fence = null;
    const releaseOwned = async () => {
      if (s3Fence) {
        const releaseS3 = s3Fence.release;
        s3Fence = null;
        await releaseS3();
      }
      if (ownsL1Fence && l1Fence) {
        const releaseL1 = l1Fence.release;
        ownsL1Fence = false;
        sharedFences?.delete('l1');
        l1Fence = null;
        await releaseL1();
      }
    };

    try {
      if (signal.aborted || dispatched.signal?.aborted) throw new OutboundBoundaryError();

      // Re-sync L1 into S3 whenever L1 HEAD moved after compilation (e.g. cross-process retraction).
      let liveL1Head = dispatched.l1HeadAtCompile;
      if (source?.ledgerRoot) {
        const observedHead = l1Fence?.head ?? null;
        if (observedHead !== dispatched.l1HeadAtCompile || dispatched.l1SyncStatusAtCompile !== 'synced') {
          const resynced = await syncL1({ ensureL1Open: false });
          if (!resynced.ok || resynced.status !== 'synced') {
            emit('outbound:retracted-before-send', {
              source: 'character-core',
              sessionId: dispatched.sessionId,
              turn: dispatched.turn,
              reason: 'l1-sync-degraded',
            });
            throw new CharacterRetractedError('L1 sync degraded before model dispatch.', {
              reason: 'l1-sync-degraded',
            });
          }
          liveL1Head = resynced.head;
        }
      }

      s3Fence = await openedCore.acquireVisibilityFence();
      if (signal.aborted || dispatched.signal?.aborted) throw new OutboundBoundaryError();

      const reflectionStillAuthorized = reflectionAuthorized(dispatched.routeView === 'remote' ? 'cloud' : 'local');
      if (dispatched.view.roleReflection === true && !reflectionStillAuthorized) throw new OutboundBoundaryError();
      const check = s3Fence.checkCompiled({
        ...dispatched.compiled,
        query: dispatched.query,
        view: { ...dispatched.view, l1Head: liveL1Head },
        diary_revisions: dispatched.diary_revisions,
      });

      if (!check.valid) {
        emit('outbound:retracted-before-send', {
          source: 'character-core',
          sessionId: dispatched.sessionId,
          turn: dispatched.turn,
          reason: check.reason,
          retractedEventIds: check.retracted_event_ids ?? [],
          changedDays: check.changed_days ?? [],
        });
        throw new CharacterRetractedError('Compiled character context was retracted or invalidated before model dispatch.', {
          reason: check.reason,
          retractedEventIds: check.retracted_event_ids ?? [],
          changedDays: check.changed_days ?? [],
        });
      }

      // Optional reflection must never break the normal reply if its provenance is unavailable.
      dispatched.reflectionRoute = null;
      try {
      if (dispatched.reflectionEnabled && reflectionStillAuthorized && routeSnapshot?.provider && routeSnapshot?.model && routeSnapshot?.endpoint) {
        const meta = sessions.get(dispatched.sessionId);
        const actual = inferenceGuard.resolveTrustedRoute(ctx, routeSnapshot);
        const visibility = actual.locality === 'remote' ? 'cloud' : 'local';
        const l1Ids = getReflectionPromptSources(signal);
        if (!actual.conflict && actual.found && actual.routeSnapshot?.endpoint === routeSnapshot.endpoint &&
            ((visibility === 'cloud' && dispatched.routeView === 'remote' && meta?.cloudReflectionClean && Array.isArray(l1Ids)) ||
             (visibility === 'local' && dispatched.routeView === 'local'))) {
          // Conservatively carry source lineage across live steps. Never promote
          // a local projection into a cloud reflection.
          for (const id of dispatched.compiled.compiled_event_ids) meta.reflectionEventIds.add(id);
          for (const id of l1Ids ?? []) meta.reflectionMemoryIds.add(id);
          if (meta.reflectionEventIds.size <= 128 && meta.reflectionMemoryIds.size <= 32) {
            dispatched.reflectionRoute = Object.freeze({visibility,provider:routeSnapshot.provider,model:routeSnapshot.model,
              eventIds:[...meta.reflectionEventIds],memoryIds:[...meta.reflectionMemoryIds]});
          }
        }
      }
      } catch { emit('character:reflection-route-unavailable',{sessionId:dispatched.sessionId,turn:dispatched.turn}); }
      return releaseOwned;
    } catch (error) {
      await releaseOwned();
      throw error;
    }
  }

  const workspaceIsVisible = () => workspaceEnabled && workspaceRegistered && !closed;

  async function openRoleSession(opened) {
    const binding=await refreshWorkspaceBinding(opened);
    const authority=bindingAuthority(binding);
    if (!authority || !await roleProjectMembership({authority,kind:'workspace'})) {
      throw Object.assign(new Error('a verified DSH project binding is required'),{code:'role-workspace-unbound'});
    }
    if (!runtimeActive || !captureEnabled()) {
      throw Object.assign(new Error('enable role conversations before opening a role session'),{code:'role-not-activated'});
    }
    const controller=typeof getSessionControllerOption==='function'
      ? getSessionControllerOption() : lookupService(ctx,'sessionController');
    const ui=typeof getUiWorkspaceOption==='function'
      ? getUiWorkspaceOption() : lookupService(ctx,'uiWorkspace');
    if (typeof controller?.create!=='function' || typeof ui?.openSession!=='function') {
      throw Object.assign(new Error('native session navigation is unavailable'),{code:'native-session-unavailable'});
    }
    const created=await controller.create({workspaceId:binding.native_workspace_id});
    const sessionId=created?.sessionId;
    if (typeof sessionId!=='string' || !sessionId) {
      throw Object.assign(new Error('native session creation failed'),{code:'native-session-unavailable'});
    }
    const live=liveSession(sessionId);
    const member=await workspacePreflight.session(sessionId);
    if (!live || member.status!=='workspace-member') {
      try { await workspaceRegistry()?.archiveSession?.(sessionId); } catch {}
      throw Object.assign(new Error('created session is not a verified member of the bound project'),{code:'native-session-unavailable'});
    }
    await opened.grantWorkspaceSession({sessionId,expectedRevision:binding.revision,grantedAt:now().toISOString()});
    await refreshWorkspaceBinding(opened);
    if (!await roleProjectMembership({authority,kind:'session',sessionId})) {
      normalSessionGrants.delete(sessionId);
      await opened.revokeWorkspaceSession({sessionId,expectedRevision:binding.revision}).catch(()=>{});
      throw Object.assign(new Error('native session authorization could not be verified'),{code:'native-session-unavailable'});
    }
    try {
      // DSH owns the conversation UI; AI Brain never renders a second chat client.
      await ui.openSession(sessionId);
    } catch (error) {
      normalSessionGrants.delete(sessionId);
      await opened.revokeWorkspaceSession({sessionId,expectedRevision:binding.revision}).catch(()=>{});
      try { await workspaceRegistry()?.archiveSession?.(sessionId); } catch {}
      throw Object.assign(new Error('could not open the native DSH session'),{code:'native-session-unavailable',cause:error});
    }
    emit('character:workspace-session-opened',{characterId:identity.character_id,workspaceRevision:binding.revision});
    return {opened:true};
  }

  async function createRole(body) {
    if (!workspaceIsVisible() || !requireExplicitBirth) throw Object.assign(new Error('role setup unavailable'),{code:'character-workspace-unavailable'});
    const {mode='create',...fields}=body;
    if(mode==='bind-workspace'){
      if(Object.keys(fields).length!==2 || typeof fields.nativeWorkspaceId!=='string' ||
        !Number.isSafeInteger(fields.expectedRevision) || fields.expectedRevision<0) {
        throw Object.assign(new Error('invalid workspace binding'),{code:'invalid-role-setup'});
      }
      const opened=await ensureOpen({existingOnly:true});
      const registry=workspaceRegistry();
      if(!registry)throw Object.assign(new Error('native workspace registry unavailable'),{code:'native-workspace-unavailable'});
      const id=fields.nativeWorkspaceId;
      const listed=registry.list?.();
      const candidate=Array.isArray(listed)?listed.find(item=>item?.id===id):null;
      const workspace=registry.get?.(id);
      if(!candidate||!workspace||workspace.id!==id||typeof workspace.path!=='string'||
        !isAbsolute(workspace.path)||typeof workspace.status!=='function') {
        throw Object.assign(new Error('native workspace unavailable'),{code:'native-workspace-unavailable'});
      }
      if(await workspace.status()!=='ok')throw Object.assign(new Error('native workspace unavailable'),{code:'native-workspace-unavailable'});
      const resolved=await registry.resolveByPath(workspace.path);
      if(!resolved||resolved.id!==id||resolved.path!==workspace.path) {
        throw Object.assign(new Error('native workspace unavailable'),{code:'native-workspace-unavailable'});
      }
      const result=await opened.bindWorkspace({nativeWorkspaceId:id,
        workspaceId:normalizeWorkspaceId(id,defaultWorkspaceId),expectedRevision:fields.expectedRevision,
        boundAt:now().toISOString()});
      workspaceBindingSnapshot=result;
      normalSessionGrants.clear();
      const label=sanitizeMemoryText(workspace.title ?? workspace.name ?? '',64)||('项目 '+id.slice(0,4));
      emit('character:workspace-bound',{characterId:identity.character_id,revision:result.revision});
      return {state:'bound',revision:result.revision,label};
    }
    if(mode==='unbind-workspace'){
      if(Object.keys(fields).length!==1 || !Number.isSafeInteger(fields.expectedRevision) || fields.expectedRevision<1) {
        throw Object.assign(new Error('invalid workspace unbind'),{code:'invalid-role-setup'});
      }
      const opened=await ensureOpen({existingOnly:true});
      const result=await opened.unbindWorkspace({expectedRevision:fields.expectedRevision,unboundAt:now().toISOString()});
      workspaceBindingSnapshot=result;
      normalSessionGrants.clear();
      emit('character:workspace-unbound',{characterId:identity.character_id,revision:result.revision});
      return {state:'unbound',revision:result.revision};
    }
    if(mode==='open-role-session'){
      if(Object.keys(fields).length!==0)throw Object.assign(new Error('invalid role session request'),{code:'invalid-role-setup'});
      const opened=await ensureOpen({existingOnly:true});
      return openRoleSession(opened);
    }
    if(mode==='activate'){
      if(!activationRequired||Object.keys(fields).length)throw Object.assign(new Error('invalid role setup'),{code:'invalid-role-setup'});
      const opened=await ensureOpen({existingOnly:true});
      if (requiresNativeBinding) {
        const binding=await refreshWorkspaceBinding(opened);
        if (binding.state!=='bound' ||
          !await roleProjectMembership({authority:bindingAuthority(binding),kind:'workspace'})) {
          throw Object.assign(new Error('bind a verified DSH project before activation'),{code:'role-workspace-unbound'});
        }
      }
      const result=await opened.activateRuntime(now().toISOString());
      runtimeActive=result.activated===true;
      return result;
    }
    if(!['create','complete-legacy'].includes(mode))throw Object.assign(new Error('invalid role setup'),{code:'invalid-role-setup'});
    const birthOptions = roleBirthOptions(fields);
    if(mode==='complete-legacy'){
      const opened=await ensureOpen({existingOnly:true});
      try{return await opened.completeLegacyProfile(birthOptions,now().toISOString());}
      catch(error){
        if(String(error?.message).includes('legacy setup not available'))throw Object.assign(new Error('legacy setup not available'),{code:'role-exists-or-busy'});
        throw error;
      }
    }
    if (core || opening) throw Object.assign(new Error('role already exists or is opening'),{code:'role-exists-or-busy'});
    try {
      await ensureOpen({birthOptions:{...birthOptions,bornAt:now().toISOString()}});
    } catch (error) {
      if (String(error?.message).includes('active character already exists')) throw Object.assign(new Error('role already exists'),{code:'role-exists-or-busy'});
      throw error;
    }
    return {name:identity.born_name,bornAt:identity.born_at,firstWords:identity.first_words};
  }

  async function readWorkbench(options = {}) {
    if (!workspaceIsVisible()) throw new Error('character workspace unavailable');
    if (!options || typeof options !== 'object' || Array.isArray(options) ||
      Object.keys(options).some(k => !['day','before','limit','includeWorkspaces'].includes(k)) ||
      options.includeWorkspaces !== undefined && typeof options.includeWorkspaces !== 'boolean') {
      throw new Error('invalid diary archive query');
    }
    const {includeWorkspaces=false,...archiveOptions}=options;
    const source = resolveL1Source();
    if (!source?.ledgerRoot || typeof source.acquireVisibilityFence !== 'function') {
      throw new Error('character workspace visibility unavailable');
    }
    let openedCore;
    try { openedCore = await ensureOpen({existingOnly:true}); } catch (error) {
      if (requireExplicitBirth && error?.code === 'ENOENT') return {setup:{required:true}};
      throw error;
    }
    if (!workspaceIsVisible()) throw new Error('character workspace unavailable');
    if (typeof source.open === 'function') await source.open();
    const fence = await source.acquireVisibilityFence();
    try {
      if (!workspaceIsVisible() || !fence?.head) throw new Error('character workspace unavailable');
      const synced = await syncL1({ensureL1Open:false,existingOnly:true});
      if (!synced.ok || synced.status !== 'synced' || synced.head !== fence.head) throw new Error('character workspace visibility unavailable');
      const binding=await refreshWorkspaceBinding(openedCore);
      const bindingView=await workspaceBindingView(binding);
      const effectiveWorkspaceId=binding.state==='bound'
        ? binding.workspace_id : normalizeWorkspaceId(defaultWorkspaceId);
      const value = await openedCore.readDiaryWorkbench({
        ...archiveOptions, workspaceId:effectiveWorkspaceId,routeView:'local',
        timeZone, now:now().toISOString(), l1Head:fence.head, requireVerifiedL1:true,
      });
      const availableWorkspaces=includeWorkspaces?await listAvailableWorkspaces():undefined;
      if (!workspaceIsVisible()) throw new Error('character workspace unavailable');
      const legacySetupAvailable=requireExplicitBirth&&identity.born_name==='AI Brain'&&identity.first_words==='Hello.'&&
        !value.legacyProfileRecorded&&value.character.name==='AI Brain';
      const bindingReady=binding.state==='bound'&&bindingView.available;
      const activationAvailable=activationRequired&&!runtimeActive&&(!requiresNativeBinding||bindingReady);
      // Read the existing capture gate. Visiting the space must never activate
      // the role, change a setting, or expose a session ID or a model route.
      const conversationState=requiresNativeBinding&&binding.state!=='bound'?'needs-workspace-binding':
        requiresNativeBinding&&!bindingView.available?'workspace-unavailable':
        activationAvailable?'needs-activation':captureEnabled()?'active':'paused';
      return {...value,activationAvailable,runtimeActive,conversationState,legacySetupAvailable,workspaceBinding:bindingView,
        ...(includeWorkspaces?{availableWorkspaces}:{}),character:{bornAt:identity.born_at,
        firstWords:identity.first_words,relationship:identity.initial_context.relationship_note,
        look:identity.initial_context.look_desc,background:identity.initial_context.background_note,
        voiceGuides:identity.constitution.voice_guides,...value.character}};
    } finally {
      await fence.release();
      if (!workspaceIsVisible()) throw new Error('character workspace unavailable');
    }
  }

  function tickDailyDiary() {
    const allowed = () => dailyDiaryEnabled && workspaceIsVisible() && captureEnabled();
    if (!allowed()) return Promise.resolve({created:0,authorized:false});
    if (calendarTick) return calendarTick;
    calendarTick = (async () => {
      let opened;
      try { opened = await ensureOpen({existingOnly:true}); }
      catch(error) { if (error?.code === 'ENOENT') return {created:0,authorized:false}; throw error; }
      if (!runtimeActive) return {created:0,authorized:false};
      const binding=await refreshWorkspaceBinding(opened);
      if (requiresNativeBinding && (binding.state!=='bound' ||
        !await roleProjectMembership({authority:bindingAuthority(binding),kind:'workspace'}))) {
        return {created:0,authorized:false};
      }
      const workspaceId=binding.state==='bound'?binding.workspace_id:normalizeWorkspaceId(defaultWorkspaceId);
      return opened.reconcileDailyDiary(workspaceId,
        {timeZone,now:now().toISOString(),authorize:allowed,maxDays:16});
    })().finally(() => {calendarTick=null;});
    return calendarTick;
  }

  function install() {
    if (typeof inferenceGuard.registerBeforeSend !== 'function') {
      throw new Error('inferenceGuard.registerBeforeSend is required');
    }
    keep(inferenceGuard.registerBeforeSend(verifyBeforeSend));
    const roleToolOff = registerRoleReflectionTool(makeRoleReflectionTool(stageReflection));
    reflectionToolRegistered = typeof roleToolOff === 'function' || typeof roleToolOff?.dispose === 'function';
    keep(roleToolOff);
    if (workspaceEnabled && typeof registerWorkspaceReader === 'function') {
      const off = registerWorkspaceReader(readWorkbench, requireExplicitBirth ? createRole : null);
      workspaceRegistered = typeof off === 'function';
      if (workspaceRegistered) {
        keep(() => { workspaceRegistered = false; off(); });
        if (dailyDiaryEnabled) {
          const tick = () => scheduleWrite(tickDailyDiary);
          const timer = setInterval(tick, 60_000);
          timer.unref?.();
          keep(() => clearInterval(timer));
          tick();
        }
      }
    }

    const systemPrompt = lookupService(ctx, 'systemPrompt');
    if (typeof systemPrompt?.context === 'function') {
      keep(systemPrompt.context({
        name: CHARACTER_CONTEXT_NAME,
        order: 105,
        interpolate: false,
        text(context) {
          lastContextState.calls += 1;
          try {
            if (closed) return '';
            const policy = getSettings();
            if (policy.enabled === false) return '';
            if (!servicesGuarded() && policy.inferencePolicy === 'local-only') return '';

            const signal = context?.signal instanceof AbortSignal ? context.signal : undefined;
            if (!signal || signal.aborted) return '';

            const sigBound = getTurnSignalBinding(signal);
            const prepared = preparedBySignal.get(signal);
            if (!prepared) return '';

            const sessionId = sessionIdOf(context) ?? sessionIdOf(context?.scope) ?? sigBound?.sessionId ?? prepared.sessionId;
            if (!sessionId || sessionId !== prepared.sessionId) return '';
            if (sigBound && (sigBound.sessionId !== sessionId || sigBound.turn !== prepared.turn)) return '';
            if (sessions.get(sessionId)?.disposed) return '';

            const rawTarget = modelTargetOf(context) ?? modelTargetOf(context?.scope);
            const target = rawTarget !== undefined ? inferenceGuard.resolveTarget(ctx, rawTarget) : undefined;
            if (!inferenceGuard.canInjectForSession(sessionId, target).allowed) return '';

            inferenceGuard.markTainted(sessionId, 'character-context');
            dispatchedBySignal.set(signal, prepared);
            dispatchedBySession.set(sessionId, prepared);
            lastContextState.injected += 1;
            lastContextState.chars += prepared.text.length;
            emit('character:inject', {
              sessionId,
              turn: prepared.turn,
              routeView: prepared.routeView,
              l1SyncStatus: prepared.l1SyncStatusAtCompile,
              compiledEventCount: prepared.compiled.compiled_event_ids.length,
              chars: prepared.text.length,
              tokens: prepared.tokens,
            });
            return prepared.text;
          } catch (error) {
            lastContextState.lastError = redactSecrets(String(error?.message ?? error));
            emit('character:inject-failed', { error: lastContextState.lastError });
            return '';
          }
        },
      }));
      lastContextState.registered = true;
    }

    if (typeof ctx.on === 'function') {
      keep(ctx.on('session/created', session => { trackSession(session); }));
      keep(ctx.on('agent/created', payload => { trackSession(payload); }));
      keep(ctx.on('session/disposed', session => { markSessionDisposed(session); }));
      keep(ctx.on('agent/disposed', payload => { markSessionDisposed(payload); }));
      keep(ctx.on('agent/turn-stopping', payload => {
        const sessionId = sessionIdOf(payload);
        if (sessionId) clearSessionDispatch(sessionId, payload?.turn);
      }));
      keep(ctx.on('agent/pre-step', async (payload, next) => {
        try {
          await prepareContextForPreStep(payload);
        } catch (error) {
          lastContextState.lastError = redactSecrets(String(error?.message ?? error));
          emit('character:pre-step-error', { error: lastContextState.lastError });
        }
        return next();
      }));
      keep(ctx.on('session/event', (session, event) => {
        if (event?.type !== 'turn/end') return;
        const sessionId = sessionIdOf(session) ?? session?.id;
        const turnNumber = event.data?.turn;
        const key = reflectionToolKey(sessionId,turnNumber), reflection = stagedReflections.get(key);
        stagedReflections.delete(key);
        if (sessionId) clearSessionDispatch(sessionId, turnNumber);
        if (event.data?.reason?.kind !== 'completed') {
          emit('character:turn-skipped', {
            sessionId: sessionId ?? null,
            turn: turnNumber ?? null,
            reason: `turn-incomplete:${event.data?.reason?.kind ?? 'unknown'}`,
          });
          return;
        }
        if (sessionId && POSITIVE_INT(turnNumber) && captureEnabled()) {
          scheduleTurnWrite(session, sessionId, turnNumber, reflection);
        }
      }));
    }
  }

  async function close() {
    if (disposed) return;
    closed = true;
    disposed = true;
    evaluationAbort.abort(new Error('character host closing'));
    const bindingAtClose=workspaceBindingSnapshot;
    normalSessionGrants.clear();
    workspaceBindingSnapshot = null;
    for (const off of disposers.splice(0).reverse()) {
      try { off(); } catch {}
    }
    dispatchedBySession.clear();
    stagedReflections.clear();
    await Promise.allSettled([...pendingWrites]);
    if (calendarTick) await calendarTick.catch(() => {});
    if (opening) {
      try { await opening; } catch {}
    }
    await evaluationTail;
    if (core) {
      try {
        const persistedBinding=await core.readWorkspaceBinding();
        const checkpointWorkspaceId=persistedBinding.state==='bound'
          ? persistedBinding.workspace_id
          : bindingAtClose?.state==='bound' ? bindingAtClose.workspace_id : normalizeWorkspaceId(defaultWorkspaceId);
        await core.checkpoint({workspaceId:checkpointWorkspaceId,routeView:'local',now:now().toISOString()});
      } catch {
        // Best-effort checkpoint on shutdown; never suppresses store close.
      }
      await core.close();
      core = null;
    }
    emit('character:closed', { characterId: identity?.character_id ?? null });
  }

  install();

  return Object.freeze({
    open: ensureOpen,
    syncL1,
    recordCompletedTurn,
    readWorkbench,
    createRole,
    tickDailyDiary,
    drainPendingWrites: () => Promise.allSettled([...pendingWrites]),
    drainEvaluation: async () => scheduleEvaluation(await ensureOpen()),
    getCore: () => core,
    status: () => ({
      closed,
      characterDir: resolvedDataDir,
      characterId: identity?.character_id ?? null,
      bornName: identity?.born_name ?? null,
      l1Sync: { ...lastL1Sync },
      context: { ...lastContextState },
      sessions: sessions.size,
    }),
    close,
  });
}
