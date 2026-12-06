import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ENGINE_TOOL_SCHEMAS, EngineError, HandleStore, checkOutboundBoundary, createMemoryEngine,
  detectPII, redactSecrets, scanSecrets, validateToolArgs } from '../src/index.js';
import { classifySave, isUnchanged, isVisible, privateReceipt } from '../src/dedup.js';
import { readKnowledge, searchKnowledge } from '../src/queries.js';
import { assertReasonKind } from '../src/tools.js';

const context = { ownerId: 'owner', workspaceId: 'work', sessionId: 'one' };
const write = args => validateToolArgs('memory_write', args, context);
const M1 = 'M#abcd~1';
const M2 = 'M#efgh~2';

test('the package test script targets JavaScript test files with a Node 24-compatible glob', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.scripts.test, 'node --test test/*.test.js');
});

test('the model sees exactly four immutable flat schemas', () => {
  assert.deepEqual(ENGINE_TOOL_SCHEMAS.map(tool => tool.name), ['memory_write', 'memory_search', 'knowledge_search', 'knowledge_read']);
  for (const { parameters } of ENGINE_TOOL_SCHEMAS) {
    assert.equal(parameters.type, 'object');
    assert.equal(parameters.additionalProperties, false);
    for (const keyword of ['oneOf', 'anyOf', 'allOf']) assert.equal(Object.hasOwn(parameters, keyword), false);
  }
  const writeProperties = ENGINE_TOOL_SCHEMAS[0].parameters.properties;
  assert.deepEqual(Object.keys(writeProperties), [
    'op', 'target', 'targets', 'content', 'type', 'scope', 'tier', 'ttl_days', 'valid_to', 'slot_key',
    'tags', 'entities', 'related_ids', 'reason_kind', 'reason',
  ]);
  for (const field of ['expectedChangeId', 'expected_base_change_id', 'valid_from', 'sensitivity', 'authorization',
    'source_kind', 'owner_id', 'actor', 'user_confirmed', 'source_refs', 'idempotency_key', 'affect']) {
    assert.throws(() => write({ op: 'save', content: 'Preference', [field]: 'injected' }), { code: 'INVALID_ARGS' });
  }
  assert.throws(() => { writeProperties.type.enum = []; }, TypeError);
});

