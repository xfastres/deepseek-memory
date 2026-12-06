import { MEMORY_TIERS, MEMORY_TYPES, RESOLUTION_KINDS } from '../../provider-git-ledger/src/schema.js';
import { EngineError } from './errors.js';

export const WRITE_OPS = Object.freeze(['save', 'update', 'merge', 'forget']);
export const HANDLE_PATTERN = '^[MDH]#[A-Za-z0-9._-]{1,128}~[A-Za-z0-9-]{1,64}$';
const handle = { type: 'string', pattern: HANDLE_PATTERN };
const text = (maxLength) => ({ type: 'string', minLength: 1, maxLength });
const choose = (values) => ({ type: 'string', enum: values });
const integer = (minimum, maximum, defaultValue) => ({
  type: 'integer', minimum, maximum, ...(defaultValue === undefined ? {} : { default: defaultValue }),
});
const list = (items, maxItems, minItems = 0, uniqueItems = false) =>
  ({ type: 'array', items, minItems, maxItems, ...(uniqueItems ? { uniqueItems } : {}) });
const scope = (read) => ({
  ...text(256), pattern: '^(?:global|workspace|' + (read ? 'all|' : '') + 'workspace:[^\\s\\p{Cc}]+)$',
});
const dateTime = /^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/u;
const rangePattern = '^[1-9][0-9]{0,8}-[1-9][0-9]{0,8}$';
const writeFields = {
  op: choose(WRITE_OPS), target: handle, targets: list(handle, 20, 2, true),
  content: text(8192), type: choose(MEMORY_TYPES), scope: scope(false), tier: choose(MEMORY_TIERS),
  ttl_days: { type: 'number', exclusiveMinimum: 0, maximum: 36500 },
  valid_to: text(64), slot_key: { ...text(128), pattern: '^[^\\s\\p{Cc}]+$' },
  tags: list(text(200), 20), entities: list(text(200), 50), related_ids: list(handle, 20, 0, true),
  reason_kind: choose(RESOLUTION_KINDS), reason: text(4000),
};
const mutable = ['content', 'type', 'scope', 'tier', 'ttl_days', 'valid_to', 'slot_key', 'tags', 'entities', 'related_ids'];
const variants = {
  save: { required: ['content'], fields: mutable },
  update: { required: ['target'], fields: ['target', 'reason_kind', ...mutable] },
  merge: { required: ['targets', 'content'], fields: ['targets', ...mutable] },
  forget: { required: ['target'], fields: ['target'] },
};
const mutableRead = { query: text(8192), scope: scope(true), limit: integer(1, 20, 8) };

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

const definition = (name, description, properties, required) => ({
  name, description, parameters: { type: 'object', additionalProperties: false, properties, required },
});
export const ENGINE_TOOL_SCHEMAS = deepFreeze([
  definition('memory_write', 'Save, update, merge or forget a memory with current user authorization.', writeFields, ['op']),
  definition('memory_search', 'Search active memories and return compact references.', {
    ...mutableRead, type: choose(MEMORY_TYPES),
  }, ['query']),
  definition('knowledge_search', 'Search authorized conversation history and local documents.', {
    ...mutableRead, source: choose(['history', 'docs', 'both']), path: text(1024),
  }, ['query', 'source']),
  definition('knowledge_read', 'Read a current memory, document, or history reference.', {
    ref: handle, range: { type: 'string', pattern: rangePattern },
    neighbors: integer(0, 5), tokenBudget: integer(64, 4096),
  }, ['ref']),
]);

const schemas = new Map(ENGINE_TOOL_SCHEMAS.map(({ name, parameters }) => [name, parameters]));
const invalid = () => { throw new EngineError('INVALID_ARGS'); };

export function isSafeRelativePath(path) {
  if (typeof path !== 'string' || !path.isWellFormed() || !path.trim() || path.length > 1024
      || /[\\:?"<>|*\p{Cc}]/u.test(path) || /%(?:2e|2f|5c|25)/iu.test(path)) return false;
  return path.split('/').every(part => part !== '' && !/[. ]$/u.test(part)
    && !/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(part));
}

function normalizeTime(value) {
  if (!dateTime.test(value)) invalid();
  const day = new Date(value.slice(0, 10) + 'T00:00:00.000Z');
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== value.slice(0, 10)) invalid();
  const time = new Date(value);
  if (!Number.isFinite(time.getTime())) invalid();
  return time.toISOString();
}

function validateValue(value, rule) {
  if (rule.type === 'array') {
    if (!Array.isArray(value) || value.length < rule.minItems || value.length > rule.maxItems) invalid();
    const items = Array.from({ length: value.length }, (_, index) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, index);
      if (!descriptor || !Object.hasOwn(descriptor, 'value')) invalid();
      return validateValue(descriptor.value, rule.items);
    });
    if (rule.uniqueItems && new Set(items).size !== items.length) invalid();
    return items;
  }
  if (rule.type === 'string') {
    if (typeof value !== 'string' || !value.isWellFormed() || value.length > (rule.maxLength ?? 256) || !value.trim()) invalid();
    if (rule.enum && !rule.enum.includes(value)) invalid();
    if (rule.pattern === HANDLE_PATTERN) {
      // Resolve stale, foreign, and raw IDs uniformly at the handle boundary.
      if (/[\s*\p{Cc}]/u.test(value)) invalid();
    } else if (rule.pattern && !new RegExp(rule.pattern, 'u').test(value)) invalid();
    return value;
  }
  if (!Number.isFinite(value) || (rule.type === 'integer' && !Number.isInteger(value))
      || value < rule.minimum || value > rule.maximum || value <= rule.exclusiveMinimum) invalid();
  return value;
}

