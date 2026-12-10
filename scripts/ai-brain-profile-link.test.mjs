// Uses pnpm's actual offline link/install/unlink behavior in a throw-away profile.
// No external dependencies, DSH home, private profile, real model or credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CharacterCore } from '../packages/character-core/src/index.js';

const pkg = '@local/dsh-memory';
const source = fileURLToPath(new URL('../packages/dsh-memory', import.meta.url));
const check = fileURLToPath(new URL('./check-dsh-profile.mjs', import.meta.url));
const json = data => JSON.stringify(data, null, 2) + '\n';
const status = result => (result.error?.message || '') + result.stdout + result.stderr;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'ai-brain-profile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const profile = join(root, 'dsh', 'profiles', 'web');
  const home = join(root, 'home');
  mkdirSync(profile, { recursive: true }); mkdirSync(home);
  const env = {
    PATH: process.env.PATH, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, 'config'),
    XDG_CACHE_HOME: join(home, 'cache'), XDG_DATA_HOME: join(home, 'data'), DSH_HOME: join(root, 'dsh'),
    TMPDIR: root, TMP: root, TEMP: root, CI: 'true', NO_COLOR: '1',
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
  };
  const run = (cmd, args) => spawnSync(cmd, args, { cwd: profile, env, encoding: 'utf8', timeout: 30_000 });
  const runCheck = () => run(process.execPath, [check, profile]);
  const manifestPath = join(profile, 'package.json');
  const save = data => writeFileSync(manifestPath, json(data));
  const entry = join(profile, 'node_modules', '@local', 'dsh-memory');
  const config = () => ({
    name: 'isolated-profile', private: true, dependencies: {},
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-web-app'] } }, unrelated: { keep: true },
  });
  const enable = (base,target) => ({
    ...base, dependencies: { ...base.dependencies, [pkg]: 'link:' + relative(profile,target).split(sep).join('/') },
    dsh: { ...base.dsh, profile: { ...base.dsh.profile, bundles: [...base.dsh.profile.bundles, pkg] } },
  });
  const install = () => {
    const args = ['install','--offline','--ignore-scripts','--no-frozen-lockfile','--store-dir',join(root,'store')];
    // On Windows, use an absolute pnpm .cjs/.mjs entry instead of executing a .cmd shim.
    const cli = process.env.AI_BRAIN_PNPM_CLI;
    const r = cli ? run(process.execPath, [resolve(cli), ...args]) : run('pnpm', args);
    assert.equal(r.status, 0, 'offline pnpm install: ' + status(r));
  };
  return { root, profile, entry, manifestPath, run, runCheck, save, config, enable, install };
}

test('actual profile install, read-only diagnosis and configuration rollback preserve the existing character', async t => {
  const f = fixture(t);
  const old = f.config();
  const character = join(f.root, 'dsh', 'dsh-memory', 'character-core');
  const core = await CharacterCore.open(character, { bornName: 'Install Smoke' });
  const before = await core.identity();
  const files = ['identity.json', 'journal.jsonl'];
  const originalData = files.map(name => readFileSync(join(character, name)));
  f.save(old);
  const originalProfile = readFileSync(f.manifestPath);
  const notSelected = f.runCheck(); assert.notEqual(notSelected.status, 0); assert.match(status(notSelected), /未启用/u);
  const activated = f.enable(old,source);
  f.save(activated);
  const beforeInstall = f.runCheck();
  assert.notEqual(beforeInstall.status, 0);
  assert.match(status(beforeInstall), /pnpm install/u);
  f.install();
  const positive = f.runCheck();
  assert.equal(positive.status, 0, status(positive));
  assert.match(positive.stdout, /link.*OK/i);
  assert.equal(readFileSync(f.manifestPath, 'utf8'),json(activated));
  // Real ESM loader follows the profile link; neither plugin is applied to a user or host.
  const imported = f.run(process.execPath,['--input-type=module','-e',
    "import assert from 'node:assert/strict';import * as host from '@local/dsh-memory';import * as role from '@local/dsh-memory/character-host';assert.equal(typeof host.apply,'function');assert.equal(typeof role.apply,'function');assert.equal(role.name,'dsh-character-host');"]);
  assert.equal(imported.status, 0, status(imported));

  // Restore exactly the pre-install fields (never replace unrelated settings in a live profile).
  writeFileSync(f.manifestPath,originalProfile); f.install();
  assert.equal(existsSync(f.entry), false, 'profile must no longer resolve the removed plugin');
  assert.deepEqual(readFileSync(f.manifestPath),originalProfile);
  assert.deepEqual(await (await CharacterCore.open(character)).identity(), before);
  assert.deepEqual(files.map(name => readFileSync(join(character,name))), originalData);
});

test('profile check distinguishes duplicate bundle, stale link and standalone subfolder', t => {
  const f = fixture(t);
  const installed = f.enable(f.config(),source); f.save(installed); f.install();
  const dup = structuredClone(installed); dup.dsh.profile.bundles.push(pkg); f.save(dup);
  assert.match(status(f.runCheck()), /重复/u);
  const copied = join(f.root, 'incomplete', 'packages', 'dsh-memory');
  cpSync(source, copied, { recursive:true, filter: p => !['test','node_modules'].includes(p.split(sep).at(-1)) });
  const changed = f.enable(f.config(),copied); f.save(changed);
  let r = f.runCheck(); assert.notEqual(r.status, 0); assert.match(status(r), /旧|不一致/u);
  f.install();
  r = f.runCheck(); assert.notEqual(r.status, 0); assert.match(status(r), /完整.*仓库/u);
});
