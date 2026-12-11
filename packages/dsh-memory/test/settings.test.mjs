import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, writeFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  AUTO_ACCEPT_TYPE_CHOICES,
  DEFAULT_SETTINGS,
  createEffectiveSettingsReader,
  SETTINGS_FILE,
  INFERENCE_POLICIES,
  loadSettings,
  normaliseSettings,
  writeSettings,
} from '../host/settings.js';

async function withDir(run) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-settings-'));
  try {
    await run(dir);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
}

test('the default settings are the safe ones', () => {
  assert.equal(DEFAULT_SETTINGS.enabled, true);
  assert.equal(DEFAULT_SETTINGS.inferencePolicy, 'active-model');
  assert.deepEqual(INFERENCE_POLICIES, ['active-model', 'local-only']);
  assert.equal(DEFAULT_SETTINGS.autoAccept, false);
  assert.deepEqual([...DEFAULT_SETTINGS.autoAcceptTypes], ['fact', 'preference', 'constraint']);
});

test('a missing settings file means the defaults, named as such', async () => {
  await withDir(async (dir) => {
    const loaded = loadSettings(dir);
    assert.equal(loaded.loaded, false);
    assert.deepEqual(loaded.fallback, ['missing-file']);
    assert.deepEqual(loaded.settings, DEFAULT_SETTINGS);
    assert.equal(loaded.path.endsWith('memory-settings.json'), true);
  });
});

test('a broken value falls back and names the field', () => {
  const normalised = normaliseSettings({
    version: 1,
    enabled: 'yes',
    autoAccept: true,
    autoAcceptTypes: ['fact', 'hypothesis', 'fact', 7],
  });
  assert.equal(normalised.settings.enabled, DEFAULT_SETTINGS.enabled);
  assert.equal(normalised.settings.autoAccept, true);
  assert.deepEqual(normalised.settings.autoAcceptTypes, ['fact']);
  assert.deepEqual(normalised.fallback, ['enabled', 'autoAcceptTypes']);
});

test('saving is atomic and reloads to the same settings', async () => {
  await withDir(async (dir) => {
    const written = await writeSettings(dir, { enabled: false, autoAccept: true, autoAcceptTypes: ['preference'], inferencePolicy: 'local-only' });
    assert.equal(written.loaded, true);
    assert.deepEqual(written.settings, { version: 1, enabled: false, autoAccept: true, autoAcceptTypes: ['preference'], inferencePolicy: 'local-only' });
    const raw = JSON.parse(await readFile(join(dir, 'memory-settings.json'), 'utf8'));
    assert.equal(raw.version, 1, 'the writer owns the version field');
    const names = await readdir(dir);
    assert.deepEqual(names, ['memory-settings.json'], 'no temporary file is left behind');
    const reloaded = loadSettings(dir);
    assert.deepEqual(reloaded.settings, written.settings);
    assert.deepEqual(reloaded.fallback, []);
  });
});

test('the auto-accept choices are the ledger types that can be written unattended', () => {
  assert.deepEqual([...AUTO_ACCEPT_TYPE_CHOICES], ['fact', 'preference', 'constraint']);
});

test('character model reflection is an explicit optional opt-in, never a legacy default', () => {
  assert.equal(normaliseSettings({ version: 1 }).settings.roleReflection, undefined);
  assert.equal(normaliseSettings({ version: 1, roleReflection: true }).settings.roleReflection, true);
  assert.equal(normaliseSettings({ version: 1, roleReflection: false }).settings.roleReflection, undefined);
  assert.ok(normaliseSettings({ version: 1, roleReflection: 'true' }).fallback.includes('roleReflection'));
});

test('runtime settings do not silently resume a known pause after a lost or damaged settings read',async()=>{
  await withDir(async dir=>{
    const path=join(dir,SETTINGS_FILE);
    const read=createEffectiveSettingsReader(dir);
    assert.equal(read().enabled,true,'preserve the documented fresh-profile default');
    await writeSettings(dir,{enabled:false,inferencePolicy:'local-only',roleReflection:true});
    assert.equal(read().enabled,false);
    for(const bad of ['{invalid','[]','null','{"version":1,"enabled":"true","autoAccept":true,"roleReflection":true}','{"version":1,"autoAccept":true,"roleReflection":true}']){
      await writeFile(path,bad);
      const effective=read();
      assert.equal(effective.enabled,false);
      assert.equal(effective.autoAccept,false);
      assert.notEqual(effective.roleReflection,true);
      assert.equal(effective.inferencePolicy,'local-only');
    }
    await unlink(path);
    assert.equal(read().enabled,false);
    assert.equal(read().inferencePolicy,'local-only');
    await writeSettings(dir,{enabled:true,inferencePolicy:'local-only'});
    assert.equal(read().enabled,true);
  });
});

test('starting with a malformed file is not equivalent to a new profile',async()=>{
  await withDir(async dir=>{
    const path=join(dir,SETTINGS_FILE);
    await writeFile(path,'not valid JSON');
    const read=createEffectiveSettingsReader(dir);
    assert.equal(read().enabled,false);
    await unlink(path);
    assert.equal(read().enabled,false,'deleting the damaged file must not implicitly enable this running host');
    await writeSettings(dir,{enabled:true,inferencePolicy:'local-only'});
    assert.equal(read().enabled,true);
  });
});
