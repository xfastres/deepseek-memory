/**
 * Cordis sibling plugin entry for AI Brain M2.1 CharacterCore host integration.
 *
 * Security boundary:
 * - Explicitly declares `inject = ['dshMemorySecurity', 'systemPrompt']` so it obtains
 *   the host-owned security context exclusively through Cordis DI (`getHostSecurityContext`).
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
export const inject = [HOST_SECURITY_SERVICE, 'systemPrompt'];

export { CHARACTER_CONTEXT_NAME, CharacterRetractedError, createCharacterHostAdapter };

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
    ctx.effect(() => () => adapter.close(), 'dsh-character-host: adapter lifecycle');
  }

  return adapter;
}
