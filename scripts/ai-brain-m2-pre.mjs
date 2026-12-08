// Isolated installed-host bootstrap and synthetic loopback requests only.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertLoopbackNamespace, resolveLinuxHost } from './lib/linux-host-launch.mjs';

const installation = process.argv[2];
const linux = process.platform === 'linux';
if (!installation || (!linux && process.platform !== 'win32')) throw new Error('Usage: node scripts/ai-brain-m2-pre.mjs <Windows DSH installation OR Linux absolute @deepseek-ai/dsh package directory> [absolute git path]');
if (linux) {
  assertLoopbackNamespace();
  if (!process.argv[3]) throw new Error('Linux probe requires an explicit git executable path');
}
const linuxHost = linux ? resolveLinuxHost(installation) : null;
const root = linuxHost?.root ?? resolve(installation);
const runtime = join(root, 'resources', 'runtime', 'primary-runtime');
const metadata = linux ? { desktopVersion: null, platform: process.platform, arch: process.arch } :
  JSON.parse(readFileSync(join(runtime, 'runtime.json'), 'utf8'));
const executable = linux ? process.execPath : join(root, 'DeepSeek Harness.exe');
const entry = linuxHost?.entry ?? join(root, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');
const isolated = mkdtempSync(join(tmpdir(), 'ai-brain-m2-pre-'));
const env = {};
for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP']) {
  if (process.env[key]) env[key] = process.env[key];
}
for (const [name, child] of Object.entries({
  DSH_HOME: 'home', DSH_MEMORY_DATA_DIR: 'memory', USERPROFILE: 'profile',
  HOME: 'profile', APPDATA: 'appdata', LOCALAPPDATA: 'localappdata',
  XDG_CONFIG_HOME: 'config', XDG_DATA_HOME: 'data', XDG_CACHE_HOME: 'cache',
})) {
  env[name] = join(isolated, child);
  mkdirSync(env[name], { recursive: true });
}
env.PATH = linux ? dirname(process.execPath) : join(env.SystemRoot ?? 'C:\\Windows', 'System32');
if (linux) env.TMPDIR = isolated;
else env.ELECTRON_RUN_AS_NODE = '1';
env.DSH_TELEMETRY_DISABLED = '1';
env.DSH_MEMORY_TRACE = '1';
env.GIT_CONFIG_NOSYSTEM = '1';
env.GIT_CONFIG_GLOBAL = linux ? '/dev/null' : 'NUL';
env.GIT_ALLOW_PROTOCOL = '';
if (process.argv[3]) {
  const git = resolve(process.argv[3]);
  if (basename(git).toLowerCase() !== (linux ? 'git' : 'git.exe') || !existsSync(git)) throw new Error('expected an explicit git executable path');
  if (linux) env.PATH += delimiter + dirname(git);
  env.DSH_M2_PROBE_GIT = git;
}
const invoke = (file, args) => {
  const result = spawnSync(file, args, { cwd: isolated, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 12000, windowsHide: true });
  return { exit: result.status, error: result.error?.code, stdout: result.stdout?.trim(), stderr: result.stderr?.trim() };
};
const preload = join(isolated, 'loopback-only.cjs');
writeFileSync(preload, `
const net = require('node:net');
const children = require('node:child_process');
const dgram = require('node:dgram');
const path = require('node:path');
const fs = require('node:fs');
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (typeof options !== 'object' || !options ||
      Number(options.port) !== Number(process.env.DSH_M2_PROBE_PORT) ||
      options.host !== '127.0.0.1') throw new Error('probe: connection outside the isolated receiver blocked');
  return connect.apply(this, args);
};
const blocked = () => { throw new Error('probe: child process or datagram blocked'); };
const spawn = children.spawn;
for (const key of ['exec', 'execFile', 'fork', 'execSync', 'execFileSync', 'spawnSync']) children[key] = blocked;
children.spawn = (command, args, options) => {
  const git = process.env.DSH_M2_PROBE_GIT;
  if (git && command === 'git' && Array.isArray(args) && ['init', 'config', 'rev-parse', 'diff', 'status', 'add',
      'commit', 'show', 'ls-tree', 'log', 'cat-file', 'read-tree', 'hash-object', 'update-index', 'write-tree',
      'commit-tree', 'update-ref'].includes(args[0]) && options?.cwd && !options.shell) {
    const relative = path.relative(fs.realpathSync(process.env.DSH_MEMORY_DATA_DIR), fs.realpathSync(options.cwd));
    if (relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
      return spawn(git, ['-c', 'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'), ...args], { ...options, shell: false });
    }
  }
  return blocked();
};
for (const key of ['connect', 'send']) dgram.Socket.prototype[key] = blocked;
require('node:module').syncBuiltinESMExports();
process.stderr.write('probe: loopback-only preload active\\n');
`);
const preflight = invoke(executable, ['--require', preload, '--expose-internals', entry, '--version']);
const canBoot = preflight.exit === 0 && preflight.stderr?.includes('loopback-only preload active');
const redact = message => message.replace(/([?&]token=)[^\s&]+/g, '$1[ephemeral token]');
const webBoot = canBoot ? await runProbe('web', false) : { error: 'probe preflight did not activate isolation' };
const withMemory = canBoot ? await runProbe('web', true) : { error: 'probe preflight did not activate isolation' };
const headless = canBoot ? await runProbe('headless', false) : { error: 'probe preflight did not activate isolation' };
console.log(JSON.stringify({
  installation: root, desktopVersion: metadata.desktopVersion, platform: metadata.platform, arch: metadata.arch,
  cliPackageVersion: linuxHost?.version ?? null,
  isolated, bundledNode: invoke(linux ? executable : join(runtime, 'dependencies', 'node', 'bin', 'node.exe'), ['--version']),
  cliHelp: invoke(executable, ['--require', preload, '--expose-internals', entry, '--help']),
  cliVersion: invoke(executable, ['--require', preload, '--expose-internals', entry, '--version']),
  preflight,
  webBoot,
  withMemory,
  headless,
  ...Object.fromEntries(['tui', 'web'].map(profile => {
    const result = invoke(executable, ['--require', preload, '--expose-internals', entry, '--profile', profile, '--dump-default-config']);
    return [profile + 'Config', { ...result, stdout: undefined,
      configBytes: Buffer.byteLength(result.stdout ?? ''), firstConfigLine: result.stdout?.split('\n')[0] }];
  })),
}, null, 2));
if (linux && (!canBoot || [webBoot, withMemory, headless].some(result => result.error || result.timedOut || !result.requests?.length))) {
  process.exitCode = 1; // Failure to exercise a real transport is not a passing probe.
}