test('write variants validate required, forbidden, and bounded fields', () => {
  assert.deepEqual(write({ op: 'save', content: 'Hello', scope: 'workspace', ttl_days: 0.5 }), {
    op: 'save', content: 'Hello', scope: 'workspace:work', ttl_days: 0.5,
  });
  assert.equal(write({ op: 'save', content: 'Hello', valid_to: '2027-01-01T01:00:00+01:00' }).valid_to, '2027-01-01T00:00:00.000Z');
  assert.equal(write({ op: 'update', target: M1, tags: [] }).content, undefined);
  assert.deepEqual(write({ op: 'merge', targets: [M1, M2], content: 'Hello' }).targets, [M1, M2]);
  assert.deepEqual(write({ op: 'forget', target: M1, reason: 'requested' }), { op: 'forget', target: M1, reason: 'requested' });

  const invalid = [
    { op: 'save' }, { op: 'save', content: ' ', target: M1 }, { op: 'save', content: 'x', target: M1 },
    { op: 'save', content: 'x', targets: [M1, M2] }, { op: 'save', content: 'x', reason_kind: 'evolution' },
    { op: 'save', content: 'x', ttl_days: 1, valid_to: '2027-01-01' },
    ...[0, -1, Infinity, NaN, 36501, '1'].map(ttl_days => ({ op: 'save', content: 'x', ttl_days })),
    ...['2027-02-30', '2027-01-01T00:00:00', 'January 2027'].map(valid_to => ({ op: 'save', content: 'x', valid_to })),
    { op: 'update', content: 'x' }, { op: 'update', target: M1 }, { op: 'update', target: M1, reason: 'only reason' },
    { op: 'update', target: M1, tags: [], reason_kind: 'correction' },
    { op: 'update', target: M1, content: 'x', targets: [M1, M2] },
    { op: 'merge', targets: [M1, M1], content: 'x' }, { op: 'merge', targets: [M1], content: 'x' },
    { op: 'merge', targets: Array.from({ length: 21 }, (_, i) => 'M#abcd~' + i), content: 'x' },
    { op: 'merge', targets: [M1, M2], content: 'x', target: M1 },
    { op: 'merge', targets: [M1, M2], content: 'x', reason_kind: 'correction' },
    { op: 'forget', target: '*' }, { op: 'forget', target: [M1, M2] },
    ...Object.entries({ targets: [M1, M2], content: 'x', type: 'fact', scope: 'global', tier: 'detail', ttl_days: 1,
      valid_to: '2027-01-01', slot_key: 'a', tags: [], entities: [], related_ids: [], reason_kind: 'evolution' })
      .map(([key, value]) => ({ op: 'forget', target: M1, [key]: value })),
    { op: 'save', content: 'x', entities: Array(51).fill('x') }, { op: 'save', content: 'x', tags: [null] },
    { op: 'save', content: 'x', related_ids: [M1, M1] }, { op: 'save', content: 'x', slot_key: 'a b' },
    { op: 'save', get content() { throw new Error('Do not evaluate accessors'); } },
  ];
  for (const args of invalid) assert.throws(() => write(args), { code: 'INVALID_ARGS' });
  assert.throws(() => write({ op: 'save', content: 'x', scope: 'workspace:other' }), { code: 'SCOPE_FORBIDDEN' });
  assert.throws(() => validateToolArgs('memory_write', { op: 'save', content: 'x', scope: 'workspace' }), { code: 'INVALID_ARGS' });
});

test('read tools validate scope, compact-only arguments, path and budgets', () => {
  assert.deepEqual(validateToolArgs('memory_search', { query: 'npm' }), { query: 'npm', limit: 8, scope: 'all' });
  assert.throws(() => validateToolArgs('memory_search', { query: 'npm', response_format: 'full' }), { code: 'INVALID_ARGS' });
  for (const query of ['', '\n', '  ', '\uD800']) {
    assert.throws(() => validateToolArgs('memory_search', { query }), { code: 'INVALID_ARGS' });
  }
  assert.throws(() => validateToolArgs('memory_search', { query: 'x', scope: 'workspace:other' }, context), { code: 'SCOPE_FORBIDDEN' });
  for (const path of ['../secret', 'a/../b', './x', '/absolute', 'C:/a', 'C:relative', '\\\\server\\a',
    'a\\..\\b', 'a/.. /b', 'a/\0b', 'a//b', 'a/%2e%2e/b', 'folder/CON.txt', 'folder/NUL', 'file?.md']) {
    assert.throws(() => validateToolArgs('knowledge_search', { query: 'x', source: 'docs', path }), { code: 'INVALID_ARGS' });
  }
  assert.equal(validateToolArgs('knowledge_search', { query: 'x', source: 'both', path: 'src/read me.js' }).path, 'src/read me.js');
  assert.throws(() => validateToolArgs('knowledge_search', { query: 'hello' }), { code: 'INVALID_ARGS' });
  assert.throws(() => validateToolArgs('knowledge_search', { query: 'hello', source: 'docs', hops: 2 }), { code: 'INVALID_ARGS' });
  for (const args of [{ range: '40-1' }, { range: '0-8' }, { range: '1..2' }, { neighbors: 6 },
    { neighbors: 1.5 }, { tokenBudget: 63 }, { tokenBudget: 4097 }]) {
    assert.throws(() => validateToolArgs('knowledge_read', { ref: M1, ...args }), { code: 'INVALID_ARGS' });
  }
  assert.deepEqual(validateToolArgs('knowledge_read', { ref: M1, range: '1-40', neighbors: 5, tokenBudget: 64 }),
    { ref: M1, range: '1-40', neighbors: 5, tokenBudget: 64 });
});

