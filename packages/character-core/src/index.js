import { sandboxActivities } from './sandbox-activities.js';
import { calendarDay, reconcileCalendar, readWorkbenchProjection } from './diary-workbench.js';
export { calendarDay } from './diary-workbench.js';
import { request } from 'node:http';
import { CharacterStore, journalRow, boundedText } from './store.js';
import { assertNoSensitiveText, makeDraft, providerBatches, turnFingerprint, turnKey,
  validateCandidate, validateTurn } from './extractor-validator.js';
import { project, semanticStateHash, validateAgainstHistory } from './projection.js';
import { compileContext, recallEpisodes } from './context-compiler.js';
import { activeL1Invalidations, emptyL1, l1Index, reconcileL1 } from './l1-sync.js';
import { canonical, hash, identifier, normalizeView, requireThat, RULE_SET_V1, timestamp, memoryId } from './rules.js';

export { compileContext, estimateTokens, sanitizeMemoryText } from './context-compiler.js';
export { makeEvidence, quoteDigest } from './extractor-validator.js';
export { project, proposedGrowthTarget, semanticStateHash } from './projection.js';
export { RULE_SET_V1 } from './rules.js';

const snapshotVersion = 'character/snapshot@1';
const cursorVersion = 'character/extraction-cursor@1';
const hostMeta = Object.freeze({ provider: 'trusted-host', model: 'deterministic-host',
  prompt_version: 'owner-events@1', calibration_version: null });
const equal = (a, b) => canonical(a) === canonical(b);
const withoutTime = ({ recorded_at, ...draft }) => draft;
const candidateFingerprint = draft => hash(withoutTime(draft));
const heads = cache => ({ journal_seq: cache.events.length,
  journal_head_hash: cache.events.at(-1)?.hash ?? cache.root.birth_hash });
const sensitiveMeta = ['provider', 'model', 'prompt_version', 'calibration_version'];
const externallyTrusted = ['amendment', 'trait_consolidation', 'opinion_event'];
const withScope = turn => ({ workspaceId: turn.workspace_id, routeView: 'local', domain: turn.domain, now: turn.occurred_at });
const now = () => new Date().toISOString();
const hostEvaluationTimeoutMs = 30_000;
const nativeResultVersion = 'host-model-result@1';
const workspaceBindingVersion = 'character/workspace-binding@1';
const nativeWorkspaceIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;

function validateWorkspaceBinding(value, characterId) {
  requireThat(value && typeof value === 'object' && !Array.isArray(value) &&
    value.schema === workspaceBindingVersion && value.character_id === characterId &&
    Number.isSafeInteger(value.revision) && value.revision >= 1,
  'invalid character workspace binding');
  const grants = value.session_grants === undefined ? [] : value.session_grants;
  requireThat(Array.isArray(grants) && grants.length <= 256 && grants.every(grant =>
    grant && typeof grant === 'object' && !Array.isArray(grant) &&
    identifier(grant.session_id) && grant.binding_revision === value.revision &&
    timestamp(grant.granted_at)), 'invalid character workspace session grants');
  if (value.state === 'bound') {
    requireThat(nativeWorkspaceIdPattern.test(value.native_workspace_id) &&
      identifier(value.workspace_id) && timestamp(value.bound_at) &&
      value.unbound_at === undefined, 'invalid bound character workspace');
  } else {
    requireThat(value.state === 'unbound' && value.native_workspace_id === null &&
      value.workspace_id === null && timestamp(value.unbound_at) &&
      value.bound_at === undefined && grants.length === 0, 'invalid unbound character workspace');
  }
  return {...structuredClone(value),session_grants:structuredClone(grants)};
}

function emptyWorkspaceBinding(characterId) {
  return { schema:workspaceBindingVersion, state:'unbound', character_id:characterId, revision:0, session_grants:[] };
}

