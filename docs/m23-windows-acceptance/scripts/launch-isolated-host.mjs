#!/usr/bin/env node
/**
 * Launch isolated DSH web host (Electron-as-Node) against candidate M2.3 packages.
 * Writes authenticated URL (redacted token) to logs/host-url.txt when ready.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer } from 'node:http';

const root = 'F:\\DsspSeekHarness';
const accept = 'F:\\dsh-m23-accept';
const worktree = 'F:\\deepseek-memory\\.agents\\worktrees\\m23-acceptance-e0be6c1';
const executable = join(root, 'DeepSeek Harness.exe');
const entry = join(root, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');
const overlay = join(accept, 'overlay', 'm23-patch.yml');
const logs = join(accept, 'logs');
mkdirSync(logs, { recursive: true });

const memoryPluginUrl = pathToFileURL(join(worktree, 'packages', 'dsh-memory', 'index.js')).href;
const characterPluginUrl = pathToFileURL(join(worktree, 'packages', 'dsh-memory', 'character-host.js')).href;
writeFileSync(overlay, [
  '- id: session-title-llm',
  '  disabled: true',
  '- insert:',
  '    - id: dsh-memory',
  '      name: ' + JSON.stringify(memoryPluginUrl),
  '    - id: dsh-character-host',
  '      name: ' + JSON.stringify(characterPluginUrl),
  '      config:',
  '        workspaceEnabled: true',
  '        dailyDiaryEnabled: true',
  '        timeZone: Asia/Shanghai',
  '        defaultWorkspaceId: trusted-ws',
  '        characterOptions:',
  '          bornName: M23 Acceptance Lyra',
  '          bornAt: "2026-11-01T00:00:00.000Z"',
].join('\n') + '\n');

// Avoid double-insert: clear home patch when using --patch for web boot.
writeFileSync(join(accept, 'home', 'cordis.patch.yml'), '# m23 acceptance: overlays come from --patch for web host\n[]\n');

const env = {
  SystemRoot: process.env.SystemRoot,
  WINDIR: process.env.WINDIR,
  ComSpec: process.env.ComSpec,
  PATHEXT: process.env.PATHEXT,
  TEMP: process.env.TEMP,
  TMP: process.env.TMP,
  PATH: join(process.env.SystemRoot || 'C:\\Windows', 'System32') + ';' + 'D:\\Git\\cmd',
  ELECTRON_RUN_AS_NODE: '1',
  DSH_TELEMETRY_DISABLED: '1',
  DSH_MEMORY_TRACE: '1',
  DSH_HOME: join(accept, 'home'),
  DSH_MEMORY_DATA_DIR: join(accept, 'memory'),
  DSH_CHARACTER_DATA_DIR: join(accept, 'character-core'),
  USERPROFILE: join(accept, 'profile'),
  HOME: join(accept, 'profile'),
  APPDATA: join(accept, 'appdata'),
  LOCALAPPDATA: join(accept, 'localappdata'),
  XDG_CONFIG_HOME: join(accept, 'config'),
  XDG_DATA_HOME: join(accept, 'data'),
  XDG_CACHE_HOME: join(accept, 'cache'),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: 'NUL',
};

for (const dir of Object.values(env).filter((v) => typeof v === 'string' && v.startsWith(accept))) {
  mkdirSync(dir, { recursive: true });
}

const child = spawn(
  executable,
  ['--expose-internals', entry, '--profile', 'web', '--patch', overlay, '--no-open'],
  { cwd: accept, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
);

writeFileSync(join(logs, 'host.pid'), String(child.pid));
const outPath = join(logs, 'host-stdio.txt');
writeFileSync(outPath, '');

let url = null;
function redact(text) {
  return String(text).replace(/([?&]token=)[^\s&]+/g, '$1[ephemeral]');
}
function onChunk(chunk, stream) {
  const text = chunk.toString('utf8');
  appendFileSync(outPath, `[${stream}] ${redact(text)}`);
  const match = text.match(/https?:\/\/127\.0\.0\.1:\d+\/[^\s"']+/);
  if (match && !url) {
    url = match[0];
    writeFileSync(join(logs, 'host-url-raw.txt'), url);
    writeFileSync(join(logs, 'host-url.txt'), redact(url));
    console.log(JSON.stringify({ ready: true, pid: child.pid, url: redact(url) }));
  }
}
child.stdout.on('data', (c) => onChunk(c, 'stdout'));
child.stderr.on('data', (c) => onChunk(c, 'stderr'));
child.on('exit', (code, signal) => {
  appendFileSync(outPath, `\n[exit] code=${code} signal=${signal}\n`);
  writeFileSync(join(logs, 'host-exit.json'), JSON.stringify({ code, signal, url: url ? redact(url) : null }, null, 2));
});

// Keep process alive; parent waits via job / wait_agent. Stop with taskkill on pid file.
setInterval(() => {}, 60_000);
