const namedSecrets = [
  ['stripe-key', /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{12,}\b/gu],
  ['llm-api-key', /\bsk-(?:(?:proj|ant(?:-api\d+)?|svcacct)-)?[A-Za-z0-9][A-Za-z0-9_-]{15,}(?![A-Za-z0-9_-])/gu],
  ['github-token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{22,})(?![A-Za-z0-9_])/gu],
  ['aws-access-key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/gu],
  ['google-api-key', /\bAIza[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/gu],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9][A-Za-z0-9-]{11,}(?![A-Za-z0-9-])/gu],
  ['pem-private-key', /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----(?:[\s\S]*?-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|[\s\S]*)/gu],
  ['bearer-token', /(?:["']?\b(Authorization)["']?\s*:\s*["']?)?\bBearer[ \t]+([A-Za-z0-9_~+/.=-]{8,})/giu],
  ['jwt', /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{3,}\.[A-Za-z0-9_-]{6,}(?![A-Za-z0-9_-])/gu],
  ['credentialed-url', /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@[^\s/]+/giu],
];
const assignment = /(?<![\p{L}\p{N}])["']?(?:(?:[\w.-]+[_-])?(?:api[_-]?key|secret(?:[_-]?(?:access[_-]?)?key)?|private[_-]?key|token|password)|(?:clientSecret|accessToken|refreshToken))["']?\s*[:=]\s*["']?([A-Za-z0-9_~+/.=-]{12,})(?![A-Za-z0-9_~+/.=-])/giu;
const digestOrId = /^(?:[a-f0-9]{40}|[a-f0-9]{64}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/iu;

function highEntropy(value) {
  if (digestOrId.test(value) || /^(?:process\.env\.|env\.)/u.test(value)
      || /^(?:[A-Z][A-Z0-9]*_)+[A-Z][A-Z0-9]*$/u.test(value)
      || /^[a-z]+(?:[A-Z][a-z]+)+$/u.test(value)) return false;
  const distinct = new Set(value).size;
  const classes = [/[a-z]/u, /[A-Z]/u, /\d/u, /[^\w]/u].filter(pattern => pattern.test(value)).length;
  return distinct >= 9 && (classes >= 3 || (classes >= 2 && /\d/u.test(value)) || distinct >= 16);
}

function isBearerCredential(token) {
  const value = token.replace(/\.+$/u, '');
  if (/^[a-f0-9]{16,}$/iu.test(value)) return true;
  const words = value.replace(/[./_-]/gu, '');
  if (/^(?:[A-Z]+|[A-Z]?[a-z]+(?:[A-Z][a-z]+)*)$/u.test(words)) return false;
  const mixedCase = /[a-z]/u.test(value) && /[A-Z]/u.test(value);
  return highEntropy(value) || (value.length >= 16 && (mixedCase || /[\d_~+/.=-]/u.test(value)));
}

function isAuthorizationCredential(token) {
  const value = token.replace(/\.+$/u, '');
  const placeholder = /^(?:authentication|authorization|credentials|placeholder|example|your[-_]?token)(?:[-_]*(?:token|here|value|goes))*$/iu;
  return value.length >= 16 && !placeholder.test(value);
}

function* secrets(value) {
  for (const [category, pattern] of namedSecrets) {
    for (const match of value.matchAll(pattern)) {
      if (category === 'bearer-token') {
        const [, header, token] = match;
        if (!isBearerCredential(token) && !(header && isAuthorizationCredential(token))) continue;
        if (header) {
          const end = match.index + match[0].length;
          yield { category, start: end - token.length, end };
          continue;
        }
      }
      if (category === 'llm-api-key' && !/^sk-(?:proj|ant|svcacct)-/u.test(match[0])) {
        const token = match[0].slice(3);
        if (!/^[A-Za-z0-9]{20,}$/u.test(token) && !highEntropy(token)) continue;
      }
      yield { category, start: match.index, end: match.index + match[0].length };
    }
  }
  for (const match of value.matchAll(assignment)) {
    if (highEntropy(match[1])) {
      const end = match.index + match[0].length;
      yield { category: 'credential-assignment', start: end - match[1].length, end };
    }
  }
}

function* strings(value) {
  const pending = [value];
  const seen = new WeakSet();
  while (pending.length) {
    const item = pending.pop();
    if (typeof item === 'string') yield item;
    else if (item && typeof item === 'object' && !seen.has(item)) {
      seen.add(item);
      for (const key of Reflect.ownKeys(item).reverse()) {
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        if (descriptor && Object.hasOwn(descriptor, 'value')) pending.push(descriptor.value);
      }
    }
  }
}

export function scanSecrets(fields) {
  for (const value of strings(fields)) {
    const hit = secrets(value).next();
    if (!hit.done) return hit.value.category;
  }
  return null;
}

export function redactSecrets(text) {
  const spans = [...secrets(text)].sort((left, right) => left.start - right.start || right.end - left.end);
  let output = '';
  let offset = 0;
  for (const { start, end } of spans) {
    if (end <= offset) continue;
    if (start >= offset) output += text.slice(offset, start) + '[REDACTED]';
    offset = end;
  }
  return output + text.slice(offset);
}

const phone = /(?<![0-9])(?:\+86[ \t-]*|(?:0086|86)[ \t-]+)?1[3-9]\d[ \t-]?\d{4}[ \t-]?\d{4}(?![0-9])/gu;
const orderLabel = /(?:快递单号|订单号|订单|单号|运单号|运单|流水号|编号|序列号|\b(?:order|tracking|serial)(?:[ \t]*(?:number|id|no\.?))?)\s*(?:为|是|\bis\b)?\s*[:：=#-]?\s*["'“‘]?\s*$/iu;
const idNumber = /(?<!\d)[1-9]\d{16}[\dXx](?![\dXx])/gu;
const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const checkDigits = '10X98765432';

function validResidentId(value) {
  const birth = value.slice(6, 10) + '-' + value.slice(10, 12) + '-' + value.slice(12, 14);
  const date = new Date(birth + 'T00:00:00.000Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== birth
      || date.getUTCFullYear() < 1800 || date.getTime() > Date.now()) return false;
  const sum = weights.reduce((total, weight, index) => total + weight * Number(value[index]), 0);
  return checkDigits[sum % 11] === value[17].toUpperCase();
}

export function detectPII(fields) {
  for (const value of strings(fields)) {
    for (const match of value.matchAll(phone)) {
      const before = value.slice(Math.max(0, match.index - 48), match.index);
      if (!orderLabel.test(before)) return 'cn-mobile';
    }
    for (const match of value.matchAll(idNumber)) if (validResidentId(match[0])) return 'cn-resident-id';
  }
  return null;
}

export function checkOutboundBoundary({ inferencePolicy = 'active-model', modelLocality = 'unknown',
  sessionTainted, contextCleared = false } = {}) {
  if (inferencePolicy === 'local-only' && sessionTainted !== false && modelLocality !== 'local' && contextCleared !== true) {
    return { allowed: false, code: 'REMOTE_TAINT_BLOCKED', reason: 'A clean session is required before remote inference.' };
  }
  return { allowed: true, code: null, reason: null };
}