// Only trusted in-process fixture evaluators use this path. A fixture may
// ignore cancellation; the abandoned promise must never publish its result.
// This bounds asynchronous waits, not synchronous JS execution.
async function extractHostFixture(provider, requests, signal, timeoutMs) {
  signal?.throwIfAborted();
  const controller = new AbortController();
  let timer, onAbort;
  const cancelled = new Promise((_, reject) => {
    const stop = error => {
      controller.abort(error);
      reject(error);
    };
    onAbort = () => stop(signal.reason ?? new Error('host evaluation cancelled'));
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => stop(new Error('host evaluation timed out')), timeoutMs);
  });
  try {
    return await Promise.race([cancelled, Promise.resolve().then(() => {
      controller.signal.throwIfAborted();
      return provider.extract(requests, { signal: controller.signal });
    })]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function validAppraiserMeta(meta) {
  return meta && Object.keys(meta).length === sensitiveMeta.length && sensitiveMeta.every(key =>
    Object.hasOwn(meta, key) && (typeof meta[key] === 'string' && meta[key].length > 0 &&
      meta[key].length <= 128 || key === 'calibration_version' && meta[key] === null));
}

function validateProvider(provider) {
  requireThat(provider && ['fixture', 'loopback'].includes(provider.kind) && validAppraiserMeta(provider.meta),
    'explicit offline or loopback Provider required');
  assertNoSensitiveText(provider.meta);
}

export class CharacterCore {
  #store;
  #sandboxEnabled;
  constructor(directory, options = {}) {
    this.#store = new CharacterStore(directory, options);
    this.#sandboxEnabled = options.enableSandboxActivities === true;
  }

  static async open(directory, options = {}) {
    const core = new CharacterCore(directory, options);
    await core.#store.initialize(options, root => {
      assertNoSensitiveText({ name: root.born_name, constitution: root.constitution, context: root.initial_context, words: root.first_words });
    });
    return core;
  }

  // Opt-in trusted local sandbox only; never exposed to a model, extractor or DSH host.
  sandboxActivities(workspaceId) {
    requireThat(this.#sandboxEnabled, 'sandbox activities disabled');
    return sandboxActivities(this.#store, () => this.#l1(), workspaceId);
  }

  async identity() {
    return this.#store.withStore(cache => structuredClone(cache.root));
  }

  // Trusted local owner action, not fabricated chat evidence or a model tool.
  // The original root, character ID, birth timestamp and existing journal are
  // immutable. Details remain local; only name/relationship have the same
  // scope as the existing identity card. The single append is lock-protected.
  async completeLegacyProfile(options, occurredAt = now()) {
    const context=options?.initialContext;
    const name=options?.bornName;
    const nullable=(value,max)=>value===null||boundedText(value,max);
    const details={look:context?.look_desc,background:context?.background_note,
      voiceGuides:options?.constitution?.voice_guides};
    requireThat(boundedText(name,32)&&nullable(context?.relationship_note,120)&&
      nullable(details.look,120)&&nullable(details.background,120)&&Array.isArray(details.voiceGuides)&&
      details.voiceGuides.length>=2&&details.voiceGuides.length<=4&&details.voiceGuides.every(x=>boundedText(x,40))&&timestamp(occurredAt),'invalid owner profile');
    const identityPayload={display_name:name,relationship_note:context.relationship_note};
    assertNoSensitiveText({identityPayload,details});
    return this.#store.withStore(async(cache,lock)=>{
      requireThat(cache.root.born_name==='AI Brain'&&cache.root.first_words==='Hello.'&&
        !cache.events.some(row=>['rename_character','role_setup_identity'].includes(row.type))&&occurredAt>=cache.root.born_at,
        'legacy setup not available');
      const meta={provider:'trusted-host',model:'owner-ui',prompt_version:'role-setup@1',calibration_version:null};
      const base={occurred_at:occurredAt,recorded_at:now(),scope:'global',workspace_id:null,domain:'mixed',
        source_kind:'observed',appraiser_meta:meta,evidence:[],facts:[],derived_from:[],depends_on:[],resolves:[]};
      const first=journalRow({...base,type:'role_setup_identity',payload:identityPayload,
        idempotency_key:'owner-ui:legacy-profile:identity',sensitivity:'normal',taint:'none'},
        cache.events.length+1,heads(cache).journal_head_hash,cache.root.birth_hash);
      const second=journalRow({...base,type:'role_setup_details',payload:details,
        idempotency_key:'owner-ui:legacy-profile:details',sensitivity:'local_only',taint:'local_only',depends_on:[first.event_id]},
        cache.events.length+2,first.hash,cache.root.birth_hash);
      await this.#store.append(cache,lock,[first,second]);
      return {name,bornAt:cache.root.born_at,firstWords:cache.root.first_words};
    });
  }

  // A local owner opt-in, never inferred from chat or created during install.
  async runtimeActivated() {
    return this.#store.withStore(cache => cache.byKey.has('owner-ui:role-runtime-activation'));
  }

  async activateRuntime(occurredAt = now()) {
    requireThat(timestamp(occurredAt), 'invalid runtime activation time');
    return this.#store.withStore(async(cache,lock)=>{
      const key='owner-ui:role-runtime-activation';
      if(cache.byKey.has(key))return {activated:true};
      requireThat(occurredAt>=cache.root.born_at,'invalid runtime activation time');
      const row=journalRow({type:'role_runtime_activation',payload:{activated:true},
        occurred_at:occurredAt,recorded_at:now(),scope:'global',workspace_id:null,domain:'mixed',
        source_kind:'observed',appraiser_meta:hostMeta,evidence:[],facts:[],derived_from:[],depends_on:[],resolves:[],
        idempotency_key:key,sensitivity:'local_only',taint:'local_only'},
        cache.events.length+1,heads(cache).journal_head_hash,cache.root.birth_hash);
      await this.#store.append(cache,lock,[row]);
      return {activated:true};
    });
  }

  async close() {
    return this.#store.close();
  }

  // The caller is a trusted owner adapter. Provider output uses a separate entry point.
  async appendOwnerEvent(turnInput, candidateInput, idempotencyKey, { authorizeGlobalExperience = false } = {}) {
    const turn = validateTurn(turnInput);
    requireThat(identifier(idempotencyKey), 'invalid idempotency key');
    const candidate = validateCandidate(candidateInput, turn, { owner: true, authorizeGlobalExperience });
    return this.#store.withStore(async (cache, lock) => {
      const [id] = await this.#append(cache, lock, turn, [candidate], ['owner:' + idempotencyKey], hostMeta);
      return id;
    });
  }

  async #l1() {
    try {
      const saved = await this.#store.readSidecar('l1-sync.json') ?? emptyL1();
      l1Index(saved);
      return saved;
    } catch {
      return emptyL1();
    }
  }

  async l1SyncState() {
    return this.#store.withStore(async () => {
      const saved = await this.#l1();
      const active = activeL1Invalidations(saved);
      return {
        last_l1_head: saved.last_l1_head,
        sync_status: saved.sync_status,
        verified_at: saved.verified_at,
        invalidation_count: saved.invalidations.length,
        active_invalidations: [...active.values()].map(record => structuredClone(record)),
      };
    });
  }

  async reconcileL1(sync, verifiedAt = now()) {
    return this.#store.withStore(async (_cache, lock) => {
      const old = await this.#l1();
      try {
        const next = reconcileL1(old, structuredClone(sync), verifiedAt);
        await this.#store.writeSidecar('l1-sync.json', next, lock);
        return { l1_sync_status: next.sync_status, l1_watermark: next.last_l1_head };
      } catch (error) {
        await this.#store.writeSidecar('l1-sync.json', { ...old, sync_status: 'unverifiable' }, lock);
        throw error;
      }
    });
  }

  async #append(cache, lock, turn, candidates, keys, appraiser, beforeAppend = null, reflection = null) {
    requireThat(turn.occurred_at >= cache.root.born_at, 'turn predates character birth');
    const previous = heads(cache);
    const rows = [], staged = new Map(), ids = [];
    const lookup = { get: id => staged.get(id) ?? cache.byId.get(id) };
    let l1;
    for (const [index, candidate] of candidates.entries()) {
      const draft = makeDraft(candidate, turn, keys[index], now(), appraiser);
      if (reflection) {
        draft.sensitivity = reflection.visibility === 'cloud' ? 'normal' : 'local_only';
        draft.taint = draft.sensitivity === 'normal' ? 'none' : 'local_only';
        draft.derived_from = [...new Set([...draft.derived_from, ...reflection.eventIds])];
        draft.facts = [...new Set([...draft.facts, ...reflection.memoryIds])];
      }
      // Bind approvals to the proposal and every item of evidence before idempotency checks.
      if (draft.payload.op === 'approve_major_growth' && draft.type === 'amendment') {
        draft.derived_from = [...new Set([...draft.derived_from, draft.payload.target_event_id, ...draft.payload.patch.evidence_ids])];
      }
      const existing = cache.byKey.get(draft.idempotency_key);
      if (existing) {
        const { hash, schema, seq, rule_version, prev_hash, event_id, ...stored } = existing;
        requireThat(candidateFingerprint(stored) === candidateFingerprint(draft), 'idempotency conflict');
        ids.push(event_id);
        continue;
      }
      const needsProjection = externallyTrusted.includes(draft.type) || draft.depends_on.length ||
        draft.derived_from.length || draft.resolves.length;
      if (needsProjection) l1 ??= await this.#l1();
      const projected = needsProjection ? project(cache.root, [...cache.events, ...rows], l1,
        { ...withScope(turn), l1Head: l1.last_l1_head }) : undefined;
      if (draft.type === 'trait_consolidation') {
        requireThat(![...cache.events, ...rows].some(row => row.type === 'trait_consolidation' &&
          row.payload.review_id === draft.payload.review_id), 'growth review ID is already in use');
      }
      validateAgainstHistory(draft, lookup, projected);
      const seq = previous.journal_seq + rows.length + 1;
      const row = journalRow(draft, seq, rows.at(-1)?.hash ?? previous.journal_head_hash, cache.root.birth_hash);
      requireThat(!lookup.get(row.event_id), 'event ID collision');
      rows.push(row);
      staged.set(row.event_id, row);
      ids.push(row.event_id);
    }
    if (beforeAppend) await beforeAppend();
    await this.#store.append(cache, lock, rows);
    if (rows.length && Math.floor(previous.journal_seq / this.#store.snapshotEvery) !==
        Math.floor(cache.events.length / this.#store.snapshotEvery)) {
      const state = l1 ?? await this.#l1();
      await this.#publishSnapshot(cache, lock, state, normalizeView({ now: now(), l1Head: state.last_l1_head }));
    }
    return ids;
  }

  async #publishSnapshot(cache, lock, l1, view) {
    const output = project(cache.root, cache.events, l1, view);
    const snapshot = makeSnapshot(cache, l1, view, output.state);
    await this.#store.writeSidecar('state.snapshot.json', snapshot, lock);
    return snapshot;
  }

  async checkpoint(options = {}) {
    const view = normalizeView(options);
    return this.#store.withStore(async (cache, lock) => {
      const l1 = await this.#l1();
      return this.#publishSnapshot(cache, lock, l1, view);
    });
  }

  async loadSnapshot(options = {}) {
    const view = normalizeView(options);
    return this.#store.withStore(async cache => {
      const l1 = await this.#l1();
      const output = project(cache.root, cache.events, l1, view);
      const expected = makeSnapshot(cache, l1, view, output.state);
      let existing;
      try {
        existing = await this.#store.readSidecar('state.snapshot.json');
      } catch {
        return { reused: false, ...expected };
      }
      const reused = output.l1_sync_status === 'synced' && snapshotMatches(existing, expected);
      return { reused, ...expected };
    });
  }

  async #project(options, operation) {
    const view = normalizeView(options);
    return this.#store.withStore(async cache => {
      const l1 = await this.#l1();
      const result = project(cache.root, cache.events, l1, view);
      const head = heads(cache);
      result.journal_revision = head.journal_seq;
      result.journal_head_hash = head.journal_head_hash;
      result.l1_head = l1.last_l1_head;
      result.events = cache.events;
      return operation(result);
    });
  }

  async state(options = {}) {
    return this.#project(options, result => ({ ...result.state, semantic_state_hash: semanticStateHash(result.state) }));
  }

  async compile(query = '', options = {}) {
    return this.#project(options, result => ({
      ...compileContext(result, query, { ...result.view, tokenMeter: options.tokenMeter }),
      journal_seq: result.journal_revision,
      journal_head_hash: result.journal_head_hash,
      l1_sync_status: result.l1_sync_status,
      l1_head: result.l1_head,
    }));
  }

  // Trusted host/owner diary-only entry point. Reuses the S3 marker and local
  // projection; does not expose or enable activity scheduling/granting.
  async writeDailyDiary(workspaceId, day) {
    const diary = await sandboxActivities(this.#store, () => this.#l1(), workspaceId).writeDiary(day);
    return { sealed: diary !== null };
  }

  // Trusted host input only: no permission grant, model call, journal prose or second store.
  async reconcileDailyDiary(workspaceId, options = {}) {
    return reconcileCalendar(this.#store, workspaceId, options);
  }

  async readDiaryWorkbench(options = {}) {
    return this.#project(options, result => {
      if (options.requireVerifiedL1) requireThat(result.l1_sync_status === 'synced', 'diary visibility unavailable');
      return readWorkbenchProjection(result, options);
    });
  }

  // The native DSH Workspace UUID and the CharacterCore partition key are
  // deliberately separate. This owner-only sidecar stores the mapping without
  // persisting the native directory path or mutating the character identity.
  async readWorkspaceBinding() {
    return this.#store.withStore(async cache => {
      const saved = await this.#store.readSidecar('workspace-binding.json');
      return saved === undefined
        ? emptyWorkspaceBinding(cache.root.character_id)
        : validateWorkspaceBinding(saved, cache.root.character_id);
    });
  }

  async bindWorkspace({ nativeWorkspaceId, workspaceId, expectedRevision, boundAt = now() } = {}) {
    requireThat(nativeWorkspaceIdPattern.test(nativeWorkspaceId) && identifier(workspaceId) &&
      Number.isSafeInteger(expectedRevision) && expectedRevision >= 0 && timestamp(boundAt),
    'invalid character workspace binding request');
    return this.#store.withStore(async (cache, lock) => {
      const saved = await this.#store.readSidecar('workspace-binding.json');
      const current = saved === undefined
        ? emptyWorkspaceBinding(cache.root.character_id)
        : validateWorkspaceBinding(saved, cache.root.character_id);
      requireThat(current.revision === expectedRevision, 'character workspace binding revision conflict');
      if (current.state === 'bound') {
        requireThat(current.native_workspace_id === nativeWorkspaceId && current.workspace_id === workspaceId,
          'unbind character workspace before rebinding');
        return current;
      }
      const next = {
        schema:workspaceBindingVersion, state:'bound', character_id:cache.root.character_id,
        native_workspace_id:nativeWorkspaceId, workspace_id:workspaceId,
        revision:current.revision+1, bound_at:boundAt, session_grants:[],
      };
      await this.#store.writeSidecar('workspace-binding.json', next, lock);
      return structuredClone(next);
    });
  }

  async unbindWorkspace({ expectedRevision, unboundAt = now() } = {}) {
    requireThat(Number.isSafeInteger(expectedRevision) && expectedRevision >= 0 && timestamp(unboundAt),
      'invalid character workspace unbind request');
    return this.#store.withStore(async (cache, lock) => {
      const saved = await this.#store.readSidecar('workspace-binding.json');
      const current = saved === undefined
        ? emptyWorkspaceBinding(cache.root.character_id)
        : validateWorkspaceBinding(saved, cache.root.character_id);
      requireThat(current.revision === expectedRevision, 'character workspace binding revision conflict');
      if (current.state === 'unbound') return current;
      const next = {
        schema:workspaceBindingVersion, state:'unbound', character_id:cache.root.character_id,
        native_workspace_id:null, workspace_id:null, revision:current.revision+1, unbound_at:unboundAt,
        session_grants:[],
      };
      await this.#store.writeSidecar('workspace-binding.json', next, lock);
      return structuredClone(next);
    });
  }

  async grantWorkspaceSession({ sessionId, expectedRevision, grantedAt = now() } = {}) {
    requireThat(identifier(sessionId) && Number.isSafeInteger(expectedRevision) &&
      expectedRevision >= 1 && timestamp(grantedAt), 'invalid character workspace session grant');
    return this.#store.withStore(async (cache, lock) => {
      const saved = await this.#store.readSidecar('workspace-binding.json');
      const current = saved === undefined
        ? emptyWorkspaceBinding(cache.root.character_id)
        : validateWorkspaceBinding(saved, cache.root.character_id);
      requireThat(current.state === 'bound' && current.revision === expectedRevision,
        'character workspace binding changed before session grant');
      if (current.session_grants.some(grant => grant.session_id === sessionId)) return current;
      requireThat(current.session_grants.length < 256, 'character workspace session grant limit reached');
      const next = {...current,session_grants:[...current.session_grants,
        {session_id:sessionId,binding_revision:current.revision,granted_at:grantedAt}]};
      await this.#store.writeSidecar('workspace-binding.json', next, lock);
      return structuredClone(next);
    });
  }

  async revokeWorkspaceSession({ sessionId, expectedRevision } = {}) {
    requireThat(identifier(sessionId) && Number.isSafeInteger(expectedRevision) &&
      expectedRevision >= 1, 'invalid character workspace session revocation');
    return this.#store.withStore(async (cache, lock) => {
      const saved = await this.#store.readSidecar('workspace-binding.json');
      const current = saved === undefined
        ? emptyWorkspaceBinding(cache.root.character_id)
        : validateWorkspaceBinding(saved, cache.root.character_id);
      requireThat(current.state === 'bound' && current.revision === expectedRevision,
        'character workspace binding changed before session revocation');
      const session_grants = current.session_grants.filter(grant => grant.session_id !== sessionId);
      if (session_grants.length === current.session_grants.length) return current;
      const next = {...current,session_grants};
      await this.#store.writeSidecar('workspace-binding.json', next, lock);
      return structuredClone(next);
    });
  }

  async readVisibleDiaries(options = {}) {
    const limit = Number.isInteger(options.limit) && options.limit > 0 ? Math.min(options.limit, 14) : 3;
    return this.#project(options, result => projectVisibleDiaries(result.events, result, limit));
  }

  async acquireVisibilityFence() {
    const { cache, release } = await this.#store.acquireReadFence();
    try {
      const l1 = await this.#l1();
      const head = heads(cache);
      return {
        character_id: cache.root.character_id,
        journal_seq: head.journal_seq,
        journal_head_hash: head.journal_head_hash,
        l1_head: l1.last_l1_head,
        l1_sync_status: l1.sync_status,
        checkCompiled(compiled) {
          const baseView = normalizeView(compiled?.view ?? {});
          // Evaluate visibility at current send time (never behind any newly committed
          // withdrawal/correction recorded between prompt compilation and transport dispatch).
          let liveNow = now();
          if (baseView.now > liveNow) liveNow = baseView.now;
          for (const row of cache.events) {
            if ((row.type === 'amendment' || row.type === 'correction_episode') && row.occurred_at > liveNow) {
              liveNow = row.occurred_at;
            }
          }
          const view = { ...baseView, now: liveNow };
          const live = project(cache.root, cache.events, l1, view);
          live.journal_revision = head.journal_seq;
          if (compiled?.l1_sync_status === 'synced' && live.l1_sync_status !== 'synced') {
            return { valid: false, reason: 'l1-sync-degraded', retracted_event_ids: [] };
          }
          const usableIds = new Set(live.usable.map(row => row.event_id));
          const expectedIds = Array.isArray(compiled?.compiled_event_ids) ? compiled.compiled_event_ids : [];
          const retractedEventIds = expectedIds.filter(id => !usableIds.has(id) || !live.active.has(id));
          if (retractedEventIds.length > 0) {
            return { valid: false, reason: 'event-retracted-or-hidden', retracted_event_ids: retractedEventIds };
          }
          if (Array.isArray(compiled?.diary_revisions) && compiled.diary_revisions.length > 0) {
            const liveDiaries = projectVisibleDiaries(cache.events, live, Math.max(3, compiled.diary_revisions.length));
            const liveByDay = new Map(liveDiaries.map(entry => [entry.day, entry.revision]));
            const changedDays = compiled.diary_revisions
              .filter(item => liveByDay.get(item.day) !== item.revision)
              .map(item => item.day);
            if (changedDays.length > 0) {
              return { valid: false, reason: 'diary-visibility-changed', retracted_event_ids: [], changed_days: changedDays };
            }
          }
          if (compiled?.journal_head_hash !== head.journal_head_hash || compiled?.l1_head !== l1.last_l1_head) {
            const recomputed = compileContext(live, compiled?.query ?? '', view);
            const recomputedSet = new Set(recomputed.compiled_event_ids);
            const missingIds = expectedIds.filter(id => !recomputedSet.has(id));
            if (missingIds.length > 0) {
              return { valid: false, reason: 'compiled-context-invalidated', retracted_event_ids: missingIds };
            }
            if ((compiled?.segments?.card && recomputed.segments.card !== compiled.segments.card)
                || (compiled?.segments?.note && recomputed.segments.note !== compiled.segments.note)) {
              return { valid: false, reason: 'compiled-context-changed', retracted_event_ids: [] };
            }
          }
          return {
            valid: true,
            journal_seq: head.journal_seq,
            journal_head_hash: head.journal_head_hash,
            l1_head: l1.last_l1_head,
            l1_sync_status: live.l1_sync_status,
          };
        },
        release,
      };
    } catch (error) {
      await release();
      throw error;
    }
  }

  async recall(query, options = {}) {
    return this.#project(options, result => recallEpisodes(result, query, result.view));
  }

  async exportDossier(options = {}) {
    return this.#project(options, ({ state, episodes, view }) => JSON.parse(canonical({
      schema: 'character/dossier@1', workspace_id: view.workspaceId,
      privacy_filter: view.routeView === 'local' ? 'local_safe' : 'remote_safe',
      semantic_state_hash: semanticStateHash(state), state,
      episodes: [...episodes.values()].map(({ event_id, payload, occurred_at }) => ({ event_id, payload, occurred_at })),
    })));
  }

  async checkImport(backupDirectory) {
    return this.#store.checkImport(backupDirectory);
  }

  async createArchive(destination) {
    return this.#store.createArchive(destination);
  }

  async #cursor() {
    const value = await this.#store.readSidecar('extraction-cursor.json') ?? { schema: cursorVersion, turns: {} };
    requireThat(value && value.schema === cursorVersion && value.turns &&
      Object.getPrototypeOf(value.turns) === Object.prototype, 'invalid extraction cursor');
    return value;
  }

  // Host evaluation is attached to the existing owner-recorded episode. No second
  // episode, control event, or independent role-state store may be created.
  #hostAnchor(cache, task) {
    const row = cache.byId.get(task.anchorEventId);
    const turn = task.turn;
    requireThat(row?.type === 'episode' && row.source_kind === 'user_stated' &&
      row.idempotency_key.startsWith('owner:dsh-turn-') &&
      (!task.anchorOwnerKey || row.idempotency_key === 'owner:' + task.anchorOwnerKey) &&
      row.scope === 'workspace' && row.workspace_id === turn.workspace_id &&
      row.occurred_at === turn.occurred_at && row.domain === turn.domain &&
      row.sensitivity === 'normal' && turn.sensitivity === 'normal', 'invalid host evaluation anchor');
    const { type, payload, source_kind, evidence, depends_on, derived_from, resolves, facts } = row;
    validateCandidate({ type, payload, source_kind, evidence, depends_on, derived_from, resolves, facts },
      turn, { owner: true });
    return row;
  }

  async #hostAnchorUsable(cache, task) {
    this.#hostAnchor(cache, task);
    const l1 = await this.#l1();
    // Check at current visibility, not the original turn's historical timestamp.
    const at = cache.events.reduce((latest, row) =>
      row.occurred_at > latest ? row.occurred_at : latest,
      task.turn.occurred_at > now() ? task.turn.occurred_at : now());
    const view = { ...withScope(task.turn), routeView: 'remote', now: at, l1Head: l1.last_l1_head };
    const live = project(cache.root, cache.events, l1, view);
    return live.episodes.has(task.anchorEventId) && live.active.has(task.anchorEventId);
  }

  #hostCandidate(candidate, task) {
    const hostContinuity = task.extractorVersion === nativeResultVersion;
    const validated = validateCandidate(candidate, task.turn, { hostContinuity });
    requireThat(['appraisal', 'interest_event', 'relation_note', 'opinion_event'].includes(validated.type) ||
      hostContinuity && validated.type === 'continuity_note', 'unsupported host evaluation candidate');
    requireThat(validated.type !== 'continuity_note' || validated.payload.episode_id === task.anchorEventId,
      'continuity note must reference its host episode');
    requireThat(validated.type !== 'appraisal' || validated.payload.episode_id === task.anchorEventId,
      'appraisal must reference its host episode');
    requireThat(validated.type !== 'relation_note' || validated.payload.op === 'note_update',
      'host evaluator cannot change relationship controls');
    validated.derived_from = [...new Set([...validated.derived_from, task.anchorEventId])];
    return validateCandidate(validated, task.turn, { hostContinuity });
  }

  // Trusted in-process host intake for an ALREADY obtained structured model result.
  // This is not a Provider, dispatch API, model tool or permission grant. It
  // never calls a model. The caller must independently authenticate provenance
  // and authorization before invoking it. Native chat reflection must pass an explicit live authorization callback.
  async ingestHostModelEvaluation(turnInput, anchorEventId, result, appraiserInput, { signal, reflection = null, authorize = reflection === null ? () => true : null } = {}) {
    requireThat(signal === undefined || signal instanceof AbortSignal, 'invalid host evaluation signal');
    signal?.throwIfAborted();
    const turn = validateTurn(turnInput);
    const appraiser = structuredClone(appraiserInput);
    requireThat(typeof authorize === 'function' && authorize(), 'role reflection authorization unavailable');
    requireThat(validAppraiserMeta(appraiser), 'invalid host model appraiser');
    requireThat(!/^role-chat-reflection-(?:cloud|local)@1$/u.test(appraiser.prompt_version), 'reserved appraiser version');
    if (reflection !== null) {
      reflection = structuredClone(reflection);
      requireThat(['cloud','local'].includes(reflection.visibility) &&
        Array.isArray(reflection.eventIds) && reflection.eventIds.length <= 128 && reflection.eventIds.every(identifier) &&
        Array.isArray(reflection.memoryIds) && reflection.memoryIds.length <= 32 && reflection.memoryIds.every(memoryId), 'invalid reflection lineage');
      appraiser.prompt_version = 'role-chat-reflection-' + reflection.visibility + '@1';
    }
    assertNoSensitiveText(appraiser);
    requireThat(turn.scope === 'workspace' && turn.sensitivity === 'normal' &&
      identifier(anchorEventId) && Array.isArray(result) && result.length <= 16,
      'invalid native host evaluation');
    return this.#store.withStore(async (cache, lock) => {
      signal?.throwIfAborted();
      const key = turnKey(cache.root, turn, nativeResultVersion);
      const fingerprint = turnFingerprint(turn);
      const task = { key, fingerprint, turn, anchorEventId, extractorVersion: nativeResultVersion,
        workspace_id: turn.workspace_id };
      this.#hostAnchor(cache, task);
      const cursor = await this.#cursor();
      const prior = cursor.turns[key];
      const candidates = structuredClone(result).map(candidate => this.#hostCandidate(candidate, task));
      const result_digest = hash({ candidates, appraiser, ...(reflection ? { reflection } : {}) });
      const terminal = { key, fingerprint, anchorEventId, extractorVersion: nativeResultVersion,
        workspace_id: turn.workspace_id, result_digest };
      if (prior) {
        requireThat(prior.extractorVersion === nativeResultVersion && prior.fingerprint === fingerprint &&
          prior.anchorEventId === anchorEventId && prior.result_digest === result_digest,
          'native result idempotency conflict');
        if (prior.status === 'done' || prior.status === 'cancelled') {
          return { key, status: prior.status, event_ids: [...prior.event_ids] };
        }
        requireThat(prior.status === 'native_prepared', 'invalid native result cursor');
      }
      if (!await this.#hostAnchorUsable(cache, task)) {
        cursor.turns[key] = { ...terminal, status: 'cancelled', event_ids: [] };
        await this.#store.writeSidecar('extraction-cursor.json', cursor, lock);
        return { key, status: 'cancelled', event_ids: [] };
      }
      signal?.throwIfAborted();
      requireThat(authorize(), 'role reflection authorization unavailable');
      if (reflection) {
        const l1 = await this.#l1();
        const at = cache.events.reduce((latest, row) => row.occurred_at > latest ? row.occurred_at : latest, now());
        const live = project(cache.root, cache.events, l1, { ...withScope(turn), now: at,
          routeView: reflection.visibility === 'cloud' ? 'remote' : 'local', roleReflection: true, l1Head: l1.last_l1_head });
        requireThat(reflection.eventIds.every(id => live.active.has(id) && live.usable.some(row => row.event_id === id)), 'reflection source unavailable');
        requireThat(!reflection.memoryIds.length || live.l1_sync_status === 'synced', 'reflection memory sources unverifiable');
      }
      // Persist the digest before appending. A crash between journal and cursor
      // cannot permit a different candidate batch to reuse the same turn key.
      // No new transcript copy or model response is written to this cursor.
      const event_ids = await this.#append(cache, lock, turn, candidates,
        candidates.map((_, index) => key + ':' + index), appraiser, async () => {
          signal?.throwIfAborted();
          requireThat(authorize(), 'role reflection authorization unavailable');
          // Only reserve a digest AFTER every candidate has passed historical
          // validation. Rejected candidates must not poison retries for a turn.
          if (!prior) {
            cursor.turns[key] = { ...terminal, status: 'native_prepared' };
            await this.#store.writeSidecar('extraction-cursor.json', cursor, lock);
          }
          signal?.throwIfAborted();
          requireThat(authorize(), 'role reflection authorization unavailable');
        }, reflection);
      cursor.turns[key] = { ...terminal, status: 'done', event_ids };
      await this.#store.writeSidecar('extraction-cursor.json', cursor, lock);
      return { key, status: 'done', event_ids };
    });
  }

  async queueCompleted(turnInput, extractorVersion = 'extract@1', { anchorEventId = null, anchorOwnerKey = null } = {}) {
    requireThat(extractorVersion !== nativeResultVersion, 'native result uses trusted host intake');
    const turn = validateTurn(turnInput);
    if (anchorOwnerKey !== null) requireThat(anchorEventId === null && identifier(anchorOwnerKey) &&
      anchorOwnerKey.startsWith('dsh-turn-') && turn.scope === 'workspace' && turn.sensitivity === 'normal',
      'invalid host owner anchor key');
    requireThat(typeof extractorVersion === 'string' && /^[A-Za-z0-9_@.-]{1,64}$/.test(extractorVersion), 'invalid extractor version');
    return this.#store.withStore(async (cache, lock) => {
      const key = turnKey(cache.root, turn, extractorVersion);
      const fingerprint = turnFingerprint(turn);
      const cursor = await this.#cursor(), existing = cursor.turns[key];
      if (existing) {
        requireThat(existing.fingerprint === fingerprint &&
          (anchorOwnerKey !== null
            ? existing.anchorOwnerKey === anchorOwnerKey ||
              (!existing.anchorOwnerKey && existing.anchorEventId &&
                cache.byKey.get('owner:' + anchorOwnerKey)?.event_id === existing.anchorEventId)
            : !existing.anchorOwnerKey && (existing.anchorEventId ?? null) === anchorEventId),
          'completed turn idempotency conflict');
        return key;
      }
      const existingAnchor = anchorOwnerKey ? cache.byKey.get('owner:' + anchorOwnerKey)?.event_id : anchorEventId;
      const anchor = { ...(existingAnchor ? { anchorEventId: existingAnchor } : {}), ...(anchorOwnerKey ? { anchorOwnerKey } : {}) };
      const task = { key, fingerprint, turn, extractorVersion, ...anchor, workspace_id: turn.workspace_id };
      if (existingAnchor) this.#hostAnchor(cache, task);
      const eligible = providerBatches([task]).length && (!existingAnchor || await this.#hostAnchorUsable(cache, task));
      // Persist evaluation intent BEFORE the owner append. An intent cannot create
      // an episode: only an already committed, verified S3 owner row can bind it.
      cursor.turns[key] = eligible ? { ...task, status: anchorOwnerKey && !existingAnchor ? 'awaiting_anchor' : 'pending' } :
        { key, fingerprint, ...anchor, workspace_id: turn.workspace_id, status: 'skipped', event_ids: [] };
      await this.#store.writeSidecar('extraction-cursor.json', cursor, lock);
      return key;
    });
  }

  async #commitExtracted(key) {
    return this.#store.withStore(async (cache, lock) => {
      const cursor = await this.#cursor(), task = cursor.turns[key];
      if (task?.status !== 'prepared') return;
      requireThat(turnFingerprint(task.turn) === task.fingerprint, 'extraction cursor evidence mismatch');
      const turn = validateTurn(task.turn);
      validateProvider({ kind: task.provider_kind, meta: task.appraiser });
      requireThat(Array.isArray(task.candidates) && task.candidates.length <= 16, 'invalid extraction candidates');
      if (task.anchorEventId && !await this.#hostAnchorUsable(cache, task)) {
        cursor.turns[key] = { key, fingerprint: task.fingerprint, anchorEventId: task.anchorEventId,
          ...(task.anchorOwnerKey ? { anchorOwnerKey: task.anchorOwnerKey } : {}), workspace_id: task.turn.workspace_id, status: 'cancelled', event_ids: [] };
        await this.#store.writeSidecar('extraction-cursor.json', cursor, lock);
        return;
      }
      const candidates = task.candidates.map(candidate => task.anchorEventId
        ? this.#hostCandidate(candidate, task) : validateCandidate(candidate, turn));
      const event_ids = await this.#append(cache, lock, turn, candidates, candidates.map((_, index) => key + ':' + index), task.appraiser);
      cursor.turns[key] = { key, fingerprint: task.fingerprint, ...(task.anchorEventId ? { anchorEventId: task.anchorEventId } : {}),
        ...(task.anchorOwnerKey ? { anchorOwnerKey: task.anchorOwnerKey } : {}), workspace_id: turn.workspace_id, status: 'done', event_ids };
      await this.#store.writeSidecar('extraction-cursor.json', cursor, lock);
    });
  }

  async drain(provider, { hostKey = null } = {}) {
    return this.#drain(provider, hostKey, true);
  }

  async #drain(provider, hostKey, reportStatus, { signal, timeoutMs = hostEvaluationTimeoutMs } = {}) {
    signal?.throwIfAborted();
    if (provider !== undefined) {
      validateProvider(provider);
      requireThat(typeof provider.extract === 'function', 'Provider.extract is required');
    }
    if (hostKey !== null) requireThat(provider?.kind === 'fixture', 'host evaluation requires explicit fixture Provider');
    const tasks = await this.#store.withStore(async (cache, lock) => {
      const cursor = await this.#cursor();
      // Host task keys are the cursor's own keys. Do not enumerate the whole
      // historical cursor once for every host evaluation.
      const selected = hostKey === null
        ? Object.values(cursor.turns).filter(task => !task.anchorEventId && !task.anchorOwnerKey)
        : Object.hasOwn(cursor.turns, hostKey)
          ? [cursor.turns[hostKey]].filter(task => task?.anchorEventId && task.key === hostKey)
          : [];
      for (const task of selected) {
        if (!task.anchorEventId || !['pending', 'prepared'].includes(task.status)) continue;
        requireThat(turnFingerprint(task.turn) === task.fingerprint, 'extraction cursor evidence mismatch');
        if (!await this.#hostAnchorUsable(cache, task)) {
          cursor.turns[task.key] = { key: task.key, fingerprint: task.fingerprint, anchorEventId: task.anchorEventId,
            ...(task.anchorOwnerKey ? { anchorOwnerKey: task.anchorOwnerKey } : {}), workspace_id: task.turn.workspace_id, status: 'cancelled', event_ids: [] };
          task.status = 'cancelled';
          await this.#store.writeSidecar('extraction-cursor.json', cursor, lock);
        }
      }
      return selected;
    });
    for (const task of tasks.filter(item => item.status === 'prepared')) {
      signal?.throwIfAborted();
      await this.#commitExtracted(task.key);
    }
    if (!provider) return reportStatus ? this.extractionStatus() : undefined;
    const pending = tasks.filter(item => item.status === 'pending' &&
      (item.turn.sensitivity === 'normal' || provider.kind === 'fixture'));
    for (const task of pending) {
      requireThat(turnFingerprint(task.turn) === task.fingerprint, 'extraction cursor evidence mismatch');
      validateTurn(task.turn);
    }
    const pendingByKey = new Map(pending.map(task => [task.key, task]));
    const batches = providerBatches(pending);
    for (const bucket of batches) {
      for (let offset = 0; offset < bucket.length; offset += 8) {
        const batch = bucket.slice(offset, offset + 8);
        const requests = structuredClone(batch.map(item => {
          const anchor = pendingByKey.get(item.key)?.anchorEventId;
          return anchor ? { ...item, anchor_event_id: anchor } : item;
        }));
        const result = hostKey === null ? await provider.extract(requests)
          : await extractHostFixture(provider, requests, signal, timeoutMs);
        signal?.throwIfAborted();
        requireThat(Array.isArray(result) && result.length === batch.length &&
          new Set(result.map(output => output?.key)).size === result.length, 'invalid Provider batch response');
        const prepared = result.map(output => {
          requireThat(output && Object.keys(output).length === 2 && batch.some(item => item.key === output.key) &&
            Array.isArray(output.candidates) && output.candidates.length <= 16, 'invalid Provider turn response');
          const task = pendingByKey.get(output.key);
          const candidates = output.candidates.map(candidate => task.anchorEventId
            ? this.#hostCandidate(candidate, task) : validateCandidate(candidate, task.turn));
          return { ...task, status: 'prepared', candidates, appraiser: structuredClone(provider.meta), provider_kind: provider.kind };
        });
        await this.#store.withStore(async (_cache, lock) => {
          const cursor = await this.#cursor();
          signal?.throwIfAborted();
          for (const item of prepared) {
            if (cursor.turns[item.key]?.status === 'pending') cursor.turns[item.key] = item;
          }
          await this.#store.writeSidecar('extraction-cursor.json', cursor, lock);
        });
        for (const item of prepared) {
          signal?.throwIfAborted();
          await this.#commitExtracted(item.key);
        }
      }
    }
    return reportStatus ? this.extractionStatus() : undefined;
  }

  // Each host task is isolated so a failed fixture or invalid candidate does not
  // block later tasks. Failed pending/prepared tasks remain available for retry.
  async drainHostEvaluations(provider, { signal, timeoutMs = hostEvaluationTimeoutMs } = {}) {
    requireThat(signal === undefined || signal instanceof AbortSignal, 'invalid host evaluation signal');
    requireThat(Number.isInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= 120_000,
      'invalid host evaluation timeout');
    signal?.throwIfAborted();
    validateProvider(provider);
    requireThat(provider.kind === 'fixture' && typeof provider.extract === 'function',
      'host evaluation requires explicit fixture Provider');
    const { keys, invalidIntents } = await this.#store.withStore(async (cache, lock) => {
      const cursor = await this.#cursor();
      let changed = false, invalidIntents = 0;
      for (const task of Object.values(cursor.turns)) {
        if (task.status !== 'awaiting_anchor' || !task.anchorOwnerKey) continue;
        const anchor = cache.byKey.get('owner:' + task.anchorOwnerKey);
        if (!anchor) continue; // L0 replay is required if the owner append itself never committed.
        try {
          requireThat(turnFingerprint(task.turn) === task.fingerprint, 'extraction cursor evidence mismatch');
          validateTurn(task.turn);
          const bound = { ...task, anchorEventId: anchor.event_id };
          cursor.turns[task.key] = await this.#hostAnchorUsable(cache, bound) ? { ...bound, status: 'pending' } :
            { key: task.key, fingerprint: task.fingerprint, anchorEventId: anchor.event_id,
              anchorOwnerKey: task.anchorOwnerKey, workspace_id: task.turn.workspace_id, status: 'cancelled', event_ids: [] };
          changed = true;
        } catch { invalidIntents += 1; }
      }
      if (changed) await this.#store.writeSidecar('extraction-cursor.json', cursor, lock);
      return { invalidIntents, keys: Object.values(cursor.turns)
        .filter(task => task.anchorEventId && ['pending', 'prepared'].includes(task.status)).map(task => task.key) };
    });
    let failed = invalidIntents;
    for (const hostKey of keys) {
      if (signal?.aborted) break;
      // The caller needs one final aggregate status, not a complete list after
      // every task. All task-level commits still re-read and validate the cursor.
      try { await this.#drain(provider, hostKey, false, { signal, timeoutMs }); }
      catch { failed += 1; }
    }
    return { failed, tasks: await this.extractionStatus() };
  }

  async extractionStatus({ workspaceId } = {}) {
    requireThat(workspaceId === undefined || identifier(workspaceId), 'invalid extraction status workspace');
    return this.#store.withStore(async () => Object.values((await this.#cursor()).turns)
      // Legacy terminal cursor rows without a workspace are omitted from scoped views.
      .filter(task => workspaceId === undefined || (task.workspace_id ?? task.turn?.workspace_id) === workspaceId)
      .map(({ key, status, event_ids }) => ({ key, status, event_ids: event_ids ?? [] })));
  }

  async chat(provider, turnInput, query, options = {}) {
    validateProvider(provider);
    requireThat(typeof provider.chat === 'function', 'Provider.chat is required');
    const turn = validateTurn(turnInput);
    requireThat(options.workspaceId === undefined || options.workspaceId === turn.workspace_id, 'chat workspace mismatch');
    const view = { ...options, workspaceId: turn.workspace_id,
      routeView: provider.kind === 'fixture' ? options.routeView ?? 'remote' : 'remote' };
    const classified = providerBatches([{ key: 'chat', turn }]).flat()[0]?.turn ??
      // Greetings may be ignored by extraction and still need a chat response.
      (turn.sensitivity === 'normal' && turn.messages.map(({ text, allowed_spans, speaker }) =>
        ({ speaker, spans: allowed_spans.map(span => ({ text: text.slice(span.start_offset, span.end_offset) })) })));
    if (!classified || turn.sensitivity !== 'normal' && provider.kind !== 'fixture') {
      return { reply: null, extraction: 'not-sent' };
    }
    assertNoSensitiveText(query ?? '');
    const envelope = await this.compile(query, view);
    const reply = await provider.chat({ context: envelope.xml, messages: classified.messages ?? classified });
    requireThat(typeof reply === 'string' && reply.length > 0 && reply.length <= 8192, 'invalid Provider chat response');
    assertNoSensitiveText(reply);
    const key = await this.queueCompleted(turn);
    return { reply, extraction: 'queued', key };
  }
}

