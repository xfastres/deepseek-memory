import { createRoleWorkspacePreflight } from './role-workspace-preflight.js';

function sameBinding(a,b) {
  return a?.state==='bound' && b?.state==='bound' &&
    a.character_id===b.character_id && a.native_workspace_id===b.native_workspace_id &&
    a.revision===b.revision;
}

/**
 * A native workspace membership check is not sufficient on its own. The
 * session must have an explicit owner-issued grant for this exact binding
 * epoch and the same live DSH session object.
 */
export function createRoleProjectMembership({getWorkspaceRegistry,getLiveSession,getNormalSessionGrant}={}) {
  return async ({authority,kind,sessionId,signal}={})=>{
    if (authority?.state!=='bound' || signal?.aborted ||
        (kind!=='session' && kind!=='workspace')) return false;
    try {
      const scope=Object.freeze({mode:'bound',characterId:authority.character_id,
        workspaceId:authority.native_workspace_id,epoch:authority.revision});
      const expected=Object.freeze({state:'bound',character_id:scope.characterId,
        native_workspace_id:scope.workspaceId,revision:scope.epoch});
      const guard=createRoleWorkspacePreflight({readScope:()=>scope,getWorkspaceRegistry,getLiveSession});
      if (kind==='workspace') return (await guard.workspace({signal})).status==='workspace-ready' && !signal?.aborted;
      const getGrant=()=>{
        const grant=getNormalSessionGrant?.(sessionId);
        if (typeof grant?.then==='function') { void Promise.resolve(grant).catch(()=>{}); return null; }
        if (!grant?.session || !Object.isFrozen(grant) || !Object.isFrozen(grant.authority) ||
            !sameBinding(grant.authority,expected) || grant.session!==getLiveSession?.(sessionId)) return null;
        return grant;
      };
      const grant=getGrant();
      if (!grant) return false;
      const result=await guard.session(sessionId,{signal});
      return result.status==='workspace-member' && !signal?.aborted && getGrant()===grant;
    } catch { return false; }
  };
}
