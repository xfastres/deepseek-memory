// Automatic-memory settings (§10.1.6): the switches the user actually owns.
//
// Stored beside the ledger, not inside it: a setting is not a memory and must
// never appear in history. Defaults are the safe ones - extraction may queue
// candidates, but nothing is written automatically until the user says so.
//
// Bad settings never stop ordinary conversation. Runtime capture remains
// off until it can read a valid switch, instead of restoring bootstrap defaults.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { atomicWrite } from '../../provider-git-ledger/src/atomic-file.js';

export const SETTINGS_FILE = 'memory-settings.json';
export const SETTINGS_VERSION = 1;

/** Types the policy may auto-accept. Kept in step with host/policy.js. */
export const AUTO_ACCEPT_TYPE_CHOICES = Object.freeze(['fact', 'preference', 'constraint']);
export const INFERENCE_POLICIES = Object.freeze(['active-model', 'local-only']);

export const DEFAULT_SETTINGS = Object.freeze({
  version: SETTINGS_VERSION,
  /** Whether extraction may queue candidates at all. */
  enabled: true,
  inferencePolicy: 'active-model',
  /** Whether eligible candidates may be written without review. */
  autoAccept: false,
  autoAcceptTypes: AUTO_ACCEPT_TYPE_CHOICES,
});

/** Normalise a parsed settings object, naming every fallback it had to take. */
export function normaliseSettings(raw) {
  const fallback = [];
  const value = raw !== null && typeof raw === 'object' ? raw : {};
  if (value.version !== SETTINGS_VERSION) fallback.push('version');

  let enabled = DEFAULT_SETTINGS.enabled;
  if (typeof value.enabled === 'boolean') enabled = value.enabled;
  else if (value.enabled !== undefined) fallback.push('enabled');

  let autoAccept = DEFAULT_SETTINGS.autoAccept;
  if (typeof value.autoAccept === 'boolean') autoAccept = value.autoAccept;
  else if (value.autoAccept !== undefined) fallback.push('autoAccept');

  let autoAcceptTypes = [...AUTO_ACCEPT_TYPE_CHOICES];
  if (Array.isArray(value.autoAcceptTypes)) {
    const picked = [];
    for (const type of value.autoAcceptTypes) {
      if (!AUTO_ACCEPT_TYPE_CHOICES.includes(type)) {
        // One diagnostic per field, however many bad entries it had.
        if (!fallback.includes('autoAcceptTypes')) fallback.push('autoAcceptTypes');
        continue;
      }
      if (!picked.includes(type)) picked.push(type);
    }
    autoAcceptTypes = picked;
  } else if (value.autoAcceptTypes !== undefined) {
    fallback.push('autoAcceptTypes');
  }

  const inferencePolicy = INFERENCE_POLICIES.includes(value.inferencePolicy)
    ? value.inferencePolicy : DEFAULT_SETTINGS.inferencePolicy;
  if (value.inferencePolicy !== undefined && inferencePolicy !== value.inferencePolicy) fallback.push('inferencePolicy');
  // An explicit opt-in only. Old, missing or malformed settings never authorize
  // model reflection or remote reuse of the new summaries.
  if (value.roleReflection !== undefined && typeof value.roleReflection !== 'boolean') fallback.push('roleReflection');
  return { settings: { version: SETTINGS_VERSION, enabled, autoAccept, autoAcceptTypes, inferencePolicy,
    ...(value.roleReflection === true ? { roleReflection: true } : {}) }, fallback };
}

function readSettingsFile(dataDir) {
  if (typeof dataDir !== 'string' || dataDir === '') {
    return { settings: normaliseSettings(null).settings, fallback: ['no-data-dir'], loaded: false, path: null };
  }
  const path = join(dataDir, SETTINGS_FILE);
  let raw;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    const missing = error !== null && typeof error === 'object' && error.code === 'ENOENT';
    return {
      settings: normaliseSettings(null).settings,
      fallback: [missing ? 'missing-file' : 'unreadable-file'],
      loaded: false,
      path,
    };
  }
  const normalised = normaliseSettings(raw);
  return { settings: normalised.settings, fallback: normalised.fallback, loaded: true, path, raw };
}

/** Read the settings file. A missing file is the documented default. */
export function loadSettings(dataDir) {
  const { raw, ...loaded } = readSettingsFile(dataDir);
  return loaded;
}

/** Read effective host settings; a failed read is not permission to resume. */
export function createEffectiveSettingsReader(dataDir) {
  let lastKnownPolicy = null;
  let requireExplicitEnabled = false;
  return () => {
    const { settings, loaded, fallback, raw } = readSettingsFile(dataDir);
    const record = loaded && raw && typeof raw === 'object' && !Array.isArray(raw);
    const missing = fallback.includes('missing-file');
    const absentFlag = record && !Object.hasOwn(raw, 'enabled');
    const explicitFlag = record && typeof raw.enabled === 'boolean';
    // Preserve defaults for genuinely new profiles and legacy records the
    // running host has not previously seen with an explicit or damaged switch.
    const bootstrap = !requireExplicitEnabled && (missing || absentFlag);
    if (!bootstrap) requireExplicitEnabled = true;
    const policyTrusted = record && !fallback.includes('inferencePolicy');
    if (policyTrusted && (Object.hasOwn(raw, 'inferencePolicy') || lastKnownPolicy === null)) {
      lastKnownPolicy = settings.inferencePolicy;
    }
    const inferencePolicy = lastKnownPolicy ?? (missing ? 'active-model' : 'local-only');
    if (!explicitFlag && !bootstrap) {
      const { roleReflection: ignored, ...rest } = settings;
      return { ...rest, enabled: false, autoAccept: false, inferencePolicy };
    }
    return { ...settings, inferencePolicy };
  };
}

/**
 * Write settings atomically. The caller passes a full object; anything it does
 * not own (version) is written by this function, never by the caller.
 */
export async function writeSettings(dataDir, next) {
  const normalised = normaliseSettings({ ...next, version: SETTINGS_VERSION });
  const path = join(dataDir, SETTINGS_FILE);
  await atomicWrite(path, `${JSON.stringify(normalised.settings, null, 2)}\n`);
  return { settings: normalised.settings, fallback: normalised.fallback, loaded: true, path };
}
