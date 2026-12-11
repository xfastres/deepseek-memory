/**
 * Cordis sibling plugin entry for AI Brain M2.1 CharacterCore host integration.
 *
 * Security boundary:
 * - Declares the host-owned security context, system prompt, native Workspace registry,
 *   live sessions and session controller as Cordis dependencies.
 * - Native Workspace navigation remains optional; binding and session authorization fail closed
 *   when the host cannot provide a verifiable registry or live session.
 * - Default bundle mounts the owner UI; capture/injection require a durable owner opt-in.
 * - Exposes ZERO model tools with S3 owner-write authority.
 */

import { join } from 'node:path';
import { getHostSecurityContext, HOST_SECURITY_SERVICE, resolveDataDir } from './index.js';
import {
  CHARACTER_CONTEXT_NAME,
  CharacterRetractedError,
  createCharacterHostAdapter,
} from './host/character-host-adapter.js';

export const name = 'dsh-character-host';
export const inject = [HOST_SECURITY_SERVICE, 'systemPrompt', 'workspaceRegistry', 'sessions', 'sessionController'];

export { CHARACTER_CONTEXT_NAME, CharacterRetractedError, createCharacterHostAdapter };

export function mountNativeWorkspaceRegistry(ctx) {
  let facade = null;
  let fiber = null;
  if (typeof ctx?.inject !== 'function') return {current:()=>null,dispose:()=>{}};
  try {
    fiber = ctx.inject(['workspaceRegistry'], scoped => {
      const read = () => {
        if (!facade) throw new Error('native workspace registry is unavailable');
        const registry = scoped.get('workspaceRegistry');
        if (!registry) throw new Error('native workspace registry is unavailable');
        return registry;
      };
      const mounted = Object.freeze({
        get:id=>read().get(id),
        list:()=>read().list(),
        resolveByPath:path=>read().resolveByPath(path),
        archiveSession:id=>read().archiveSession?.(id),
        get archivedSessionIds(){return read().archivedSessionIds;},
      });
      scoped.effect(()=>()=>{if(facade===mounted)facade=null;});
      facade=mounted;
    });
  } catch {
    facade=null;
  }
  return {
    current:()=>facade,
    dispose:()=>{try{fiber?.dispose?.();}finally{facade=null;}},
  };
}

export function resolveCharacterDir(env = process.env, fallbackDataDir = resolveDataDir(env)) {
  const override = env && typeof env.DSH_CHARACTER_DATA_DIR === 'string' ? env.DSH_CHARACTER_DATA_DIR.trim() : '';
  if (override !== '') return override;
  return join(fallbackDataDir, 'character-core');
}

export function apply(ctx, config = {}) {
  if (!ctx) return null;
  const securityContext = getHostSecurityContext(ctx);
  if (!securityContext) {
    // Fail closed: without explicit Cordis DI security context, mount nothing.
    return null;
  }

  const dataDir = config.dataDir ?? resolveDataDir();
  const characterDir = config.characterDir ?? resolveCharacterDir(process.env, dataDir);
  const nativeWorkspace = mountNativeWorkspaceRegistry(ctx);
  const adapter = createCharacterHostAdapter({
    ctx,
    securityContext,
    characterDir,
    characterOptions: config.characterOptions ?? {},
    requireExplicitBirth: config.requireExplicitBirth ?? (config.workspaceEnabled === true && config.characterOptions?.bornName === undefined),
    activationRequired: config.activationRequired === true,
    workspaceEnabled: config.workspaceEnabled === true,
    dailyDiaryEnabled: config.dailyDiaryEnabled === true,
    // No explicit override: CharacterCore chooses (and preserves) the workspace calendar.
    timeZone: config.timeZone ?? undefined,
    registerWorkspaceReader: config.workspaceEnabled === true
      ? securityContext.registerCharacterWorkspace : null,
    getWorkspaceRegistry: config.getWorkspaceRegistry ?? nativeWorkspace.current,
    getLiveSession: config.getLiveSession ?? (id => {
      try { return ctx.get?.('sessions')?.get?.(id) ?? null; } catch { return null; }
    }),
    getSessionController: config.getSessionController ?? (() => {
      try { return ctx.get?.('sessionController') ?? null; } catch { return null; }
    }),
    getUiWorkspace: config.getUiWorkspace ?? (() => {
      try { return ctx.get?.('uiWorkspace') ?? null; } catch { return null; }
    }),
    evaluationProvider: config.evaluationProvider ?? null,
    l1SyncSource: config.l1SyncSource ?? null,
    ledgerRoot: config.ledgerRoot ?? null,
    gitCommand: config.gitCommand,
    defaultWorkspaceId: config.defaultWorkspaceId ?? 'default',
    maxTotalTokens: config.maxTotalTokens,
    now: config.now,
    onEvent: config.onEvent,
  });

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => adapter.close().finally(() => {
      nativeWorkspace.dispose();
    }), 'dsh-character-host: adapter lifecycle');
  }

  return adapter;
}