export function resolveScope(value, workspaceId, { read = false } = {}) {
  if (value === 'global' || (read && value === 'all')) return value;
  if (value === 'workspace') {
    if (workspaceId === null || workspaceId === undefined) invalid();
    return 'workspace:' + workspaceId;
  }
  if (typeof value === 'string' && value.startsWith('workspace:')) {
    if (workspaceId != null && value === 'workspace:' + workspaceId) return value;
    throw new EngineError('SCOPE_FORBIDDEN');
  }
  return invalid();
}

export function validateToolArgs(name, input, { workspaceId = null, trusted = false } = {}) {
  const schema = schemas.get(name);
  if (!schema || !input || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) invalid();
  const extras = trusted && name === 'memory_write' ? { sensitivity: choose(['normal', 'private']) } : {};
  const args = {};
  for (const key of Reflect.ownKeys(input)) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    const rule = Object.hasOwn(schema.properties, key) ? schema.properties[key] : extras[key];
    if (typeof key !== 'string' || !Object.hasOwn(descriptor, 'value')
        || (!Object.hasOwn(schema.properties, key) && !Object.hasOwn(extras, key))) invalid();
    args[key] = validateValue(descriptor.value, rule);
  }
  if (schema.required.some(key => !Object.hasOwn(args, key))) invalid();
  if (name === 'memory_write') {
    const variant = variants[args.op];
    const fields = trusted && args.op !== 'forget' ? [...variant.fields, 'sensitivity'] : variant.fields;
    if (variant.required.some(key => !Object.hasOwn(args, key))
        || Object.keys(args).some(key => !['op', 'reason', ...fields].includes(key))) invalid();
    if (args.op === 'update' && ((!mutable.some(key => Object.hasOwn(args, key)) && !Object.hasOwn(args, 'sensitivity'))
        || (args.reason_kind !== undefined && args.content === undefined))) invalid();
    if (args.ttl_days !== undefined && args.valid_to !== undefined) invalid();
    if (args.valid_to !== undefined) args.valid_to = normalizeTime(args.valid_to);
  } else if (name !== 'knowledge_read') {
    args.limit ??= 8;
    args.scope ??= 'all';
    if (args.path !== undefined && !isSafeRelativePath(args.path)) invalid();
  } else if (args.range !== undefined) {
    const [start, end] = args.range.split('-').map(Number);
    if (start > end) invalid();
  }
  if (args.scope !== undefined) args.scope = resolveScope(args.scope, workspaceId, { read: name !== 'memory_write' });
  return args;
}

const correction = /搞错|记错|写错|说错|弄错|更正|纠正|不对(?:$|[，。！!,. ])|其实不(?:是|用)|从未|(?:\b(?:was|were|is) wrong\b|\bnever (?:used|was|were)\b|\b(?:mistaken|typo|correction|incorrect|I meant|actually (?:not|use[ds]?))\b)/iu;
const evolution = /改为|改用|换成|切换到|转用|换用|不再|(?:现在|以后|从今|今后)(?:开始|就|只|都)?(?:用|使用|采用|偏好|走|选)|\b(?:switch(?:ed)? to|changed? to|moved? to|from now on|going forward|now (?:use[ds]?|prefer|using)|no longer)\b/iu;
const deniesSwitch = [
  /\b(?:never|not|no|won['’]t|will not|wouldn['’]t|would not|shouldn['’]t|should not|can['’]t|cannot|did(?:n['’]t| not)|do(?:n['’]t| not)|doesn['’]t|does not|haven['’]t|have not|hasn['’]t|has not|wasn['’]t|was not|refuse[sd]?|avoid(?:ed|ing)?)\s+(?:(?:actually|really|ever)\s+)?(?:(?:want(?:ing)?|plan(?:ning)?|intend(?:ing)?|going|trying|need(?:ing)?|ready|willing)\s+(?:to\s+)?|to\s+)?(?:switch(?:ed|ing)?|chang(?:e|ed|ing)|mov(?:e|ed|ing)|migrat(?:e|ed|ing))\b/iu,
  /(?:没有|并未|没|不是|不要|别|从未|不想|不打算|不准备|不会|拒绝)(?:真的|实际|曾经|要|去)?(?:改为|改用|换成|切换|转用|换用)/u,
];
const deniesCorrection = /(?:没有|并未|没|不是|从未)(?:真的|实际|曾经)?(?:搞错|记错|写错|说错|弄错|更正|纠正)|\b(?:not|never|no|(?:was|were|is|did)n['’]t)\s+(?:(?:a|really|actually)\s+)?(?:wrong|mistaken|incorrect|correction|typo)\b/iu;
const uncertainReason = [
  /[?？]\s*$/u,
  /^\s*(?:should|could|would|can|may|might|shall|do|does|did|is|are|will)\b/iu,
  /(?:吗|呢|要不要|是不是|好不好|行不行|对不对)\s*$/u,
  /\b(?:if|whether|suppose|assuming|maybe|perhaps|might|considering|thinking about|wonder(?:ing)?)\b/iu,
  /(?:如果|假如|假设|要是|也许|可能|大概|或许|考虑要不要)/u,
];

export function assertReasonKind(kind, userText, allowedKinds) {
  if (kind === undefined) return;
  if (uncertainReason.some(pattern => pattern.test(userText))) throw new EngineError('REASON_KIND_MISMATCH');
  const isCorrection = correction.test(userText) && !deniesCorrection.test(userText);
  const isEvolution = evolution.test(userText) && !deniesSwitch.some(pattern => pattern.test(userText));
  if ((allowedKinds && !allowedKinds.includes(kind))
      || (kind === 'correction' ? !isCorrection || isEvolution : !isEvolution || isCorrection)) {
    throw new EngineError('REASON_KIND_MISMATCH');
  }
}
