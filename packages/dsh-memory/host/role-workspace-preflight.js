// Read-only Host preflight for DSH 0.2.2-rc.5's WorkspaceRegistry. This does
// not bind, activate, navigate, or authorize role capture or model dispatch.
import { posix, win32 } from 'node:path';

const legacy = Object.freeze({ status: 'legacy-unbound' });
const workspaceReady = Object.freeze({ status: 'workspace-ready' });
const workspaceMember = Object.freeze({ status: 'workspace-member' });
const denied = reason => Object.freeze({ status: 'denied', reason });
const validCharacterId = value => typeof value === 'string' && /^ch-[a-f0-9]{16}$/u.test(value);
const nativeWorkspaceId = value => typeof value === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(value);
const validSessionId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value);

function synchronous(value) {
  // An incorrectly wired async reader must not count as a snapshot or leave
  // an unhandled rejection (which can contain a native path).
  if (typeof value?.then !== 'function') return value;
  void Promise.resolve(value).catch(() => {});
  return null;
}

function absoluteHostPath(path) {
  if (typeof path !== 'string' || /[\u0000-\u001f\u007f]/u.test(path)) return false;
  if (process.platform !== 'win32') return posix.isAbsolute(path);
  const { root } = win32.parse(path);
  return win32.isAbsolute(path) && root !== '\\' && root !== '/';
}

function readScopeProjection(readScope) {
  const current = synchronous(readScope?.());
  if (!current || typeof current !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(current))) return null;
  const fields = Object.keys(current);
  if (fields.length === 1 && Object.hasOwn(current, 'mode') && current.mode === 'legacy-unbound') return legacy;
  if (fields.length !== 4 || !['mode', 'characterId', 'workspaceId', 'epoch'].every(key => Object.hasOwn(current, key))) return null;
  const { mode, characterId, workspaceId, epoch } = current;
  if (mode !== 'bound' || !validCharacterId(characterId) || !nativeWorkspaceId(workspaceId) ||
      !Number.isSafeInteger(epoch) || epoch < 1) return null;
  return { characterId, workspaceId, epoch };
}

function registryHasPreflightApi(registry) {
  return typeof registry?.get === 'function' && typeof registry.list === 'function' && typeof registry.resolveByPath === 'function';
}

function publishedWorkspace(registry, id) {
  const entity = synchronous(registry.get(id));
  if (!entity || entity.id !== id) return null;
  // get() can expose an entity while it is still being created. list() only
  // counts records published in the native registry's committed order.
  const published = synchronous(registry.list());
  if (!Array.isArray(published)) throw new Error('workspace registry unavailable');
  const matches = published.filter(item => item?.id === id);
  return matches.length === 1 && matches[0] === entity ? entity : null;
}

function membershipIssue(registry, workspace, sessionId) {
  const owned = synchronous(workspace.sessionIds);
  const archive = synchronous(registry.archivedSessionIds);
  if (!Array.isArray(owned) || !Array.isArray(archive)) return 'registry-unavailable';
  if (!owned.includes(sessionId)) return 'session-unattached';
  // Native archiving deliberately preserves the Workspace's member slot.
  return archive.includes(sessionId) ? 'session-archived' : null;
}

function liveSessionBasis(getLiveSession, sessionId) {
  const session = synchronous(getLiveSession?.(sessionId));
  const header = session?.header;
  // Native rc.5 top-level sessions have no origin; the only defined origin
  // is subagent. A seeded fork and any unsupported header also fail closed.
  return header?.id === sessionId && header.origin === undefined &&
    header.isSeeded === false && absoluteHostPath(header.cwd) ? { session, cwd: header.cwd } : null;
}

/**
 * Trusted process-local dependencies only. readScope() must synchronously
 * attest the current CharacterCore identity and its owner-authorized binding,
 * with an epoch never reused after a change/revocation. A storage/DI/read
 * failure is not legacy-unbound; that mode must be explicitly verified by
 * the caller. getWorkspaceRegistry() must read the current service lifetime
 * (do not close over a stale registry); getLiveSession(id) is metadata-only,
 * e.g. the native sessions.get(id) accessor, not a history reader.
 *
 * Results contain diagnostics only, never native IDs, paths, titles or a
 * reusable permission. A physical membership observation is not evidence of
 * a normal vs. temporary role session. The registry has no public lease that
 * makes this check atomic with native detach, model send, or S3 commit.
 */
