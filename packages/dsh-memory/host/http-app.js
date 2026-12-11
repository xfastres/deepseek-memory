// HTTP application for the memory Host half.
//
// Handlers are plain functions over (req, res) so they can be exercised
// headlessly. `index.js` binds them to `webServer` routes; the fence and the
// JSON body limits live here so every route shares one policy.
//
// Ordering matters for safety: the Host routes exist before the browser uses
// them. The page keeps its local store until switching over is verified, so a
// wrong route here costs a 404, not lost memories.

import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { EngineError, scanSecrets } from '../../memory-engine/src/index.js';

import { classifyCandidates } from './classification.js';
import { evaluateCandidatePolicies } from './policy.js';
import { toLedgerType } from './memory-types.js';
import { CORRECTION_KINDS } from './corrections.js';
import { narrowingRequest } from './narrowing.js';
import { AUTO_ACCEPT_TYPE_CHOICES, INFERENCE_POLICIES, createEffectiveSettingsReader, loadSettings, writeSettings } from './settings.js';
import { isOpenCandidateStatus, PROPOSAL_ACTIONS } from './runtime-store.js';

import { ID_RE, validateSourceRef } from '../../provider-git-ledger/src/schema.js';
import { createLedgerService, toApiError } from './ledger-service.js';
import { createMemoryWriter } from './memory-writer.js';
import { applyMigration, planMemoryMigration } from './migration.js';
import { createRuntimeStore } from './runtime-store.js';
import { createEvidenceResolver } from './session-evidence.js';

export const API_PREFIX = '/api/dsh-memory';
export const CHARACTER_WORKSPACE_PATH = `${API_PREFIX}/character/workspace`;
export const WRITE_TOKEN_HEADER = 'x-dsh-memory-token';
const SETTINGS_CHOICES = { autoAcceptTypes: AUTO_ACCEPT_TYPE_CHOICES, inferencePolicies: INFERENCE_POLICIES };
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function writeJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function isLoopbackHost(hostHeader) {
  if (typeof hostHeader !== 'string') return false;
  try {
    return LOOPBACK_HOSTNAMES.has(new URL(`http://${hostHeader}`).hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Read fence: loopback socket, loopback Host, and no cross-site provenance. */
export function isTrustedRead(req) {
  if (!req || typeof req !== 'object') return false;
  const remote = req.socket && req.socket.remoteAddress;
  if (!LOOPBACK_ADDRESSES.has(remote)) return false;
  const headers = req.headers || {};
  if (!isLoopbackHost(headers.host)) return false;
  if (headers['sec-fetch-site'] === 'cross-site') return false;
  if (typeof headers.origin !== 'string') return true;
  try {
    return new URL(headers.origin).host === new URL(`http://${headers.host}`).host;
  } catch {
    return false;
  }
}

/**
 * Write fence: the same check as reads, deliberately.
 *
 * This mirrors the shipped task board's `isLoopbackRequest`, which guards its
 * ledger with exactly these checks and no extra browser marker. An extra
 * marker requirement would refuse writes from a shell that does not send
 * `Origin`, while reads kept working — a half-broken panel that is worse than
 * either choice. What still stops a hostile page is the cross-site check here,
 * the JSON content type (which forces a CORS preflight cross-origin), and the
 * web server's authentication layer in front of every route.
 */
export const isTrustedWrite = isTrustedRead;

// Browser reading is not a scheduler, and cannot select another character,
// storage root, or model. The registered sibling supplies the local view only.
export function createCharacterWorkspaceHandler(getReader, authorizeWrite = null) {
  return async (req, res) => {
    if (req.method === 'POST') {
      const reader = getReader();
      if (!reader?.createRole || typeof authorizeWrite !== 'function') {
        writeJson(res, 405, {ok:false,error:'method-not-allowed'}); return;
      }
      if (!authorizeWrite(req,res)) return;
      if (!requiresJson(req)) {writeJson(res,415,{ok:false,error:'json-required'});return;}
      let body;
      try {
        if (new URL(req.url ?? CHARACTER_WORKSPACE_PATH,'http://127.0.0.1').search) throw new Error('unexpected query');
        body = await readWriteBody(req);
      } catch {writeJson(res,400,{ok:false,error:'invalid-role-setup'});return;}
      if (getReader() !== reader) {writeJson(res,503,{ok:false,error:'character-workspace-unavailable'});return;}
      try {
        const role = await reader.createRole(body);
        if (getReader() !== reader) {writeJson(res,503,{ok:false,error:'character-workspace-unavailable'});return;}
        writeJson(res,201,{ok:true,role});
      } catch (error) {
        const code = error?.code;
        const status = code==='invalid-role-setup'?400:code==='role-exists-or-busy'?409:503;
        writeJson(res,status,{ok:false,error:status===503?'character-workspace-unavailable':code});
      }
      return;
    }
    if (req.method !== 'GET') {
      writeJson(res, 405, { ok: false, error: 'method-not-allowed' });
      return;
    }
    if (!isTrustedRead(req)) {
      writeJson(res, 403, { ok: false, error: 'forbidden' });
      return;
    }
    const options = {};
    try {
      const params = new URL(req.url ?? CHARACTER_WORKSPACE_PATH, 'http://127.0.0.1').searchParams;
      for (const [key, value] of params) {
        if (Object.hasOwn(options, key)) throw new Error('duplicate');
        if (key === 'day' || key === 'before') {
          if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)
            || new Date(value + 'T00:00:00.000Z').toISOString().slice(0, 10) !== value) throw new Error('date');
          options[key] = value;
        } else if (key === 'limit' && /^(?:[1-9]|[12][0-9]|30)$/u.test(value)) {
          options.limit = Number(value);
        } else if (key === 'includeWorkspaces' && value === '1') {
          options.includeWorkspaces = true;
        } else {
          throw new Error('option');
        }
      }
    } catch {
      writeJson(res, 400, { ok: false, error: 'invalid-character-workspace-request' });
      return;
    }
    const reader = getReader();
    const unavailable = () => writeJson(res, 503, { ok: false, error: 'character-workspace-unavailable' });
    if (typeof reader !== 'function') { unavailable(); return; }
    let workspace;
    try {
      workspace = await reader(options);
    } catch {
      unavailable();
      return;
    }
    if (getReader() !== reader || workspace == null || typeof workspace !== 'object' || Array.isArray(workspace)) {
      unavailable();
      return;
    }
    writeJson(res, 200, { ok: true, workspace });
  };
}

export async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('body too large'), { status: 413, error: 'too-large' });
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not an object');
    }
    return parsed;
  } catch {
    throw Object.assign(new Error('invalid json'), { status: 400, error: 'invalid-json' });
  }
}

