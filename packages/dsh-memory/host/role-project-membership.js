/**
 * A project membership check is not enough by itself: a normal DSH session
 * must also carry an explicit owner-issued grant for the current binding epoch.
 * Grants are issued only by the host's owner-initiated role-session action.
 */
import { realpath } from 'node:fs/promises';
import { isAbsolute } from 'node:path';

const sameAuthority = (a,b) => !!a && !!b &&
  a.characterId === b.characterId && a.workspaceId === b.workspaceId &&
  a.epoch === b.epoch;

export function createRoleProjectMembership({
  getWorkspaceRegistry,
  getLiveSession,
  getNormalSessionGrant,
} = {}) {
  return async ({ authority, kind, sessionId } = {}) => {
    if (kind !== 'session' || !authority || typeof sessionId !== 'string' ||
      typeof getWorkspaceRegistry !== 'function' || typeof getLiveSession !== 'function' ||
      typeof getNormalSessionGrant !== 'function') return false;
    let registry, live, grant, workspace;
    try {
      registry = getWorkspaceRegistry();
      live = getLiveSession(sessionId);
      grant = getNormalSessionGrant(sessionId);
      workspace = registry?.get?.(authority.workspaceId);
    } catch { return false; }
    if (!registry || !workspace || !live || !grant || grant.session !== live ||
      !sameAuthority(grant.authority,authority)) return false;
    const header = live.header;
    if (!header || header.id !== sessionId || header.origin !== undefined ||
      header.isSeeded !== false || typeof header.cwd !== 'string' ||
      !isAbsolute(header.cwd) || typeof workspace.path !== 'string' ||
      !isAbsolute(workspace.path)) return false;
    const sessionIds = workspace.sessionIds;
    if (!Array.isArray(sessionIds) || !sessionIds.includes(sessionId)) return false;
    const archived = registry.archivedSessionIds;
    if (Array.isArray(archived) ? archived.includes(sessionId)
      : archived instanceof Set ? archived.has(sessionId) : false) return false;
    try {
      const [root,cwd] = await Promise.all([realpath(workspace.path),realpath(header.cwd)]);
      if (root !== cwd) return false;
      const resolved = await registry.resolveByPath(root);
      if (!resolved || resolved.id !== workspace.id || resolved.path !== workspace.path) return false;
    } catch { return false; }
    return true;
  };
}