function projectVisibleDiaries(events, projection, limit = 3) {
  const scope = projection.view.workspaceId;
  if (!scope) return [];
  const markers = projection.usable
    .filter(row => row.type === 'sandbox_diary' && row.workspace_id === scope && row.payload.audience !== 'workbench' && projection.active.has(row.event_id))
    .sort((left, right) => String(right.payload?.day ?? '').localeCompare(String(left.payload?.day ?? '')))
    .slice(0, limit);
  if (!markers.length) return [];
  const usableIds = new Set(projection.usable.map(row => row.event_id));
  const tasks = new Map();
  for (const row of events) {
    if (row.type !== 'sandbox_activity' || row.workspace_id !== scope) continue;
    const p = row.payload;
    if (p.op === 'plan') {
      tasks.set(row.event_id, { id: row.event_id, source: p.source, topic: p.topic, created: row.occurred_at, rows: [row], receiptAt: null, receiptId: null });
    } else {
      const task = tasks.get(p.task_id);
      if (!task) continue;
      task.rows.push(row);
      if (p.op === 'receipt') { task.receiptAt = row.occurred_at; task.receiptId = row.event_id; }
    }
  }
  const visibleTasks = [...tasks.values()].filter(task =>
    projection.episodes.has(task.source) && task.rows.every(row => usableIds.has(row.event_id)));
  return markers.map(marker => {
    const dayOf = stamp => !stamp ? '' : calendarDay(stamp, marker.payload.zone ?? 'UTC');
    const day = marker.payload.day;
    const onDay = row => row.workspace_id === scope && dayOf(row.occurred_at) === day;
    const recorded_experiences = [...projection.episodes.values()].filter(onDay)
      .map(row => ({ id: row.event_id, kind: row.source_kind, title: row.payload.title }));
    const simulated_feelings = projection.usable
      .filter(row => row.type === 'appraisal' && onDay(row) && projection.episodes.has(row.payload.episode_id))
      .map(row => ({ id: row.event_id, cause: row.payload.episode_id, labels: row.payload.emotions.map(item => item.label) }));
    const inferences = visibleTasks.filter(task => dayOf(task.created) === day)
      .map(task => ({ plan: task.id, source: task.source, topic: task.topic, kind: 'interest-suggestion' }));
    const plans = visibleTasks.filter(task => dayOf(task.created) === day && (!task.receiptAt || dayOf(task.receiptAt) > day))
      .map(task => ({ id: task.id, source: task.source, topic: task.topic, kind: 'planned-not-completed-on-this-day' }));
    // A completed activity is backed by a visible receipt, not generated prose.
    // Keep raw receipt hashes/bytes out of the host-facing summary.
    const completed_activities = visibleTasks.filter(task => dayOf(task.receiptAt) === day)
      .map(task => ({ id: task.receiptId, task_id: task.id, source: task.source, topic: task.topic,
        completed_at: task.receiptAt, kind: 'receipt-backed' }));
    const subjective_reflections = projection.usable.filter(row => onDay(row) &&
      ['relation_note', 'opinion_event', 'interest_event'].includes(row.type))
      .map(row => ({ id: row.event_id, kind: row.source_kind, type: row.type,
        text: row.payload.note_text ?? row.payload.new_position ?? row.payload.position ?? row.payload.topic }));
    const body = { day, zone: marker.payload.zone ?? 'UTC', recorded_experiences, simulated_feelings,
      inferences, plans, completed_activities, subjective_reflections };
    const source_event_ids = [...new Set([
      marker.event_id,
      ...recorded_experiences.map(item => item.id),
      ...simulated_feelings.flatMap(item => [item.id, item.cause]),
      ...inferences.flatMap(item => [item.plan, item.source]),
      ...plans.flatMap(item => [item.id, item.source]),
      ...completed_activities.flatMap(item => [item.id, item.task_id, item.source]),
      ...subjective_reflections.map(item => item.id),
    ])].sort();
    return { ...body, event_id: marker.event_id, source_event_ids, revision: hash(body) };
  });
}

