import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertLoopbackNamespace, resolveLinuxHost } from './linux-host-launch.mjs';

const header = 'Inter-| Receive | Transmit\n face |bytes |bytes\n';
const row = name => `${name}: 0 0 0\n`;
test('loopback-only namespace accepted, external or missing interface refused', () => {
  assert.doesNotThrow(() => assertLoopbackNamespace(header + row('lo')));
  for (const data of [header, header + row('lo') + row('eth0'), header + row('lo') + row('tun0')]) {
    assert.throws(() => assertLoopbackNamespace(data), /loopback-only/);
  }
});
test('exact installed package and real contained executable required', t => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-launch-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'pkg'); mkdirSync(root);
  const entry = join(root, 'cli.js'); writeFileSync(entry, '// synthetic manifest fixture');
  const options = { nodeVersion: '24.14.1' };
  const manifest = { name: '@deepseek-ai/dsh', version: '0.2.2-rc.5', bin: { dsh: 'cli.js' } };
  const save = changes => writeFileSync(join(root, 'package.json'), JSON.stringify({ ...manifest, ...changes }));
  save({});
  assert.equal(resolveLinuxHost(root, options).entry, entry);
  assert.throws(() => resolveLinuxHost(root, {nodeVersion:'22.16.0'}), /Node 24/);
  assert.throws(() => resolveLinuxHost('relative', options), /absolute/);
  save({version:'0.2.3'}); assert.throws(() => resolveLinuxHost(root, options), /expected installed/);
  save({name:'other'}); assert.throws(() => resolveLinuxHost(root, options), /expected installed/);
  save({bin:{dsh:'missing.js'}}); assert.throws(() => resolveLinuxHost(root, options), /does not exist/);
  const outside = join(dir,'outside.js'); writeFileSync(outside,'');
  symlinkSync(outside, join(root,'escape.js'));
  save({bin:{dsh:'escape.js'}}); assert.throws(() => resolveLinuxHost(root, options), /escapes/);
  save({bin:{dsh:'../outside.js'}}); assert.throws(() => resolveLinuxHost(root, options), /escapes/);
});