function requiresJson(req) {
  const contentType = (req.headers && req.headers['content-type']) || '';
  return typeof contentType === 'string' && contentType.split(';', 1)[0].trim().toLowerCase() === 'application/json';
}

async function readWriteBody(req) {
  const body = await readJsonBody(req);
  const category = scanSecrets(body);
  if (category) throw new EngineError('SECRET_DETECTED', { category });
  return body;
}

/**
 * Build the memory application.
 *
 * @param {object} options
 * @param {string} options.dataDir absolute plugin data directory
 * @param {object} [options.sessionQuery] Host session query service, for evidence
 * @param {() => Date} [options.now]
 * @param {boolean} [options.allowUnverified] test-only: permit ledger writes when
 *   sessionQuery is missing. Production always leaves this false.
 * @param {string} [options.writeToken] test-only override for the write token
 */
export function createMemoryApp(options = {}) {
  const { dataDir, sessionQuery, now, allowUnverified = false, writeToken: writeTokenOption, engineOptions } = options;
  const settings = options.settingsReader ?? createEffectiveSettingsReader(dataDir);
  if (typeof dataDir !== 'string' || dataDir === '') throw new Error('dataDir is required');
  const writeToken = typeof writeTokenOption === 'string' && writeTokenOption !== ''
    ? writeTokenOption
    : randomBytes(32).toString('hex');
  const runtime = createRuntimeStore({ root: join(dataDir, 'runtime'), now });
  const evidence = sessionQuery && typeof sessionQuery.listEvents === 'function'
    ? createEvidenceResolver({ sessionQuery })
    : null;
  const evidenceRequired = allowUnverified !== true;
  const service = createLedgerService({
    ...engineOptions,
    root: join(dataDir, 'ledger'),
    keepOpen: true,
    now,
    verifyEvidence: evidence === null ? undefined : refs => evidence.verify(refs),
  });
  const writer = createMemoryWriter({ service, now });

  function fail(res, error) {
    const mapped = typeof error?.status === 'number' && typeof error.error === 'string' ? error : toApiError(error);
    const { status, error: label, code, category } = mapped;
    writeJson(res, status, { ok: false, error: label, code, category });
  }

  function uiOptions(body) {
    return {
      workspaceId: body.workspaceId, idempotencyKey: body.idempotencyKey,
      allowDeclassify: body.allowDeclassify, allowScopeChange: body.allowScopeChange,
    };
  }

  function editFields(body) {
    return {
      content: body.content, type: body.type, scope: body.scope, tier: body.tier,
      sensitivity: body.sensitivity, valid_to: body.valid_to, tags: body.tags,
      entities: body.entities, reason: body.reason, reason_kind: body.reason_kind,
    };
  }

  function runtimeFail(res, error) {
    if (error instanceof EngineError) { fail(res, error); return; }
    if (error && typeof error.code === 'string') {
      const status = error.code === 'missing' ? 404
        : error.code === 'duplicate' ? 409
          : error.code === 'no-evidence' || error.code === 'empty' || error.code === 'invalid-kind' || error.code === 'invalid-type' ? 422
            : error.code === 'busy' ? 503
              : 500;
      writeJson(res, status, { ok: false, error: error.code });
      return;
    }
    fail(res, error);
  }

  /**
   * Loopback fence plus the write token published by /state.
   *
   * The token is not a secret from a local process — /state is already readable
   * on loopback — it is what a hostile page cannot obtain: a cross-origin fetch
   * may not read /state's body, and attaching this custom header forces a
   * preflight the Host never approves. So a page the user happens to visit
   * cannot drive a formal write from their own browser.
   */
  function authorizeWrite(req, res) {
    if (!isTrustedWrite(req)) {
      writeJson(res, 403, { ok: false, error: 'forbidden' });
      return false;
    }
    const headers = req.headers || {};
    const presented = headers[WRITE_TOKEN_HEADER];
    if (typeof presented !== 'string' || presented === '' || presented !== writeToken) {
      writeJson(res, 401, { ok: false, error: 'unauthorized' });
      return false;
    }
    return true;
  }

  /** Formal ledger writes need a live evidence verifier unless a test opts out. */
  function ensureEvidenceAvailable(res) {
    if (evidenceRequired && evidence === null) {
      writeJson(res, 503, { ok: false, error: 'evidence-unavailable' });
      return false;
    }
    return true;
  }

  function requireBaseChangeId(value, res) {
    if (typeof value !== 'string' || value.trim() === '') {
      writeJson(res, 400, { ok: false, error: 'missing-base' });
      return false;
    }
    return true;
  }

  /**
   * Resolve evidence without letting a service failure become a 500.
   *
   * A session that does not exist makes `sessionQuery` throw, and that is a
   * refusal ("this claim cannot be proved"), not an internal fault. The reason
   * is reported so the caller knows why nothing was written.
   */
  async function resolveSafe(sessionId, turn) {
    if (evidence === null) return { error: 'no-evidence-resolver' };
    try {
      const ref = await evidence.resolve({ sessionId, turn });
      return ref === undefined || ref === null ? { error: 'no-evidence' } : { ref };
    } catch {
      return { error: 'session-unreadable' };
    }
  }

  const routes = {
    [CHARACTER_WORKSPACE_PATH]: createCharacterWorkspaceHandler(options.getCharacterWorkspaceReader ?? (() => null), authorizeWrite),
    [`${API_PREFIX}/state`]: async (req, res) => {
      if (req.method !== 'GET') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!isTrustedRead(req)) { writeJson(res, 403, { ok: false, error: 'forbidden' }); return; }
      try {
        const workspaceId = new URL(req.url ?? API_PREFIX, 'http://127.0.0.1').searchParams.get('workspaceId');
        const state = await service.state({ workspaceId });
        writeJson(res, 200, { ok: true, writeToken, ...state });
      } catch (error) {
        fail(res, error);
      }
    },

    [`${API_PREFIX}/history`]: async (req, res) => {
      if (req.method !== 'GET') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!isTrustedRead(req)) { writeJson(res, 403, { ok: false, error: 'forbidden' }); return; }
      let memoryId = '';
      try {
        memoryId = new URL(req.url, 'http://127.0.0.1').searchParams.get('memoryId') || '';
      } catch {
        writeJson(res, 400, { ok: false, error: 'bad-request' });
        return;
      }
      if (memoryId === '') { writeJson(res, 400, { ok: false, error: 'missing-id' }); return; }
      try {
        const versions = await service.history(memoryId);
        if (versions.length === 0) { writeJson(res, 404, { ok: false, error: 'missing' }); return; }
        writeJson(res, 200, { ok: true, memoryId, versions });
      } catch (error) {
        fail(res, error);
      }
    },

    [`${API_PREFIX}/changes`]: async (req, res) => {
      if (req.method !== 'GET') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!isTrustedRead(req)) { writeJson(res, 403, { ok: false, error: 'forbidden' }); return; }
      let limit = 20;
      try {
        const raw = typeof req.url === 'string' ? new URL(req.url, 'http://127.0.0.1').searchParams.get('limit') : null;
        if (raw !== null && raw !== '') {
          if (!/^[0-9]+$/u.test(raw)) { writeJson(res, 400, { ok: false, error: 'bad-limit' }); return; }
          limit = Math.min(100, Math.max(1, Number(raw)));
        }
      } catch {
        writeJson(res, 400, { ok: false, error: 'bad-request' });
        return;
      }
      try {
        const result = await service.recentChanges(limit);
        writeJson(res, 200, { ok: true, head: result.head, count: result.changes.length, changes: result.changes });
      } catch (error) {
        fail(res, error);
      }
    },

    [`${API_PREFIX}/export`]: async (req, res) => {
      if (req.method !== 'GET') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!isTrustedRead(req)) { writeJson(res, 403, { ok: false, error: 'forbidden' }); return; }
      try {
        const state = await service.state();
        writeJson(res, 200, {
          ok: true,
          format: 'dsh-memory/v2',
          exported_at: new Date().toISOString(),
          ledger: { head: state.head },
          memories: state.memories,
        });
      } catch (error) {
        fail(res, error);
      }
    },

    [`${API_PREFIX}/injections`]: async (req, res) => {
      if (req.method !== 'GET') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!isTrustedRead(req)) { writeJson(res, 403, { ok: false, error: 'forbidden' }); return; }
      let limit = 50;
      try {
        const raw = typeof req.url === 'string' ? new URL(req.url, 'http://127.0.0.1').searchParams.get('limit') : null;
        if (raw !== null && raw !== '') {
          if (!/^[0-9]+$/u.test(raw)) { writeJson(res, 400, { ok: false, error: 'bad-limit' }); return; }
          limit = Math.min(200, Math.max(1, Number(raw)));
        }
      } catch {
        writeJson(res, 400, { ok: false, error: 'bad-request' });
        return;
      }
      try {
        const injections = await runtime.listInjections({ limit });
        writeJson(res, 200, { ok: true, count: injections.length, injections });
      } catch (error) {
        fail(res, error);
      }
    },

    [`${API_PREFIX}/add`]: async (req, res) => {
      if (req.method !== 'POST') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!authorizeWrite(req, res)) return;
      if (!requiresJson(req)) { writeJson(res, 415, { ok: false, error: 'json-required' }); return; }
      try {
        const body = await readWriteBody(req);
        if (body.trustedUi !== true && !ensureEvidenceAvailable(res)) return;
        if (typeof body.content !== 'string' || body.content.trim() === '') {
          writeJson(res, 400, { ok: false, error: 'empty' });
          return;
        }
        let sourceRefs;
        if (body.trustedUi !== true) {
          let ref = body.sourceRef;
          if (ref === undefined && body.sessionId !== undefined && body.turn !== undefined) {
            const resolved = await resolveSafe(body.sessionId, body.turn);
            if (resolved.error !== undefined) {
              writeJson(res, 422, { ok: false, error: 'no-evidence', reason: resolved.error });
              return;
            }
            ref = resolved.ref;
          }
          try {
            sourceRefs = [validateSourceRef(ref)];
          } catch {
            writeJson(res, 422, { ok: false, error: 'no-evidence' });
            return;
          }
        }
        const result = await service.add({ ...editFields(body), ...uiOptions(body), sourceRefs });
        writer.recordUiReceipt(result, 'save');
        writeJson(res, 200, { ok: true, ...result });
      } catch (error) {
        fail(res, error);
      }
    },

    [`${API_PREFIX}/update`]: async (req, res) => {
      if (req.method !== 'POST') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!authorizeWrite(req, res)) return;
      if (!requiresJson(req)) { writeJson(res, 415, { ok: false, error: 'json-required' }); return; }
      try {
        const body = await readWriteBody(req);
        if (typeof body.memoryId !== 'string' || body.memoryId === '') { writeJson(res, 400, { ok: false, error: 'missing-id' }); return; }
        if (body.content !== undefined && (typeof body.content !== 'string' || body.content.trim() === '')) {
          writeJson(res, 400, { ok: false, error: 'empty' });
          return;
        }
        if (!requireBaseChangeId(body.expectedBaseChangeId, res)) return;
        const result = await service.update({
          ...editFields(body), ...uiOptions(body), memoryId: body.memoryId,
          expectedBaseChangeId: body.expectedBaseChangeId,
        });
        writer.recordUiReceipt(result, 'update');
        let cleared = false;
        if (body.clearObjection === true) {
          try {
            await runtime.reinstate(body.memoryId);
            cleared = true;
          } catch (error) {
            if (error?.code !== 'missing') throw error;
          }
        }
        writeJson(res, 200, { ok: true, ...result, objection_cleared: cleared });
      } catch (error) {
        fail(res, error);
      }
    },

    [`${API_PREFIX}/retract`]: async (req, res) => {
      if (req.method !== 'POST') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!authorizeWrite(req, res)) return;
      if (!requiresJson(req)) { writeJson(res, 415, { ok: false, error: 'json-required' }); return; }
      try {
        const body = await readWriteBody(req);
        if (typeof body.memoryId !== 'string' || body.memoryId === '') { writeJson(res, 400, { ok: false, error: 'missing-id' }); return; }
        if (!requireBaseChangeId(body.expectedBaseChangeId, res)) return;
        const result = await service.retract({
          ...uiOptions(body), memoryId: body.memoryId, expectedBaseChangeId: body.expectedBaseChangeId, reason: body.reason,
        });
        writer.recordUiReceipt(result, 'forget');
        writeJson(res, 200, { ok: true, ...result });
      } catch (error) {
        fail(res, error);
      }
    },

    [`${API_PREFIX}/undo`]: async (req, res) => {
      if (req.method !== 'POST') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!authorizeWrite(req, res)) return;
      if (!requiresJson(req)) { writeJson(res, 415, { ok: false, error: 'json-required' }); return; }
      try {
        const body = await readWriteBody(req);
        if (typeof body.targetChangeId !== 'string' || !ID_RE.test(body.targetChangeId)) {
          writeJson(res, 422, { ok: false, error: 'invalid' });
          return;
        }
        const result = await service.undo({ ...uiOptions(body), targetChangeId: body.targetChangeId, reason: body.reason });
        writer.recordUiReceipt(result, 'undo', body.targetChangeId);
        writeJson(res, 200, { ok: true, ...result });
      } catch (error) {
        fail(res, error);
      }
    },

    [`${API_PREFIX}/receipts`]: async (req, res) => {
      if (req.method !== 'GET') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!isTrustedRead(req)) { writeJson(res, 403, { ok: false, error: 'forbidden' }); return; }
      const raw = new URL(req.url ?? API_PREFIX, 'http://127.0.0.1').searchParams.get('limit');
      if (raw !== null && !/^\d+$/u.test(raw)) { writeJson(res, 400, { ok: false, error: 'bad-limit' }); return; }
      const receipts = writer.recentReceipts(raw === null ? undefined : Math.min(100, Number(raw)));
      writeJson(res, 200, { ok: true, count: receipts.length, receipts });
    },

    [`${API_PREFIX}/candidates`]: async (req, res) => {
      if (req.method !== 'GET') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!isTrustedRead(req)) { writeJson(res, 403, { ok: false, error: 'forbidden' }); return; }
      try {
        const state = await service.state();
        const memories = Array.isArray(state.memories) ? state.memories : [];
        const effectiveSettings = settings();
        writeJson(res, 200, {
          ok: true,
          candidates: evaluateCandidatePolicies(
            classifyCandidates(await runtime.listCandidates(), memories),
            {
              autoAccept: effectiveSettings.enabled === true && effectiveSettings.autoAccept === true,
              autoAcceptTypes: effectiveSettings.autoAcceptTypes,
            },
          ).map((row) => ({ ...row, open: isOpenCandidateStatus(row.status) })),
          summary: await runtime.summary(),
        });
      } catch (error) {
        runtimeFail(res, error);
      }
    },

    [`${API_PREFIX}/candidate`]: async (req, res) => {
      if (req.method !== 'POST') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!authorizeWrite(req, res)) return;
      if (!requiresJson(req)) { writeJson(res, 415, { ok: false, error: 'json-required' }); return; }
      try {
        const body = await readWriteBody(req);
        let ref = body.sourceRef;
        if (ref === undefined && typeof body.sessionId === 'string' && Number.isInteger(body.turn)) {
          const resolved = await resolveSafe(body.sessionId, body.turn);
          if (resolved.error !== undefined) {
            writeJson(res, 422, { ok: false, error: 'no-evidence', reason: resolved.error });
            return;
          }
          ref = resolved.ref;
        }
        if (ref === undefined || ref === null) { writeJson(res, 422, { ok: false, error: 'no-evidence' }); return; }
        const candidate = await runtime.addCandidate({
          text: body.text,
          type: body.type,
          sessionId: body.sessionId,
          turn: body.turn,
          confidence: body.confidence,
          reason: body.reason,
          origin: body.origin,
          sourceRef: ref,
          entities: body.entities,
        });
        writeJson(res, 200, { ok: true, candidate });
      } catch (error) {
        runtimeFail(res, error);
      }
    },

    [`${API_PREFIX}/review`]: async (req, res) => {
      if (req.method !== 'POST') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!authorizeWrite(req, res)) return;
      if (!requiresJson(req)) { writeJson(res, 415, { ok: false, error: 'json-required' }); return; }
      try {
        const body = await readJsonBody(req);
        if (typeof body.candidateId !== 'string' || body.candidateId === '') {
          writeJson(res, 400, { ok: false, error: 'missing-id' }); return;
        }
        const candidates = await runtime.listCandidates();
        const candidate = candidates.find((entry) => entry.id === body.candidateId);
        if (!candidate) { writeJson(res, 404, { ok: false, error: 'missing' }); return; }

        if (body.action === 'reject') {
          const reviewed = await runtime.setCandidateStatus(candidate.id, 'rejected');
          writeJson(res, 200, { ok: true, candidate: reviewed });
          return;
        }
        if (body.action === 'accept') {
          if (!ensureEvidenceAvailable(res)) return;
          const content = typeof body.content === 'string' && body.content.trim() !== '' ? body.content.trim() : candidate.text;
          // Older candidates may still carry a rule kind the ledger does not
          // know; refusing here beats returning an opaque schema error.
          const type = toLedgerType(candidate.type);
          if (type === null) {
            writeJson(res, 422, { ok: false, error: 'invalid-type', candidateType: candidate.type ?? null });
            return;
          }
          const entities = Array.isArray(candidate.entities) && candidate.entities.length > 0 ? candidate.entities : undefined;
          const result = await service.add({
            content,
            type,
            sourceRefs: candidate.source_refs,
            ...(entities === undefined ? {} : { entities }),
            idempotencyKey: `candidate:${candidate.id}`,
          });
          const reviewed = await runtime.setCandidateStatus(candidate.id, 'accepted_by_user', { memoryId: result.memory ? result.memory.id : undefined });
          writeJson(res, 200, { ok: true, status: result.status, memory: result.memory, candidate: reviewed });
          return;
        }
        if (body.action === 'merge') {
          if (!ensureEvidenceAvailable(res)) return;
          const content = typeof body.content === 'string' ? body.content.trim() : '';
          if (typeof body.targetId !== 'string' || body.targetId === '') { writeJson(res, 400, { ok: false, error: 'missing-target' }); return; }
          if (content === '') { writeJson(res, 400, { ok: false, error: 'empty' }); return; }
          if (!requireBaseChangeId(body.expectedBaseChangeId, res)) return;
          const result = await service.update({
            memoryId: body.targetId,
            content,
            expectedBaseChangeId: body.expectedBaseChangeId,
          });
          const reviewed = await runtime.setCandidateStatus(candidate.id, 'accepted_by_user', { memoryId: body.targetId, content });
          writeJson(res, 200, { ok: true, memory: result.memory, candidate: reviewed });
          return;
        }
        writeJson(res, 400, { ok: false, error: 'unknown-action' });
      } catch (error) {
        runtimeFail(res, error);
      }
    },

    /**
     * Objections: a claim the user called wrong.
     *
     * GET lists them, POST records one. The record is runtime-only; suppression
     * takes effect on the next injection refresh, and the ledger is untouched.
     */
    [`${API_PREFIX}/objections`]: async (req, res) => {
      if (req.method === 'GET') {
        if (!isTrustedRead(req)) { writeJson(res, 403, { ok: false, error: 'forbidden' }); return; }
        try {
          const objections = await runtime.listObjections();
          writeJson(res, 200, {
          ok: true,
          objections,
          suppressed: await runtime.suppressedIds(),
          review_pending: await runtime.reviewPendingIds(),
          kinds: CORRECTION_KINDS,
        });
        } catch (error) {
          runtimeFail(res, error);
        }
        return;
      }
      if (req.method !== 'POST') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!authorizeWrite(req, res)) return;
      if (!requiresJson(req)) { writeJson(res, 415, { ok: false, error: 'json-required' }); return; }
      try {
        const body = await readWriteBody(req);
        const memoryId = typeof body.memoryId === 'string' ? body.memoryId.trim() : '';
        if (memoryId === '') { writeJson(res, 400, { ok: false, error: 'missing-id' }); return; }
        const state = await service.state();
        const known = Array.isArray(state.memories) && state.memories.some((memory) => memory !== null && typeof memory === 'object' && memory.id === memoryId);
        if (!known) { writeJson(res, 404, { ok: false, error: 'missing' }); return; }
        const objection = await runtime.addObjection({ memoryId, kind: body.kind, reason: body.reason });
        const memory = state.memories.find((entry) => entry !== null && typeof entry === 'object' && entry.id === memoryId);
        // §6.6: a review objection does not invent a replacement. The response says
        // why no proposal was written, so the panel cannot claim one is pending.
        const narrowing = narrowingRequest({ objection, memory });
        writeJson(res, 200, { ok: true, objection, suppressed: await runtime.suppressedIds(), review_pending: await runtime.reviewPendingIds(), narrowing });
      } catch (error) {
        runtimeFail(res, error);
      }
    },

    [`${API_PREFIX}/objections/clear`]: async (req, res) => {
      if (req.method !== 'POST') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!authorizeWrite(req, res)) return;
      if (!requiresJson(req)) { writeJson(res, 415, { ok: false, error: 'json-required' }); return; }
      try {
        const body = await readJsonBody(req);
        const cleared = await runtime.reinstate(body.memoryId);
        writeJson(res, 200, { ok: true, cleared, suppressed: await runtime.suppressedIds() });
      } catch (error) {
        runtimeFail(res, error);
      }
    },

    /**
     * Automatic-memory settings (§10.1.6).
     *
     * GET reports what is in force; POST changes only the three switches it
     * owns. A setting is never a memory and never enters the ledger.
     */
    [`${API_PREFIX}/settings`]: async (req, res) => {
      if (req.method === 'GET') {
        if (!isTrustedRead(req)) { writeJson(res, 403, { ok: false, error: 'forbidden' }); return; }
        const loaded = loadSettings(dataDir);
        writeJson(res, 200, { ok: true, ...loaded, settings: settings(), choices: SETTINGS_CHOICES });
        return;
      }
      if (req.method !== 'POST') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!authorizeWrite(req, res)) return;
      if (!requiresJson(req)) { writeJson(res, 415, { ok: false, error: 'json-required' }); return; }
      try {
        const body = await readJsonBody(req);
        const current = settings();
        const next = {
          enabled: body.enabled === undefined ? current.enabled : body.enabled,
          autoAccept: body.autoAccept === undefined ? current.autoAccept : body.autoAccept,
          autoAcceptTypes: body.autoAcceptTypes === undefined ? current.autoAcceptTypes : body.autoAcceptTypes,
          inferencePolicy: body.inferencePolicy === undefined ? current.inferencePolicy : body.inferencePolicy,
          roleReflection: body.roleReflection === undefined ? current.roleReflection === true : body.roleReflection,
        };
        if (typeof next.enabled !== 'boolean') { writeJson(res, 400, { ok: false, error: 'invalid-settings', field: 'enabled' }); return; }
        if (typeof next.autoAccept !== 'boolean') { writeJson(res, 400, { ok: false, error: 'invalid-settings', field: 'autoAccept' }); return; }
        if (!Array.isArray(next.autoAcceptTypes)) { writeJson(res, 400, { ok: false, error: 'invalid-settings', field: 'autoAcceptTypes' }); return; }
        if (typeof next.roleReflection !== 'boolean') { writeJson(res, 400, { ok: false, error: 'invalid-settings', field: 'roleReflection' }); return; }
        if (!INFERENCE_POLICIES.includes(next.inferencePolicy)) { writeJson(res, 400, { ok: false, error: 'invalid-settings', field: 'inferencePolicy' }); return; }
        const written = await writeSettings(dataDir, next);
        settings();
        writeJson(res, 200, { ok: true, ...written, choices: SETTINGS_CHOICES });
      } catch (error) {
        fail(res, error);
      }
    },

    /**
     * AI proposals (§11): the model may submit, only the user may accept.
     *
     * Creating a proposal never touches the ledger. Accepting goes through the
     * same single writer the review panel uses, against the version the user
     * actually saw, so a concurrent edit cannot be silently overwritten.
     */
    [`${API_PREFIX}/proposals`]: async (req, res) => {
      if (req.method === 'GET') {
        if (!isTrustedRead(req)) { writeJson(res, 403, { ok: false, error: 'forbidden' }); return; }
        writeJson(res, 200, { ok: true, proposals: await runtime.listProposals(), actions: PROPOSAL_ACTIONS });
        return;
      }
      if (req.method !== 'POST') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!authorizeWrite(req, res)) return;
      if (!requiresJson(req)) { writeJson(res, 415, { ok: false, error: 'json-required' }); return; }
      try {
        const body = await readJsonBody(req);
        if (typeof body.proposalId !== 'string' || body.proposalId === '') {
          writeJson(res, 400, { ok: false, error: 'missing-id' }); return;
        }
        const proposals = await runtime.listProposals();
        const proposal = proposals.find((entry) => entry.id === body.proposalId);
        if (!proposal) { writeJson(res, 404, { ok: false, error: 'missing' }); return; }
        if (proposal.status !== 'open') { writeJson(res, 409, { ok: false, error: 'not-open', status: proposal.status }); return; }

        if (body.action === 'reject') {
          const reviewed = await runtime.setProposalStatus(proposal.id, 'rejected');
          writeJson(res, 200, { ok: true, proposal: reviewed });
          return;
        }
        if (body.action !== 'accept') { writeJson(res, 400, { ok: false, error: 'unknown-action' }); return; }
        if (!ensureEvidenceAvailable(res)) return;

        const expected = typeof body.expectedBaseChangeId === 'string' && body.expectedBaseChangeId !== ''
          ? body.expectedBaseChangeId
          : null;
        let result;
        if (proposal.action === 'add') {
          result = await service.add({
            content: proposal.content,
            type: proposal.type ?? undefined,
            sourceRefs: proposal.source_refs,
            idempotencyKey: `proposal:${proposal.id}`,
          });
        } else {
          if (expected === null) { writeJson(res, 400, { ok: false, error: 'missing-base' }); return; }
          if (typeof proposal.target_memory_id !== 'string' || proposal.target_memory_id === '') {
            writeJson(res, 422, { ok: false, error: 'missing-target' }); return;
          }
          result = proposal.action === 'retract'
            ? await service.retract({ memoryId: proposal.target_memory_id, expectedBaseChangeId: expected })
            : await service.update({ memoryId: proposal.target_memory_id, content: proposal.content, expectedBaseChangeId: expected });
        }
        const reviewed = await runtime.setProposalStatus(proposal.id, 'accepted', {
          memoryId: result && result.memory && typeof result.memory.id === 'string' ? result.memory.id : undefined,
        });
        writeJson(res, 200, { ok: true, status: result && result.status, memory: result ? result.memory : null, proposal: reviewed });
      } catch (error) {
        // Stale or busy stays retryable, so the proposal stays open.
        runtimeFail(res, error);
      }
    },

    [`${API_PREFIX}/migrate`]: async (req, res) => {
      if (req.method !== 'POST') { writeJson(res, 405, { ok: false, error: 'method-not-allowed' }); return; }
      if (!authorizeWrite(req, res)) return;
      if (!requiresJson(req)) { writeJson(res, 415, { ok: false, error: 'json-required' }); return; }
      if (!ensureEvidenceAvailable(res)) return;
      try {
        const body = await readJsonBody(req);
        const legacyMemories = Array.isArray(body.memories) ? body.memories : [];
        const legacyCandidates = Array.isArray(body.candidates) ? body.candidates : [];
        const state = await service.state();
        const plan = await planMemoryMigration({
          legacyMemories,
          legacyCandidates,
          existingMemories: state.memories,
          resolve: evidence === null
            ? async () => undefined
            : ({ sessionId, turn }) => evidence.resolve({ sessionId, turn }),
        });
        const summary = await applyMigration(service, plan);
        const candidates = await importCandidates(legacyCandidates);
        writeJson(res, 200, { ok: true, ...summary, deferred: { ...summary.deferred, ...candidates } });
      } catch (error) {
        fail(res, error);
      }
    },
  };

  /** Move legacy candidates into the runtime queue; unprovable ones are named. */
  async function importCandidates(legacyCandidates) {
    const imported = [];
    const skipped = [];
    for (const candidate of legacyCandidates) {
      const text = typeof candidate.text === 'string' ? candidate.text : '';
      const source = candidate.source && typeof candidate.source === 'object' ? candidate.source : {};
      if (text.trim() === '') { skipped.push({ id: candidate.id ?? null, reason: 'empty' }); continue; }
      let ref;
      try {
        ref = evidence !== null && typeof source.session_id === 'string' && Number.isInteger(source.turn)
          ? await evidence.resolve({ sessionId: source.session_id, turn: source.turn })
          : undefined;
      } catch {
        ref = undefined;
      }
      if (ref === undefined || ref === null) {
        skipped.push({ id: candidate.id ?? null, reason: 'no-evidence' });
        continue;
      }
      try {
        const added = await runtime.addCandidate({
          text,
          type: candidate.type,
          sessionId: source.session_id,
          turn: source.turn,
          confidence: candidate.confidence,
          origin: 'legacy',
          sourceRef: ref,
        });
        imported.push({ legacyId: candidate.id ?? null, candidateId: added.id });
      } catch (error) {
        skipped.push({ id: candidate.id ?? null, reason: (error && error.code) || 'failed' });
      }
    }
    return { candidates: { imported: imported.length, skipped } };
  }

  return { routes, service, writer, runtime, evidence, writeToken, authorizeWrite, requiresJson, close: () => service.close(), settings };
}

/** Turn the handler table into the exact WebRoute list the web server wants. */
export function createAppRoutes(app) {
  return Object.entries(app.routes).map(([path, handler]) => ({ kind: 'exact', path, handler }));
}