test('reason kind requires matching user words and a compatible host pin', () => {
  for (const text of ['搞错了', '现在发现之前记错了', '其实不是 pnpm', 'I never used npm', 'That was wrong']) {
    assert.doesNotThrow(() => assertReasonKind('correction', text));
    assert.throws(() => assertReasonKind('evolution', text), { code: 'REASON_KIND_MISMATCH' });
  }
  for (const text of ['现在改用 pnpm', '换成 pnpm', 'switched to pnpm', 'from now on use pnpm']) {
    assert.doesNotThrow(() => assertReasonKind('evolution', text));
    assert.throws(() => assertReasonKind('correction', text), { code: 'REASON_KIND_MISMATCH' });
  }
  assert.throws(() => assertReasonKind('correction', '记错了', ['evolution']), { code: 'REASON_KIND_MISMATCH' });
  assert.throws(() => assertReasonKind('correction', 'Please remember pnpm'), { code: 'REASON_KIND_MISMATCH' });
  assert.throws(() => assertReasonKind('evolution', "I didn't switch to pnpm"), { code: 'REASON_KIND_MISMATCH' });
  for (const text of ['I never switched to pnpm', "I haven't actually switched to pnpm", 'I was not really changing to yarn',
    '我从未改用 pnpm', '我不是换成了 pnpm']) {
    assert.throws(() => assertReasonKind('evolution', text), { code: 'REASON_KIND_MISMATCH' });
  }
  for (const text of ['我没搞错', '我没记错', '我没有写错', 'That was not wrong, it was not a correction.',
    "That wasn't wrong, there was no correction."]) {
    assert.throws(() => assertReasonKind('correction', text), { code: 'REASON_KIND_MISMATCH' });
  }
});

test('reason kinds reject modal negation, questions and tentative proposals', () => {
  const evolving = [
    'I do not want to switch to pnpm',
    "I don't plan to switch to pnpm",
    "I won't switch to pnpm",
    '我不想改用 pnpm', '我不打算改用 pnpm', '我不会换成 pnpm',
    'Should we switch to pnpm', 'We switched to pnpm?', '现在改用 pnpm 吗',
    'Maybe we switched to pnpm', 'If we switch to pnpm, update the note', '假设我们改用 pnpm',
  ];
  for (const text of evolving) {
    assert.throws(() => assertReasonKind('evolution', text), { code: 'REASON_KIND_MISMATCH' }, text);
  }
  for (const text of ['Was that wrong?', 'Did you say I was wrong', 'Perhaps that was wrong', '假设我记错了', '我搞错了吗']) {
    assert.throws(() => assertReasonKind('correction', text), { code: 'REASON_KIND_MISMATCH' }, text);
  }
});

