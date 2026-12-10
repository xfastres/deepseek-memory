import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CharacterCore } from '../../packages/character-core/src/index.js';
import { buildLinkedWebProfile, parseWebReadyLine, profileRollbackChanges, smokeEnvironment, withoutMemoryBundle } from './dsh-profile-smoke.mjs';

// Shape of the rc.5 manifest written by profile.ts / official-bundles.
const shippedManifest = {
  name: 'dsh-profile-web',
  private: true,
  dependencies: { '@fixture/other': '1.0.0' },
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
  unrelated: { keep: true },
};
const bundle = '@local/dsh-memory';
const source = '/scratch/AI Brain/packages/dsh-memory';

test('links the actual source package as the last normal Web bundle without replacing template fields', () => {
  const original = structuredClone(shippedManifest);
  const result = buildLinkedWebProfile(original, source);
  assert.deepEqual(result, {
    ...original,
    dependencies: { ...original.dependencies, [bundle]: 'link:' + source },
    dsh: { profile: { bundles: [...original.dsh.profile.bundles, bundle] } },
  });
  assert.deepEqual(original, shippedManifest);
  assert.throws(() => buildLinkedWebProfile(result, source), /already/i);
  assert.throws(() => buildLinkedWebProfile(original, 'packages/dsh-memory'), /absolute/i);
  assert.throws(() => buildLinkedWebProfile({ ...original, dsh: { profile: { bundles: [] } } }, source), /Web profile/i);
});

test('readiness only accepts the rc.5 tokenized IPv4 loopback root; rejected URLs are not echoed', () => {
  assert.equal(parseWebReadyLine('dsh web: opening the default browser'), null);
  assert.equal(parseWebReadyLine('noise: http://127.0.0.1:32501/?token=fixture-only'), null);
  assert.equal(parseWebReadyLine('dsh web: http://127.0.0.1:32501/?token=fixture-only').href,
    'http://127.0.0.1:32501/?token=fixture-only');
  for (const bad of [
    'https://127.0.0.1:32501/?token=fixture-only',
    'http://example.com:32501/?token=fixture-only',
    'http://user@127.0.0.1:32501/?token=fixture-only',
    'http://127.0.0.1:32501/api/?token=fixture-only',
    'http://127.0.0.1:32501/?token=fixture-only&token=another',
    'http://127.0.0.1:32501/?token=fixture-only#anchor',
    'http://127.0.0.1:32501/',
    'http://127.0.0.1:0/?token=fixture-only',
    'http://127.1:32501/?token=fixture-only',
  ]) assert.throws(() => parseWebReadyLine('dsh web: ' + bad), e =>
    /loopback/u.test(e.message) && !e.message.includes('fixture-only'));
});

test('profile and settings live under a disposable home; subprocesses cannot inherit model credentials', () => {
  const env = smokeEnvironment('/scratch/temp', '/usr/bin/git');
  assert.equal(env.HOME, '/scratch/temp/home');
  assert.equal(env.DSH_HOME, '/scratch/temp/home/.dsh');
  assert.equal(env.DSH_TELEMETRY_DISABLED, '1');
  assert.equal(env.GIT_CONFIG_NOSYSTEM, '1');
  for (const name of ['DEEPSEEK_API_KEY','OPENAI_API_KEY','DSH_MEMORY_DATA_DIR','DSH_CHARACTER_DATA_DIR',
                      'HTTP_PROXY','HTTPS_PROXY','NODE_OPTIONS','XDG_RUNTIME_DIR']) {
    if (name === 'XDG_RUNTIME_DIR') { assert.equal(env[name], '/scratch/temp/run'); continue; }
    assert.equal(Object.hasOwn(env, name), false);
  }
});