async function runProbe(profile, mountMemory) {
  const requests = [];
  const sink = createServer((req, res) => {
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        requests.push({ path: req.url, method: req.method, bytes: size, overflow: true });
        req.destroy();
      }
    });
    req.on('end', () => {
      requests.push({ path: req.url, method: req.method, bytes: size });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta, finish_reason = null) => 'data: ' + JSON.stringify({ id: 'synthetic-response',
        object: 'chat.completion.chunk', model: 'probe-model', choices: [{ index: 0, delta, finish_reason }] }) + '\n\n';
      res.end(chunk({ role: 'assistant', content: 'Synthetic local response' }) + chunk({}, 'stop') + 'data: [DONE]\n\n');
    });
  });
  await new Promise((ready, reject) => { sink.once('error', reject); sink.listen(0, '127.0.0.1', ready); });
  try {
    const home = join(isolated, mountMemory ? 'memory-host' : profile + '-host');
    mkdirSync(home);
    const memoryData = join(home, 'memory-data');
    mkdirSync(memoryData);
    const childEnv = { ...env, DSH_HOME: home, DSH_M2_PROBE_VALUE: 'isolated-probe-value',
      DSH_MEMORY_DATA_DIR: memoryData, DSH_M2_PROBE_PORT: String(sink.address().port) };
    const base = 'http://127.0.0.1:' + sink.address().port + '/v1';
    const observer = join(isolated, 'observer.mjs');
    if (profile === 'web') copyFileSync(new URL('./lib/ai-brain-host-observer.mjs', import.meta.url), observer);
    else writeFileSync(observer, [
      "import { appendFileSync } from 'node:fs';",
      "import { join } from 'node:path';",
      'export function apply(ctx) {',
      "  ctx.on('agent/pre-step', (payload, next) => {",
      "    for (const message of payload.messages ?? []) if (message.role === 'user') {",
      "      appendFileSync(join(process.env.DSH_HOME, 'probe.jsonl'), JSON.stringify({kind: 'cli-pre-step',",
      "        sourceKind: message.source?.kind, hasRpcId: typeof message.source?.rpcId === 'string'}) + '\\n');",
      '    }',
      '    return next();',
      '  });',
      "  ctx.provide('m2ProbeReady', true);",
      '}',
    ].join('\n'));
    const overlay = join(isolated, 'probe.yml');
    const memory = fileURLToPath(new URL('../packages/dsh-memory/index.js', import.meta.url));
    writeFileSync(overlay, [
      '- id: session-title-llm',
      '  disabled: true',
      '- id: llm-pi-ai',
      '  config:',
      '    providers:',
      '      probe-loopback:',
      '        apiKeyEnv: DSH_M2_PROBE_VALUE',
      '        api: openai-completions',
      '        baseURL: ' + base,
      '        models:',
      '          - id: probe-model',
      ...(profile === 'headless' ? [
        '- id: agent-default-model',
        '  config: { provider: probe-loopback, model: probe-model }',
        '- id: headless-runner',
        '  inject: [headlessStartup, m2ProbeReady]',
      ] : []),
      '- insert:',
      ...(mountMemory ? ['    - id: dsh-memory', '      name: ' + JSON.stringify(pathToFileURL(memory).href)] : []),
      '    - id: character-m2-pre-observer',
      '      name: ./observer.mjs',
    ].join('\n') + '\n');
    const appArgs = profile === 'web' ? ['--no-open'] : ['Synthetic CLI source probe'];
    const child = spawn(executable, ['--require', preload, '--expose-internals', entry, '--profile', profile,
      '--patch', overlay, ...appArgs], { cwd: isolated, env: childEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', timedOut = false;
    child.stdout.setEncoding('utf8').on('data', text => { if (stdout.length < 16000) stdout += text; });
    child.stderr.setEncoding('utf8').on('data', text => { if (stderr.length < 16000) stderr += text; });
    const timeout = setTimeout(() => { timedOut = true; child.kill(); }, 12000);
    let exit;
    try {
      exit = await new Promise((done, reject) => { child.once('error', reject); child.once('close', done); });
    } finally {
      clearTimeout(timeout);
    }
    const evidence = join(home, 'probe.jsonl');
    const events = existsSync(evidence) ? readFileSync(evidence, 'utf8').trim().split('\n').map(JSON.parse) : [];
    const trace = join(memoryData, 'trace.jsonl');
    const memoryTrace = existsSync(trace) ? readFileSync(trace, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
      .filter(event => ['pre-step:enter', 'pre-step:exit', 'snapshot', 'refresh:failed', 'outbound:guard-unavailable'].includes(event.kind))
      .map(({ kind, at, turn, memories, error }) => ({ kind, at, turn, memories, error })) : [];
    return { exit, timedOut, stdout: redact(stdout.trim()), stderr: redact(stderr.trim()), base, requests, events, memoryTrace };
  } finally {
    await new Promise(done => { sink.close(done); sink.closeAllConnections(); });
  }
}