test('secret scanner catches named credentials, structured text and contextual assignments', () => {
  const samples = [
    'sk-' + 'abcdefghijklmnopqrstuvwxyz123456', 'sk-ant-api03-' + 'x'.repeat(30), 'sk-proj-' + 'y'.repeat(30),
    ...['ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_', 'github_pat_'].map(prefix => prefix + 'C1dE2fG3hI4jK5lM6nO7pQ8r'),
    'AKIA' + 'ABCDEFGHIJKLMNOP', 'ASIA' + 'ABCDEFGHIJKLMNOP', 'AIza' + 'a'.repeat(35),
    ...['xoxb-', 'xoxa-', 'xoxp-', 'xoxr-', 'xoxs-'].map(prefix => prefix + '123456-ABCdef-9876'),
    ...['sk_live_', 'rk_live_', 'sk_test_', 'rk_test_'].map(prefix => prefix + 'Aa12Bb34Cc56Dd'),
    '-----BEGIN OPENSSH PRIVATE KEY-----\nexample block\n-----END OPENSSH PRIVATE KEY-----',
    'Bearer 9a0BcDeFg12345', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.Zt29wTeQUmdA',
    'postgres://app:p%40ss@localhost/db', 'password="A9bvzuq_kL-3RjPq"', '"api_key": "7Etr3fKMw2cNhBxa"',
  ];
  for (const value of samples) {
    assert.ok(scanSecrets({ nested: [value] }), value.slice(0, 12));
    const redacted = redactSecrets('before ' + value + ' after');
    assert.ok(redacted.includes('[REDACTED]'));
    assert.ok(!redacted.includes(value));
    assert.equal(scanSecrets(redacted), null);
  }
  const digest = 'd90d5f4c2927a8113b53b612d044adbc';
  for (const value of [
    'commit ' + digest + '8a4df021', 'token: ' + digest.repeat(2), 'secret: 6cf51eef-e341-487a-9ad3-d20167ca7af1',
    'api_key=process.env.OPENAI_API_KEY', 'token=MY_APPLICATION_TOKEN', 'password=examplepassword',
    'token=someVeryLongNormalVariableName',
    'sk-this-is-a-normal-code-identifier', 'let authenticationToken = sessionTokenValue',
  ]) {
    assert.equal(scanSecrets(value), null, value);
    assert.equal(redactSecrets(value), value);
  }
});

test('explicit Authorization headers redact opaque credentials and scanner skips accessors', () => {
  const opaque = 'mmmmjjjjbbbbrrrrkkktttt';
  const header = 'Authorization: Bearer ' + opaque;
  assert.equal(scanSecrets(header), 'bearer-token');
  assert.ok(!redactSecrets(header).includes(opaque));
  assert.equal(scanSecrets('Authorization: Bearer placeholder-token'), null);
  assert.equal(scanSecrets('Authorization: Bearer 9a0BcDeFg12345'), 'bearer-token');
  let touched = false;
  const input = { nested: { value: header }, get secret() { touched = true; return opaque; } };
  input.nested.cycle = input;
  assert.equal(scanSecrets(input), 'bearer-token');
  assert.equal(scanSecrets({ get secret() { touched = true; return header; } }), null);
  const tags = [];
  Object.defineProperty(tags, '0', { get() { touched = true; return header; } });
  assert.throws(() => write({ op: 'save', content: 'notes', tags }), { code: 'INVALID_ARGS' });
  assert.equal(touched, false);
});

test('quoted Authorization credentials are detected and JSON stays valid after redaction', () => {
  const input = '{"Authorization": "Bearer abcdefghijklmnopqrstuvwx"}';
  assert.equal(scanSecrets(input), 'bearer-token');
  assert.deepEqual(JSON.parse(redactSecrets(input)), { Authorization: 'Bearer [REDACTED]' });
  const prose = 'Use Bearer authentication for this API';
  assert.equal(scanSecrets(prose), null);
  assert.equal(redactSecrets(prose), prose);
});

test('PII validates mainland mobile boundaries, context, calendar date and ID checksum', () => {
  for (const value of ['手机号 13800138000', '联系电话 +86 138-0013-8000', '138 0013 8000']) {
    assert.equal(detectPII({ entities: [value] }), 'cn-mobile');
  }
  for (const value of ['订单号：13800138000', '快递单号 +86 13800138000', '流水号=13800138000',
    '单号 13800138000', '编号 13800138000', 'order number: 13800138000', 'tracking ID #13800138000',
    'serial no. 13800138000', '订单号为13800138000', '0138001380009', '12800138000', '110105194912310021', '11010519490231002X']) {
    assert.equal(detectPII(value), null, value);
  }
  assert.equal(detectPII({ reason: '身份证 11010519491231002x' }), 'cn-resident-id');
});

