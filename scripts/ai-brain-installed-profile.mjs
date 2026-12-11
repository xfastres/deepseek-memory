#!/usr/bin/env node
// Installed DSH CLI, default Web profile, documented pnpm source link. No --patch,
// no model messages or API credentials. Never run against a user's DSH home.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { assertLoopbackNamespace, resolveLinuxHost } from './lib/linux-host-launch.mjs';
import { buildLinkedWebProfile, memoryBundle, parseWebReadyLine, profileRollbackChanges, smokeEnvironment, withoutMemoryBundle } from './lib/dsh-profile-smoke.mjs';

const api = '/api/dsh-memory';
const workbench = api + '/character/workspace';
const roleName = 'Profile Smoke';

function within(promise, ms, step) {
  let timer;
  const timed = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(step + ' timed out')), ms);
  });
  return Promise.race([promise, timed]).finally(() => clearTimeout(timer));
}

const request = (url, init = {}) => fetch(url, {
  ...init, redirect: 'manual', signal: AbortSignal.timeout(5_000),
});

async function withWeb(entry, cwd, env, operation) {
  const child = spawn(process.execPath, ['--expose-internals', entry, '--profile', 'web',
    '--no-open', '--host', '127.0.0.1', '--port', '0'],
  { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] });
  const closed = new Promise(resolve => {
    child.once('error', () => resolve('could not start'));
    child.once('close', (code, signal) => resolve(code ?? signal));
  });
  const lines = createInterface({ input: child.stdout, terminal: false, crlfDelay: Infinity });
  const ready = new Promise((resolve, reject) => {
    lines.on('line', line => {
      try { const url = parseWebReadyLine(line); if (url) resolve(url); }
      catch (error) { reject(error); }
    });
  });
  try {
    const root = await within(Promise.race([ready, closed.then(status => {
      throw new Error('DSH Web exited before readiness (' + status + ')');
    })]), 35_000, 'DSH Web readiness');
    const auth = await request(root);
    assert.equal(auth.status, 303, 'stock Web readiness URL signs an HTTP cookie');
    const setCookie = auth.headers.getSetCookie().find(value => value.startsWith('dsh-auth-'));
    assert.ok(setCookie, 'stock Web did not issue a browser cookie');
    await auth.body?.cancel();
    const access = (path, init = {}) => request(new URL(path, root.origin), {
      ...init, headers: { cookie: setCookie.split(';', 1)[0], ...init.headers },
    });
    const index = await access('/');
    assert.equal(index.status, 200, 'normal authenticated Web root loads');
    assert.ok(index.headers.get('content-type')?.includes('text/html'), 'normal Web root serves the HTML shell');
    await index.body?.cancel();
    return await operation(access, root.origin);
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    try { await within(closed, 5_000, 'DSH Web shutdown'); }
    catch {
      child.kill('SIGKILL');
      await within(closed, 2_000, 'DSH Web cleanup');
    }
  }
}

async function getJson(access, path, status, label, init) {
  const response = await access(path, init);
  assert.equal(response.status, status, label);
  assert.ok(response.headers.get('content-type')?.includes('application/json'), label + ' returned JSON');
  const value = await response.json();
  assert.equal(value.ok, true, label + ' reported success');
  return value;
}