function makeSnapshot(cache, l1, view, state) {
  return { schema: snapshotVersion, character_id: cache.root.character_id, lineage_id: cache.root.lineage_id,
    ...heads(cache), route_view: view.routeView, workspace_id: view.workspaceId,
    l1_watermark: l1.last_l1_head, rule_version: RULE_SET_V1.version, semantic_state_hash: semanticStateHash(state),
    computed_at: view.now, domain: view.domain, state };
}

function snapshotMatches(saved, expected) {
  if (!saved) return false;
  try {
    return ['schema', 'character_id', 'lineage_id', 'computed_at', 'domain', 'journal_seq', 'journal_head_hash',
      'route_view', 'workspace_id', 'l1_watermark', 'rule_version', 'semantic_state_hash'].every(key => saved[key] === expected[key]) &&
      semanticStateHash(saved.state) === saved.semantic_state_hash;
  } catch {
    return false;
  }
}

// Implementors receive only admitted spans. Fixture methods must be in-process and offline.
export class FakeProvider {
  constructor({ extract, chat = () => 'Synthetic reply', model = 'fixture' }) {
    this.kind = 'fixture';
    this.meta = { provider: 'fake-provider', model, prompt_version: 'extract@1', calibration_version: null };
    this.extract = extract;
    this.chat = chat;
  }
}

export class LoopbackProvider {
  constructor(endpoint, model) {
    requireThat(typeof endpoint === 'string' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/v1\/character$/.test(endpoint) &&
      typeof model === 'string' && model.trim() && model.length <= 128, 'explicit loopback Provider required');
    this.kind = 'loopback';
    this.meta = { provider: 'loopback', model, prompt_version: 'extract@1', calibration_version: null };
    const url = new URL(endpoint);
    this.extract = turns => loopback(url, { action: 'extract', model, turns });
    this.chat = async payload => (await loopback(url, { action: 'chat', model, ...payload })).reply;
  }
}

function loopback(url, payload) {
  const body = JSON.stringify(payload);
  requireThat(Buffer.byteLength(body) <= 131_072, 'loopback request exceeds budget');
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: 'POST', agent: false, signal: AbortSignal.timeout(15_000),
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, response => {
      const chunks = [];
      let length = 0;
      response.on('error', reject);
      response.on('data', chunk => {
        length += chunk.length;
        if (length > 131_072) response.destroy(new Error('loopback response exceeds budget'));
        else chunks.push(chunk);
      });
      response.on('end', () => {
        try {
          requireThat(response.statusCode === 200, 'loopback Provider refused request');
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}