test('Bearer prose stays intact while structured credentials and camel-case key assignments are redacted', () => {
  for (const prose of ['Use Bearer authentication for this API', 'Bearer authorization header',
    'Bearer CREDENTIALS are configured separately', 'Bearer counterrevolutionaries.', 'Bearer authentication/authorization guide']) {
    assert.equal(scanSecrets(prose), null, prose);
    assert.equal(redactSecrets(prose), prose);
  }
  for (const token of ['9a0BcDeFg12345', '0123456789abcdef', 'YWJjZGVmZ2hpamtsbW5vcA==',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.Zt29wTeQUmdA']) {
    assert.equal(scanSecrets('Bearer ' + token), 'bearer-token');
    assert.ok(!redactSecrets('Bearer ' + token).includes(token));
  }
  const key = 'A9bvzuq_kL-3RjPq';
  for (const name of ['secretKey', 'secretAccessKey', 'privateKey', 'private_key']) {
    assert.equal(scanSecrets(name + '=' + key), 'credential-assignment');
    assert.equal(redactSecrets(name + '=' + key), name + '=[REDACTED]');
  }
});

test('mobile country-code prefixes require separators and respect order labels', () => {
  for (const value of ['电话 0086 13800138000', '电话 0086-138-0013-8000',
    '手机 86\t13800138000', '手机 86-138-0013-8000', '电话 +8613800138000']) {
    assert.equal(detectPII(value), 'cn-mobile', value);
  }
  for (const value of ['8613800138000', '008613800138000', '订单号 86 13800138000',
    '运单号：0086-13800138000', 'tracking ID: 86-13800138000', 'serial: 0086 13800138000']) {
    assert.equal(detectPII(value), null, value);
  }
});

test('handles extend colliding prefixes and preserve immutable version bindings', () => {
  const handles = new HandleStore();
  const reg = (id, changeId) => handles.register(context, { memoryId: id, changeId, visibilityEpoch: 3 });
  const original = reg('M-20270101-aaaa1234', 'change-1');
  const collision = reg('M-20270101-bbbb1234', 'change-2');
  assert.match(original, /^M#1234~/);
  assert.match(collision, /^M#b1234~/);
  const advanced = reg('M-20270101-aaaa1234', 'change-3');
  assert.notEqual(original, advanced);
  assert.equal(reg('M-20270101-aaaa1234', 'change-1'), original);
  assert.deepEqual(handles.resolve(context, original), {
    handle: original, kind: 'M', memoryId: 'M-20270101-aaaa1234', changeId: 'change-1', expectedBaseChangeId: 'change-1',
    visibilityEpoch: 3, ownerId: 'owner', workspaceKey: 'work', sessionId: 'one',
  });
  assert.ok(Object.isFrozen(handles.resolve(context, original)));
  assert.equal(handles.resolve(context, 'M#1234'), undefined);
  for (const change of [{ ownerId: 'foreign' }, { workspaceId: null }, { sessionId: 'two' }]) {
    assert.equal(handles.resolve({ ...context, ...change }, original), undefined);
  }
});

test('handle and session LRU eviction cannot reissue a stale capability', () => {
  const handles = new HandleStore({ maxHandlesPerSession: 2, maxSessions: 2 });
  const register = (sessionId, kind, memoryId) => handles.register({ ...context, sessionId }, { kind, memoryId, changeId: 'v1' });
  const first = register('one', 'M', 'one');
  const evicted = register('one', 'M', 'two');
  handles.resolve(context, first);
  const doc = register('one', 'D', 'three');
  assert.match(doc, /^D#/);
  assert.equal(handles.resolve(context, evicted), undefined);
  const history = register('two', 'H', 'turn');
  assert.match(history, /^H#/);
  handles.resolve(context, doc);
  register('three', 'M', 'temp');
  assert.equal(handles.resolve({ ...context, sessionId: 'two' }, history), undefined);
  assert.notEqual(register('two', 'H', 'turn'), history);
  handles.clear();
  assert.equal(handles.resolve(context, doc), undefined);
  assert.notEqual(register('one', 'M', 'one'), first);
});

const now = Date.parse('2027-02-01T00:00:00.000Z');
const record = { memory_id: 'm1', owner_id: 'owner', status: 'active', type: 'preference', scope: 'workspace:work',
  content: '用 npm', tags: [], entities: [], slot_key: null, related_ids: [], valid_from: '2027-01-01T00:00:00.000Z', valid_to: null };

test('literal NOOP detects every semantic field and retains polarity, qualifiers and order', () => {
  const noisy = { ...record, content: 'Cafe\u0301\r\n  用 npm', tags: ['  fast  build '], entities: [' npm '], tier: 'detail' };
  assert.ok(isUnchanged(noisy, { ...noisy, content: 'Café 用 npm', tags: ['fast build'], entities: ['npm'], sensitivity: 'normal' }));
  for (const changed of [{ content: '不用 npm' }, { content: '仅在 CI 用 npm' }, { type: 'fact' }, { scope: 'global' },
    { tier: 'core' }, { valid_from: '2027-01-02T00:00:00Z' }, { valid_to: '2027-02-02T00:00:00Z' }, { sensitivity: 'private' }, { tags: ['CI'] },
    { entities: ['npm'] }, { slot_key: 'manager' }, { related_ids: ['m2'] }]) {
    assert.equal(isUnchanged(record, { ...record, ...changed }), false);
  }
  assert.equal(isUnchanged({ ...record, tags: ['a', 'b'] }, { ...record, tags: ['b', 'a'] }), false);
});

test('dedup requires current equivalence and never exposes private fuzzy matches', () => {
  const decide = (candidate, records = [record]) => classifySave(candidate, records, context, now);
  assert.equal(decide({ ...record, content: ' 用  npm ' }).code, 'DUPLICATE_EXISTS');
  for (const changed of [{ content: '不用 npm' }, { content: '仅在 CI 用 npm' }, { slot_key: 'different' },
    { valid_to: '2027-03-01T00:00:00.000Z' }, { valid_from: '2027-03-01T00:00:00.000Z' }]) {
    assert.equal(decide({ ...record, ...changed }).code, 'POSSIBLE_CONFLICT');
  }
  assert.equal(decide({ ...record, type: 'fact' }), null);
  const privateRecord = { ...record, sensitivity: 'private' };
  assert.deepEqual(decide(record, [privateRecord]), { code: 'PRIVATE_NOOP', record: privateRecord });
  assert.equal(decide({ ...record, content: '不用 npm' }, [{ ...record, sensitivity: 'private' }]), null);
  assert.equal(decide(record, [{ ...record, valid_to: '2027-02-01T00:00:00Z' }]), null);
  assert.equal(decide(record, [{ ...record, owner_id: 'foreign' }, { ...record, scope: 'workspace:other' }]), null);
  assert.equal(isVisible({ ...record, valid_from: new Date(now).toISOString() }, context, now), true);
  const receipt = { ok: true, op: 'save', status: 'saved_private', sensitivity: 'private', savedTier: 'detail',
    includedInCard: false, notice: '已按隐私条目保存，不进核心卡' };
  assert.equal(JSON.stringify(privateReceipt()), JSON.stringify(receipt));
  for (const op of ['update', 'merge']) assert.deepEqual(privateReceipt(op), { ...receipt, op });
});

test('hard dedup compares qualifying metadata and hides legacy PII from all conflict ranks', () => {
  const privateRecord = { ...record, content: 'Dispatch procedure', tags: ['on duty', 'priority'],
    entities: ['service A', '11010519491231002X'], sensitivity: null, slot_key: 'dispatch' };
  const match = { ...privateRecord, tags: ['priority', 'on  duty', 'priority'], entities: [...privateRecord.entities].reverse() };
  assert.equal(isVisible(privateRecord, context, now), false);
  assert.deepEqual(classifySave(match, [privateRecord], context, now), { code: 'PRIVATE_NOOP', record: privateRecord });
  assert.equal(classifySave({ ...match, tags: ['night shift'] }, [privateRecord], context, now), null);
  const visible = { ...record, content: 'Use port 8080', entities: ['service-A'], tags: ['desk'] };
  assert.deepEqual(classifySave({ ...visible, entities: ['service-B'] }, [visible], context, now),
    { code: 'POSSIBLE_CONFLICT', records: [visible] });
  assert.deepEqual(classifySave({ ...visible, tags: ['lab'] }, [visible], context, now),
    { code: 'POSSIBLE_CONFLICT', records: [visible] });
});

test('visible save outcomes take priority over an exact private match in any order', () => {
  const visible = { ...record, content: 'Call dispatch' };
  const candidate = { ...record, content: 'Call dispatch at 13800138000' };
  const hidden = { ...candidate, memory_id: 'hidden', sensitivity: 'private' };
  const conflict = { code: 'POSSIBLE_CONFLICT', records: [visible] };
  for (const records of [[visible], [hidden, visible], [visible, hidden]]) {
    assert.deepEqual(classifySave(candidate, records, context, now), conflict);
  }
  const exact = { ...visible, memory_id: 'visible' };
  const privateCopy = { ...exact, memory_id: 'hidden', sensitivity: 'private' };
  assert.deepEqual(classifySave(exact, [privateCopy, exact], context, now), { code: 'DUPLICATE_EXISTS', record: exact });
  assert.deepEqual(classifySave(candidate, [hidden], context, now), { code: 'PRIVATE_NOOP', record: hidden });
});

test('conflict ranking stays within the candidate scope and returns the same top two for any input order', () => {
  const candidate = { ...record, slot_key: 'node-pm' };
  const fuzzy = { ...record, memory_id: 'm-z', content: 'CI 用 npm' };
  const fuzzyTie = { ...fuzzy, memory_id: 'm-a' };
  const weaker = { ...record, memory_id: 'm-0', content: 'Only during deployment use 用 npm' };
  const flip = { ...record, memory_id: 'm-flip', content: '不用 npm' };
  const slot = { ...record, memory_id: 'm-slot', slot_key: 'node-pm', content: 'Package rules' };
  const global = { ...slot, scope: 'global' };
  const hidden = { ...slot, memory_id: 'm-hidden', sensitivity: 'private' };
  assert.equal(classifySave(candidate, [global, hidden], context, now), null);
  for (const records of [[fuzzy, flip, global, hidden, slot, fuzzyTie], [fuzzyTie, slot, hidden, global, flip, fuzzy]]) {
    assert.deepEqual(classifySave(candidate, records, context, now), { code: 'POSSIBLE_CONFLICT', records: [slot, flip] });
  }
  assert.deepEqual(classifySave(candidate, [weaker, fuzzy, fuzzyTie], context, now),
    { code: 'POSSIBLE_CONFLICT', records: [fuzzyTie, fuzzy] });
});

test('local-only transport denies remote and unknown inference until context is cleared', () => {
  for (const modelLocality of ['remote', 'unknown', undefined]) {
    const options = { inferencePolicy: 'local-only', sessionTainted: true, modelLocality };
    const denied = checkOutboundBoundary(options);
    assert.equal(denied.allowed, false);
    assert.equal(denied.code, 'REMOTE_TAINT_BLOCKED');
    assert.ok(denied.reason);
    assert.equal(checkOutboundBoundary({ ...options, contextCleared: true }).allowed, true);
  }
  assert.deepEqual(checkOutboundBoundary({ inferencePolicy: 'local-only', sessionTainted: true, modelLocality: 'local' }),
    { allowed: true, code: null, reason: null });
  assert.equal(checkOutboundBoundary({ modelLocality: 'remote', sessionTainted: true }).allowed, true);
  for (const sessionTainted of [undefined, null, 'unknown']) {
    const options = { inferencePolicy: 'local-only', modelLocality: 'remote', sessionTainted };
    assert.equal(checkOutboundBoundary(options).code, 'REMOTE_TAINT_BLOCKED');
    assert.equal(checkOutboundBoundary({ ...options, contextCleared: true }).allowed, true);
  }
  assert.equal(checkOutboundBoundary({ inferencePolicy: 'local-only', modelLocality: 'remote' }).code, 'REMOTE_TAINT_BLOCKED');
  assert.equal(checkOutboundBoundary({ inferencePolicy: 'local-only', modelLocality: 'remote', sessionTainted: false }).allowed, true);
});

test('construction and closed-state checks require no Git subprocess', async () => {
  const engine = createMemoryEngine({ root: '.', ownerId: 'owner' });
  assert.strictEqual(engine.getToolDefinitions(), ENGINE_TOOL_SCHEMAS);
  assert.equal(engine.state, 'idle');
  assert.deepEqual(await engine.executeTool('memory_search', { query: 'x' }), { ok: false, code: 'ENGINE_NOT_OPEN' });
  assert.throws(() => engine.createTurnContext(), { code: 'ENGINE_NOT_OPEN' });
  const closed = engine.close();
  assert.strictEqual(engine.close(), closed);
  await closed;
  await assert.rejects(engine.open(), error => error instanceof EngineError && error.code === 'ENGINE_CLOSED');
});

test('knowledge projections enforce source versions, session provenance and serialized budgets without Git', async () => {
  const handles = new HandleStore();
  const doc = { sourceId: 'doc', ownerId: 'owner', scope: 'workspace:work', path: 'docs/readme.md', revision: 'r1',
    contentHash: 'original', content: 'first line\nsecond line\n' + '深'.repeat(120) };
  const history = { ownerId: 'owner', scope: 'global', sessionId: 'allowed', role: 'user', id: 'turn1', content: 'Topic explanation' };
  const { results } = await searchKnowledge({ source: 'both', scope: 'all', limit: 8 }, context, {
    barrier: () => now, register: row => handles.register(context, row),
    docsSearch: async ({ hops }) => {
      assert.equal(hops, 0);
      return [doc, { ...doc, scope: 'workspace:other' }];
    },
    historySearch: async () => [history, { ...history, id: 'result', event_type: 'tool/result' }],
  });
  assert.equal(results.length, 2);
  const docRef = results.find(result => result.role === 'document').ref;
  const historyRef = results.find(result => result.role === 'user').ref;
  const options = {
    resolve: ref => handles.resolve(context, ref), barrier: () => now, records: () => [],
    docReader: async () => ({ item: doc }),
    historyReader: async () => ({ item: history, neighbors: [
      { ...history, id: 'a', sessionId: 'foreign', content: 'disallowed' },
      { ...history, id: 'b', suppressed: true, content: 'disallowed' },
      { ...history, id: 'c', role: 'assistant', content: 'visible' },
    ] }),
  };
  assert.equal((await readKnowledge({ ref: docRef, range: '2-2' }, context, options)).content, 'second line');
  const small = await readKnowledge({ ref: docRef, tokenBudget: 64 }, context, options);
  assert.ok(Buffer.byteLength(JSON.stringify(small)) <= 64);
  const nearby = await readKnowledge({ ref: historyRef, neighbors: 1, tokenBudget: 160 }, context, options);
  assert.deepEqual(nearby.neighbors, [{ role: 'assistant', content: 'visible' }]);
  history.content = 'Edited without a version bump';
  await assert.rejects(readKnowledge({ ref: historyRef }, context, options), { code: 'STALE_REF' });
  const missingBody = await searchKnowledge({ source: 'history', scope: 'all', limit: 8 }, context, {
    barrier: () => now, register: row => handles.register(context, row),
    historySearch: async () => [{ ...history, content: undefined, summary: 'Unverifiable summary' }],
  });
  assert.deepEqual(missingBody.results, []);
  doc.contentHash = 'changed';
  await assert.rejects(readKnowledge({ ref: docRef }, context, options), { code: 'STALE_REF' });
});