function offlinePnpm(folder, root, env, args) {
  const pnpm = process.env.AI_BRAIN_PNPM_CLI;
  const executable = pnpm ? process.execPath : 'pnpm';
  const params = [...(pnpm ? [pnpm] : []), ...args, '--store-dir', join(root, 'pnpm-store')];
  const result = spawnSync(executable, params, {
    cwd: folder, env: { ...env, pnpm_config_offline: 'true', pnpm_config_ignore_scripts: 'true',
      // Only used by the fixture's fallback pnpm lookup, not the real host runner.
      PATH: process.env.PATH },
    encoding: 'utf8', timeout: 30_000,
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stdout + result.stderr);
}

test('rc.5 hoisted profile rollback only changes the selected Bundle/dep, not its other link, lock or role', async t => {
  const root = mkdtempSync(join(tmpdir(), 'ai-brain-hoisted-profile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = smokeEnvironment(root, '/usr/bin/git');
  const folder = join(env.DSH_HOME, 'profiles', 'web');
  const unrelated = join(root, 'unrelated');
  for (const dir of [folder, unrelated, env.TMPDIR]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(unrelated, 'package.json'), JSON.stringify({ name:'@fixture/other', version:'1.0.0' }));
  writeFileSync(join(folder, 'pnpm-workspace.yaml'), 'packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n');
  const roleDir = join(env.DSH_HOME, 'dsh-memory', 'character-core');
  await CharacterCore.open(roleDir, { bornName: 'Synthetic install smoke' });
  const identity = join(roleDir, 'identity.json');
  const journal = join(roleDir, 'journal.jsonl');
  const before = [readFileSync(identity), readFileSync(journal)];
  const original = { ...shippedManifest, dependencies: { '@fixture/other': 'link:' + unrelated } };
  const file = join(folder, 'package.json');
  const lock = join(folder, 'pnpm-lock.yaml');
  const write = manifest => writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
  const runPnpm = args => offlinePnpm(folder, root, env, args);
  const install = () => runPnpm(['install', '--offline', '--ignore-scripts', '--no-frozen-lockfile']);
  write(original);
  install();
  const originalLock = readFileSync(lock);
  const checkout = realpathSync(fileURLToPath(new URL('../../packages/dsh-memory/', import.meta.url)));
  const revised = buildLinkedWebProfile(original, checkout);
  write(revised);
  install();
  assert.equal(realpathSync(join(folder, 'node_modules', '@local', 'dsh-memory')), checkout);

  const deselected = withoutMemoryBundle(revised);
  assert.equal(deselected.dependencies[bundle], 'link:' + checkout,
    'leave the dependency installed until pnpm can remove it');
  assert.deepEqual(deselected.dsh, original.dsh);
  write(deselected);
  runPnpm(['remove', bundle]);
  assert.deepEqual(JSON.parse(readFileSync(file)), original);
  assert.ok(readFileSync(lock).equals(originalLock), 'unrelated lock entry stayed intact');
  assert.equal(realpathSync(join(folder, 'node_modules', '@fixture', 'other')), realpathSync(unrelated));
  assert.deepEqual([readFileSync(identity), readFileSync(journal)], before);
  // pnpm 11.25 hoisted may leave a physical link. Mounting is controlled by
  // dsh.profile.bundles; the installed-Host smoke verifies both routes return 404.
});

test('a clean rc.5 Profile can lose only its empty dependencies field after removing the last linked bundle', t => {
  const root = mkdtempSync(join(tmpdir(), 'ai-brain-empty-profile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = smokeEnvironment(root, '/usr/bin/git');
  const folder = join(env.DSH_HOME, 'profiles', 'web');
  for (const dir of [folder, env.TMPDIR]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(folder, 'pnpm-workspace.yaml'), 'packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n');
  const original = { ...shippedManifest, dependencies: {} };
  const file = join(folder, 'package.json');
  const lock = join(folder, 'pnpm-lock.yaml');
  const write = manifest => writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
  const install = () => offlinePnpm(folder, root, env, ['install', '--offline', '--ignore-scripts', '--no-frozen-lockfile']);
  write(original);
  install();
  const originalLock = readFileSync(lock);
  const checkout = realpathSync(fileURLToPath(new URL('../../packages/dsh-memory/', import.meta.url)));
  const revised = buildLinkedWebProfile(original, checkout);
  write(revised);
  install();
  assert.equal(realpathSync(join(folder, 'node_modules', '@local', 'dsh-memory')), checkout);
  write(withoutMemoryBundle(revised));
  offlinePnpm(folder, root, env, ['remove', bundle]);
  const restored = JSON.parse(readFileSync(file));
  assert.equal(Object.hasOwn(restored, 'dependencies'), false, 'pnpm 11.25 omits the last empty dependencies section');
  assert.deepEqual(profileRollbackChanges(original, restored), []);
  assert.ok(readFileSync(lock).equals(originalLock), 'stock empty lockfile is byte-for-byte unchanged');
  assert.deepEqual(profileRollbackChanges(restored, original), []);
});

test('rollback equality rejects remaining dependencies, null and any other changed profile key', () => {
  const original = { ...shippedManifest, dependencies: {} };
  for (const dependencies of [null, [], { [bundle]: 'link:/leftover' }]) {
    assert.deepEqual(profileRollbackChanges(original, { ...original, dependencies }), ['dependencies']);
  }
  assert.deepEqual(profileRollbackChanges(original, {
    ...original, unrelated: { keep: false }, dsh: { profile: { bundles: [bundle] } },
  }), ['dsh', 'unrelated']);
});