export function createRoleWorkspacePreflight({ readScope, getWorkspaceRegistry, getLiveSession } = {}) {
  async function check(kind, sessionId, options) {
    const signal = options?.signal;
    if (signal?.aborted) return denied('aborted');
    let scope;
    try { scope = readScopeProjection(readScope); } catch { return denied('scope-unverified'); }
    if (scope === legacy) return legacy;
    if (scope === null) return denied('scope-unverified');
    const sessionCheck = kind === 'session';
    if (sessionCheck && !validSessionId(sessionId)) return denied('session-unverified');

    let registry, workspace, workspacePath, updatedAt, memberProblem;
    try {
      registry = synchronous(getWorkspaceRegistry?.());
      if (!registryHasPreflightApi(registry)) return denied('registry-unavailable');
      workspace = publishedWorkspace(registry, scope.workspaceId);
      if (workspace === null) return denied('workspace-unregistered');
      workspacePath = workspace.path;
      updatedAt = workspace.updatedAt;
      if (!absoluteHostPath(workspacePath) || typeof updatedAt !== 'string' || updatedAt === '' ||
          typeof workspace.status !== 'function') return denied('workspace-unavailable');
      if (sessionCheck) memberProblem = membershipIssue(registry, workspace, sessionId);
    } catch { return denied('registry-unavailable'); }
    if (memberProblem) return denied(memberProblem);

    let sessionBinding;
    if (sessionCheck) {
      try { sessionBinding = liveSessionBasis(getLiveSession, sessionId); } catch { return denied('session-unverified'); }
      if (sessionBinding === null) return denied('session-unverified');
    }
    const currentProblem = () => {
      if (signal?.aborted) return 'aborted';
      try {
        const now = readScopeProjection(readScope);
        if (!now || now.characterId !== scope.characterId || now.workspaceId !== scope.workspaceId || now.epoch !== scope.epoch ||
            synchronous(getWorkspaceRegistry?.()) !== registry || publishedWorkspace(registry, scope.workspaceId) !== workspace ||
            workspace.path !== workspacePath || workspace.updatedAt !== updatedAt) return 'scope-changed';
        if (sessionCheck) {
          if (membershipIssue(registry, workspace, sessionId)) return 'scope-changed';
          const live = liveSessionBasis(getLiveSession, sessionId);
          if (!live || live.session !== sessionBinding.session || live.cwd !== sessionBinding.cwd) return 'scope-changed';
        }
      } catch { return 'scope-changed'; }
      return null;
    };

    try {
      const initialStatus = await workspace.status();
      const afterInitialStatus = currentProblem();
      if (afterInitialStatus) return denied(afterInitialStatus);
      if (initialStatus !== 'ok') return denied('workspace-unavailable');
      // Native resolution compares the actual canonical directory, not an
      // AI Brain partition label, a request cwd, or the current window.
      const resolved = await registry.resolveByPath(sessionBinding?.cwd ?? workspacePath);
      const afterResolve = currentProblem();
      if (afterResolve) return denied(afterResolve);
      if (resolved !== workspace) return denied('workspace-unavailable');
      // resolveByPath uses realpath, not a live directory stat. Check again
      // before returning in case the path ceased to be a directory in flight.
      const finalStatus = await workspace.status();
      const afterFinalStatus = currentProblem();
      if (afterFinalStatus) return denied(afterFinalStatus);
      if (finalStatus !== 'ok') return denied('workspace-unavailable');
      return sessionCheck ? workspaceMember : workspaceReady;
    } catch {
      return denied(signal?.aborted ? 'aborted' : 'workspace-unavailable');
    }
  }

  return Object.freeze({
    workspace: options => check('workspace', undefined, options),
    session: (id, options) => check('session', id, options),
  });
}
