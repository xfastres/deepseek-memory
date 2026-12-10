import { createHash } from 'node:crypto';

export const sha256 = value => createHash('sha256').update(value).digest('hex');

export function canonical(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string' ||
      typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  }
  throw new Error('non-canonical value');
}

export const hash = value => sha256(canonical(value));
export function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}
export const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
export const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const canonicalLedgerMemoryId = /^M-\d{8}-[0-9a-f]{8}$/u;
export const memoryId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value) &&
  (canonicalLedgerMemoryId.test(value) || !/^M(?:\d|[_.-]|$)/i.test(value));
export const sensitivity = Object.freeze(['normal', 'local_only', 'private']);
export const domains = Object.freeze(['companion', 'work', 'mixed']);
export const traits = Object.freeze(['openness', 'extraversion', 'agreeableness', 'conscientiousness', 'stability', 'independence']);
export const RULE_SET_V1 = Object.freeze({
  version: 'rules@1.0.0', emotionHalfLifeHours: 36, negativeHalfLifeFactor: 0.75,
  resolveMultiplier: 0.25, crossDomain: 0.20, emotionMinimum: 0.05, mixedMinimum: 0.12,
  valence: Object.freeze([-0.85, -0.40, 0, 0.40, 0.85]),
  arousal: Object.freeze([0.20, 0.55, 0.85]), significance: Object.freeze([0.15, 0.30, 0.50, 0.75, 0.95]),
  baselineRiseDays: 3, baselineFallDays: 30, interestHalfLife: 30,
  majorGrowth: 0.20, lifetimeGrowth: 0.30, growthWindow: 24, stepCap: 0.025, monthlyCap: 0.030,
  automaticConsolidation: false,
});

export function scopeValid(scope, workspaceId) {
  return scope === 'global' && workspaceId === null || scope === 'workspace' && identifier(workspaceId);
}

export function normalizeView(options = {}) {
  const { workspaceId = null, routeView = 'remote', domain = 'mixed',
    now = new Date().toISOString(), l1Head = null } = options;
  requireThat(workspaceId === null || identifier(workspaceId), 'invalid workspace');
  requireThat(['remote', 'local'].includes(routeView) && domains.includes(domain) && timestamp(now), 'invalid view');
  return { workspaceId, routeView, domain, now, l1Head, ...(options.roleReflection === true ? { roleReflection: true } : {}) };
}

export const references = event => [...new Set([...event.depends_on, ...event.derived_from, ...event.resolves])];
export function canSee(event, view, effectiveSensitivity = event.sensitivity) {
  return scopeValid(event.scope, event.workspace_id) &&
    (event.scope === 'global' || event.workspace_id === view.workspaceId) &&
    sensitivity.indexOf(effectiveSensitivity) >= 0 &&
    sensitivity.indexOf(effectiveSensitivity) <= (view.routeView === 'local' ? 1 : 0);
}