async function main() {
  const [installation, pnpm, git, extra] = process.argv.slice(2);
  if (process.platform !== 'linux' || !installation || !pnpm || !git || extra ||
      !isAbsolute(pnpm) || !isAbsolute(git) || !existsSync(pnpm) || !existsSync(git) || basename(git) !== 'git') {
    throw new Error('usage (Linux, loopback-only): node scripts/ai-brain-installed-profile.mjs <installed @deepseek-ai/dsh directory> <absolute pnpm JS entry> <absolute git>');
  }
  assertLoopbackNamespace();
  const host = resolveLinuxHost(installation);
  const linkedBundle = realpathSync(fileURLToPath(new URL('../packages/dsh-memory/', import.meta.url)));
  const temp = mkdtempSync(join(tmpdir(), 'ai-brain-normal-profile-'));
  try {
    const env = smokeEnvironment(temp, git);
    for (const directory of [env.HOME, env.DSH_HOME, env.XDG_CONFIG_HOME, env.XDG_DATA_HOME,
                             env.XDG_CACHE_HOME, env.XDG_RUNTIME_DIR, env.TMPDIR]) {
      mkdirSync(directory, { mode: 0o700, recursive: true });
    }
    const runNode = (step, args, cwd = temp, processEnv = env) => {
      const { status, signal, error } = spawnSync(process.execPath, args, {
        cwd, env: processEnv, stdio: 'ignore', timeout: 35_000,
      });
      if (status !== 0) throw new Error(step + ' failed (' + (error?.code ?? signal ?? status) + ')');
    };

    // Let the installed CLI generate the actual shipped profile and its pnpm
    // workspace settings. The probe writes no home or profile patch overrides.
    runNode('stock Web profile initialization',
      ['--expose-internals', host.entry, '--profile', 'web', '--dump-default-config']);
    const profile = join(env.DSH_HOME, 'profiles', 'web');
    const file = join(profile, 'package.json');
    const original = JSON.parse(readFileSync(file));
    const save = manifest => writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
    const pnpmEnv = { ...env, pnpm_config_offline: 'true', pnpm_config_ignore_scripts: 'true' };
    const runPnpm = (label, args) => runNode(label,
      [pnpm, ...args, '--store-dir', join(temp, 'pnpm-store')], profile, pnpmEnv);
    const install = label => runPnpm(label, ['install', '--offline', '--ignore-scripts', '--no-frozen-lockfile']);
    install('stock Web profile install');
    const lock = join(profile, 'pnpm-lock.yaml');
    const originalLock = existsSync(lock) ? readFileSync(lock) : null;
    const revised = buildLinkedWebProfile(original, linkedBundle);
    save(revised);
    install('normal source-link installation');
    const linked = join(profile, 'node_modules', '@local', 'dsh-memory');
    assert.equal(realpathSync(linked), linkedBundle, 'pnpm linked the complete source checkout');

    const memory = join(env.DSH_HOME, 'dsh-memory');
    mkdirSync(memory, { recursive: true });
    writeFileSync(join(memory, 'memory-settings.json'),
      JSON.stringify({ version: 1, enabled: true, inferencePolicy: 'local-only', autoAccept: false }));
    const character = join(memory, 'character-core');
    await withWeb(host.entry, temp, env, async (access, origin) => {
      const ping = await getJson(access, api + '/ping', 200, 'memory Host ping');
      assert.equal(ping.plugin, '@local/dsh-memory');
      const cold = await getJson(access, workbench, 200, 'character Host setup');
      assert.equal(cold.workspace.setup.required, true, 'opening the stock Profile does not auto-create a role');
      assert.ok(!existsSync(join(character, 'identity.json')), 'no role identity before owner action');
      const state = await getJson(access, api + '/state', 200, 'local write readiness');
      assert.ok(typeof state.writeToken === 'string' && state.writeToken.length > 0, 'expected a local write token');
      const born = await getJson(access, workbench, 201, 'owner creates the synthetic role', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json', 'x-dsh-memory-token': state.writeToken },
        body: JSON.stringify({ name: roleName, preset: 'warm' }),
      });
      assert.equal(born.role.name, roleName);
      const pending = await getJson(access, workbench, 200, 'character Host profile after setup');
      assert.equal(pending.workspace.character.name, roleName);
      assert.equal(pending.workspace.activationAvailable,false,'an unbound project must not expose activation');
      assert.equal(pending.workspace.conversationState,'needs-workspace-binding',
        'the newly created role remains gated until the owner binds a native DSH project');
      assert.equal(pending.workspace.workspaceBinding?.state,'unbound',
        'profile installation must not invent a native project binding');
    });

    const keptPaths = ['identity.json', 'journal.jsonl'].map(name => join(character, name));
    keptPaths.push(join(memory, 'memory-settings.json'));
    const kept = keptPaths.map(file => readFileSync(file));
    save(withoutMemoryBundle(revised));
    runPnpm('normal source-link rollback', ['remove', memoryBundle]);
    const changed = profileRollbackChanges(original, JSON.parse(readFileSync(file)));
    assert.equal(changed.length, 0, 'profile rollback changed top-level keys: ' + JSON.stringify(changed));
    if (existsSync(lock)) {
      assert.ok(!readFileSync(lock, 'utf8').includes(memoryBundle), 'lock no longer selects the plugin');
    }
    if (originalLock) assert.ok(readFileSync(lock).equals(originalLock), 'stock lockfile is restored');
    // The rc.5 hoisted linker can retain the physical source link. Its presence
    // is not an activation signal; prove effective rollback at the Web API.
    const cachedPluginLinkAfterRollback = existsSync(linked);
    await withWeb(host.entry, temp, env, async access => {
      for (const path of [api + '/ping', workbench]) {
        const response = await access(path);
        assert.equal(response.status, 404, 'stock Web should not serve the rolled-back plugin route');
        await response.body?.cancel();
      }
    });
    keptPaths.forEach((path, i) => assert.ok(readFileSync(path).equals(kept[i]),
      'source-link rollback changed ' + basename(path)));

    console.log(JSON.stringify({
      installedDshVersion: host.version, surface: 'Linux Web', normalProfileLoad: true,
      patchOverrides: false, memoryAndCharacterHostsReady: true, explicitRoleSetup: true,
      activationStillRequired: true, rollbackKeptSyntheticRoleAndSettings: true,
      cachedPluginLinkAfterRollback, chatOrModelRequestSubmitted: false,
    }));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

try { await main(); }
catch (error) {
  // Do not print the subprocess streams: they can contain ephemeral startup URLs.
  console.error('Normal DSH Profile smoke:', error.message);
  process.exitCode = 1;
}
