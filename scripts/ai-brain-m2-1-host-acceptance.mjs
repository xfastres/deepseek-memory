// Isolated real-DSH 0.2.2-rc.5 M2.1 acceptance harness.
// Launches the real installed DeepSeek Harness with loopback-only isolation,
// mounts @local/dsh-memory + @local/dsh-character-host + uninjected DI probe,
// and records real HTTP counts, wire payload checks, pre-send retraction blocking,
// remote route blocking, cold restart continuity, and Headless CLI rejection.

import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertLoopbackNamespace, resolveLinuxHost } from './lib/linux-host-launch.mjs';
import { markerMessages } from './lib/ai-brain-m2-2-r2-markers.mjs';
import { defaultScopeChecks, inspectRoleRequest, roleExperienceChecks, story } from './lib/ai-brain-role-experience.mjs';

const installation = process.argv[2];
const growth = process.argv[4] === '--growth';
const reflection = process.argv[4] === '--reflection';
const defaultScope = process.argv[4] === '--diagnose-default-scope';
const experience = process.argv[4] === '--experience' || reflection || defaultScope;
if (process.argv[4] && !growth && !experience) throw new Error('unknown acceptance mode');
if (experience && !process.argv[3]) throw new Error('named-role acceptance requires an explicit git executable path');
const linux = process.platform === 'linux';
if (!installation || (!linux && process.platform !== 'win32')) {
  throw new Error('Usage: node scripts/ai-brain-m2-1-host-acceptance.mjs <Windows DSH installation OR Linux @deepseek-ai/dsh dir> [absolute git path] [--growth|--experience|--reflection|--diagnose-default-scope]');
}
if (linux) {
  assertLoopbackNamespace();
  if (!process.argv[3]) throw new Error('Linux acceptance requires an explicit git executable path');
}

const linuxHost = linux ? resolveLinuxHost(installation) : null;
const root = linuxHost?.root ?? resolve(installation);
const runtime = join(root, 'resources', 'runtime', 'primary-runtime');
const metadata = linux
  ? { desktopVersion: null, platform: process.platform, arch: process.arch }
  : JSON.parse(readFileSync(join(runtime, 'runtime.json'), 'utf8'));
const executable = linux ? process.execPath : join(root, 'DeepSeek Harness.exe');
const entry = linuxHost?.entry
  ?? join(root, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');

const isolated = mkdtempSync(join(tmpdir(), 'ai-brain-m2-1-'));
const env = {};
for (const key of ['SystemRoot', 'WINDIR', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP']) {
  if (process.env[key]) env[key] = process.env[key];
}
for (const [name, child] of Object.entries({
  DSH_HOME: 'home',
  DSH_MEMORY_DATA_DIR: 'memory',
  DSH_CHARACTER_DATA_DIR: 'character-core',
  USERPROFILE: 'profile',
  HOME: 'profile',
  APPDATA: 'appdata',
  LOCALAPPDATA: 'localappdata',
  XDG_CONFIG_HOME: 'config',
  XDG_DATA_HOME: 'data',
  XDG_CACHE_HOME: 'cache',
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
  if (basename(git).toLowerCase() !== (linux ? 'git' : 'git.exe') || !existsSync(git)) {
    throw new Error('expected an explicit git executable path');
  }
  if (linux) env.PATH += delimiter + dirname(git);
  env.DSH_M2_PROBE_GIT = git;
}

// Configure local-only inference policy before booting real DSH.
writeFileSync(
  join(env.DSH_MEMORY_DATA_DIR, 'memory-settings.json'),
  JSON.stringify({ version: 1, enabled: true, inferencePolicy: 'local-only', autoAccept: false, ...(reflection ? {roleReflection:true} : {}) }, null, 2),
);

const wsHash = createHash('sha256').update(isolated.replaceAll('\\', '/').toLowerCase(), 'utf8').digest('hex').slice(0, 16);
env.DSH_M2_1_WS_HASH = wsHash;
if (growth) env.DSH_M2_2_R2_GROWTH = '1';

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
      options.host !== '127.0.0.1') {
    throw new Error('m2-1-acceptance: connection outside isolated 127.0.0.1 receiver blocked');
  }
  return connect.apply(this, args);
};
const blocked = () => { throw new Error('m2-1-acceptance: child process or datagram blocked'); };
const spawn = children.spawn;
for (const key of ['exec', 'execFile', 'fork', 'execSync', 'execFileSync', 'spawnSync']) children[key] = blocked;
const allowedGit = new Set([
  'init', 'config', 'rev-parse', 'diff', 'diff-tree', 'status', 'add', 'commit', 'show',
  'ls-tree', 'log', 'cat-file', 'read-tree', 'hash-object', 'update-index', 'write-tree',
  'commit-tree', 'update-ref', 'merge-base', 'symbolic-ref', 'checkout', 'reset', 'ls-files', 'clean', 'rm',
]);
children.spawn = (command, args, options) => {
  const git = process.env.DSH_M2_PROBE_GIT;
  if (git && command === 'git' && Array.isArray(args) && allowedGit.has(args[0]) && options?.cwd && !options.shell) {
    const relative = path.relative(fs.realpathSync(process.env.DSH_MEMORY_DATA_DIR), fs.realpathSync(options.cwd));
    if (relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
      return spawn(git, ['-c', 'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'), ...args], { ...options, shell: false });
    }
  }
  return blocked();
};
for (const key of ['connect', 'send']) dgram.Socket.prototype[key] = blocked;
require('node:module').syncBuiltinESMExports();
process.stderr.write('m2-1-acceptance: loopback-only preload active\\n');
`);

const preflight = spawnSync(executable, ['--require', preload, '--expose-internals', entry, '--version'], {
  cwd: isolated, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000, windowsHide: true,
});
if (preflight.status !== 0 || !preflight.stderr?.includes('loopback-only preload active')) {
  const details = experience ? '' : ` stderr=${preflight.stderr}`;
  throw new Error(`Preflight failed: exit=${preflight.status}${details}`);
}

const memoryPluginUrl = pathToFileURL(fileURLToPath(new URL('../packages/dsh-memory/index.js', import.meta.url))).href;
const characterPluginUrl = pathToFileURL(fileURLToPath(new URL('../packages/dsh-memory/character-host.js', import.meta.url))).href;
const growthPluginUrl = new URL('./lib/ai-brain-m2-2-r2-fixture-plugin.mjs', import.meta.url).href;
const experiencePluginUrl = new URL('./lib/ai-brain-role-experience.mjs', import.meta.url).href;

// Uninjected sibling plugin to prove Cordis DI isolation inside real DSH RC.5.
const uninjectedProbePath = join(isolated, 'uninjected-probe.mjs');
writeFileSync(uninjectedProbePath, [
  "import { appendFileSync } from 'node:fs';",
  "import { join } from 'node:path';",
  `import { getHostSecurityContext } from ${JSON.stringify(memoryPluginUrl)};`,
  "export const name = 'm2-1-uninjected-probe';",
  "export const inject = ['systemPrompt'];",
  'export function apply(ctx) {',
  '  const sec = getHostSecurityContext(ctx);',
  "  appendFileSync(join(process.env.DSH_HOME, 'm2-1-acceptance.jsonl'), JSON.stringify({ kind: 'cordis-uninjected-probe', denied: sec === null }) + '\\n');",
  '}',
].join('\n'));

const observerUrl = pathToFileURL(fileURLToPath(new URL('./lib/ai-brain-m2-1-observer.mjs', import.meta.url))).href;

const headlessObserverPath = join(isolated, 'm2-1-headless-observer.mjs');
writeFileSync(headlessObserverPath, [
  "import { appendFileSync } from 'node:fs';",
  "import { join } from 'node:path';",
  'export function apply(ctx) {',
  "  ctx.on('agent/pre-step', (payload, next) => {",
  "    for (const msg of payload.messages ?? []) if (msg.role === 'user') {",
  "      appendFileSync(join(process.env.DSH_HOME, 'm2-1-acceptance.jsonl'), JSON.stringify({ kind: 'headless-pre-step', sourceKind: msg.source?.kind ?? null, hasRpcId: typeof msg.source?.rpcId === 'string' }) + '\\n');",
  '    }',
  '    return next();',
  '  });',
  "  ctx.provide('m21HeadlessReady', true);",
  '}',
].join('\n'));

function countJournalLines(characterDir) {
  const path = join(characterDir, 'journal.jsonl');
  if (!existsSync(path)) return 0;
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).length;
}

async function runBoot({ mode, profile, timeoutMs = 25_000 }) {
  const requests = [];
  const sink = createServer((req, res) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size <= 2 * 1024 * 1024) chunks.push(chunk);
    });
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      // Extract the latest <character_state_note> block in the outbound HTTP body
      // (remember earlier session turns remain in raw conversation history until a new session).
      const stateNotes = [...body.matchAll(/<character_state_note[^>]*>[\s\S]*?<\/character_state_note>/gu)].map(m => m[0]);
      const latestStateNote = stateNotes.at(-1) ?? '';
      let messageEvidence = [];
      let messageParseFailed = false;
      if (growth) {
        try {
          const parsed = JSON.parse(body);
          if (!Array.isArray(parsed.messages) || size > 2 * 1024 * 1024) throw new Error('missing messages');
          messageEvidence = markerMessages(parsed.messages);
        } catch { messageParseFailed = true; }
      }
      requests.push({
        index: requests.length + 1,
        path: req.url,
        method: req.method,
        bytes: size,
        hasCharacterContract: body.includes('<character_contract'),
        hasCharacterCard: body.includes('<character_card'),
        hasCharacterState: body.includes('<character_state_note'),
        latestStateNoteHasAurora: /aurora borealis/i.test(latestStateNote),
        latestStateNoteHasCedarLantern: /cedar lantern/i.test(latestStateNote),
        wireBodyHasAurora: /aurora borealis/i.test(body),
        wireBodyHasCedarLantern: /cedar lantern/i.test(body),
        ...(experience ? {namedExperience:size<=2*1024*1024 ? inspectRoleRequest(body) : {parsed:false}} : {}),
        ...(reflection ? {reflectionContext:latestStateNote.includes('蓝绳修复计划已完成'),toolAdvertised:(()=>{try{return JSON.parse(body).tools?.some(t=>t.function?.name==='role_reflect')===true;}catch{return false;}})()} : {}),
        ...(growth ? { messageEvidence, messageParseFailed,
          latestStateNoteHasAuroraAffect: /R2 AFFECT AURORA/u.test(latestStateNote),
          latestStateNoteHasCedarAffect: /R2 AFFECT CEDAR/u.test(latestStateNote),
          wireHasAuroraAffect: /R2 AFFECT AURORA/u.test(body),
          wireHasCedarAffect: /R2 AFFECT CEDAR/u.test(body) } : {}),
      });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta, finish_reason = null) => 'data: ' + JSON.stringify({
        id: 'synthetic-response',
        object: 'chat.completion.chunk',
        model: 'probe-model',
        choices: [{ index: 0, delta, finish_reason }],
      }) + '\n\n';
      if(reflection && requests.length===1 && requests[0].toolAdvertised) {
        const args={notes:[{kind:'shared_experience',topic:'风铃',summary:'蓝绳修复计划已完成',user_quote:story.first}],
          feeling:{label:'开心',valence_tier:1,arousal_tier:1,cause_text:'一起完成风铃修复',user_quote:story.first}};
        res.end(chunk({role:'assistant',tool_calls:[{index:0,id:'call-role-reflection',type:'function',function:{name:'role_reflect',arguments:JSON.stringify(args)}}]})+chunk({},'tool_calls')+'data: [DONE]\n\n');
      } else res.end(chunk({ role: 'assistant', content: 'Synthetic local response' }) + chunk({}, 'stop') + 'data: [DONE]\n\n');
    });
  });
  await new Promise((ready, reject) => {
    sink.once('error', reject);
    sink.listen(0, '127.0.0.1', ready);
  });

  try {
    const port = sink.address().port;
    const base = `http://127.0.0.1:${port}/v1`;
    const runHome = join(isolated, `home-${mode}`);
    mkdirSync(runHome, { recursive: true });
    const childEnv = {
      ...env,
      DSH_HOME: runHome,
      DSH_M2_PROBE_VALUE: 'isolated-probe-value',
      DSH_M2_PROBE_PORT: String(port),
      DSH_M2_1_BOOT_MODE: mode,
      ...(reflection ? {DSH_M2_ROLE_REFLECTION:'1'} : {}),
      ...(defaultScope ? {DSH_M2_ROLE_DEFAULT_SCOPE:'1'} : {}),
    };

    const overlay = join(isolated, `overlay-${mode}.yml`);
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
      '      probe-remote:',
      '        apiKeyEnv: DSH_M2_PROBE_VALUE',
      '        api: openai-completions',
      '        baseURL: https://remote.example.test/v1',
      '        models:',
      '          - id: remote-model',
      ...(profile === 'headless' ? [
        '- id: agent-default-model',
        '  config: { provider: probe-loopback, model: probe-model }',
        '- id: headless-runner',
        '  inject: [headlessStartup, m21HeadlessReady]',
      ] : []),
      '- insert:',
      '    - id: dsh-memory',
      '      name: ' + JSON.stringify(memoryPluginUrl),
      '    - id: dsh-character-host',
      '      name: ' + JSON.stringify(experience ? experiencePluginUrl : growth && profile === 'web' ? growthPluginUrl : characterPluginUrl),
      ...(experience ? [
        '      config:',
        '        workspaceEnabled: true',
        ...(!defaultScope ? ['        timeZone: Asia/Shanghai', '        defaultWorkspaceId: ws-' + wsHash] : []),
        '        requireExplicitBirth: true',
        '        activationRequired: true',
      ] : profile === 'web' ? [
        '    - id: m2-1-uninjected-probe',
        '      name: ' + JSON.stringify(pathToFileURL(uninjectedProbePath).href),
        '    - id: m2-1-observer',
        '      name: ' + JSON.stringify(observerUrl),
      ] : [
        '    - id: m2-1-headless-observer',
        '      name: ' + JSON.stringify(pathToFileURL(headlessObserverPath).href),
      ]),
    ].join('\n') + '\n');

    const appArgs = profile === 'web' ? ['--no-open'] : ['Synthetic headless CLI prompt must never enter S3'];
    const child = spawn(
      executable,
      ['--require', preload, '--expose-internals', entry, '--profile', profile, '--patch', overlay, ...appArgs],
      { cwd: isolated, env: childEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    );

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.setEncoding('utf8').on('data', text => { if (stdout.length < 16_000) stdout += text; });
    child.stderr.setEncoding('utf8').on('data', text => { if (stderr.length < 16_000) stderr += text; });
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    let exit;
    try {
      exit = await new Promise((done, reject) => {
        child.once('error', reject);
        child.once('close', done);
      });
    } finally {
      clearTimeout(timer);
    }

    const evidenceFile = join(runHome, 'm2-1-acceptance.jsonl');
    const events = existsSync(evidenceFile)
      ? readFileSync(evidenceFile, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
      : [];
    const traceFile = join(env.DSH_MEMORY_DATA_DIR, 'trace.jsonl');
    const trace = existsSync(traceFile)
      ? readFileSync(traceFile, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
      : [];

    return {
      mode,
      profile,
      exit,
      timedOut,
      journalLinesAfter: countJournalLines(env.DSH_CHARACTER_DATA_DIR),
      requests,
      events,
      traceSummary: {
        total: trace.length,
        guardUnavailable: trace.filter(item => item.kind === 'outbound:guard-unavailable').length,
        characterOpened: trace.filter(item => item.kind === 'character:opened').length,
        characterInjected: trace.filter(item => item.kind === 'character:inject').length,
        characterRecorded: trace.filter(item => item.kind === 'character:turn-recorded').length,
        retractedBeforeSend: trace.filter(item => item.kind === 'outbound:retracted-before-send'),
        outboundBlocked: trace.filter(item => item.kind === 'outbound:blocked'),
      },
      stderr: stderr.replace(/([?&]token=)[^\s&]+/g, '$1[ephemeral]').trim(),
    };
  } finally {
    await new Promise(done => { sink.close(done); sink.closeAllConnections(); });
  }
}

if (experience) {
  const boot = await runBoot({mode:'experience',profile:'web',timeoutMs:40_000});
  const checks=defaultScope ? defaultScopeChecks(boot) : roleExperienceChecks(boot);
  if(reflection){
    delete checks.exactlyTwoActualLocalChatPosts;
    // The first user turn is now two model steps (native tool call + reply).
    // Existing cross-session wire checks must use the final request, not step 2.
    const cross=roleExperienceChecks({...boot,requests:[boot.requests[0],boot.requests.at(-1)]});
    for(const key of ['nextPromptDidNotSupplyOrInheritDetail','actualNextPostHadSelfIntroductionContract','actualNextPostHadNamedRoleAndDiaryDetail'])checks[key]=cross[key];
    checks.nativeToolAdvertised=boot.requests[0]?.toolAdvertised===true;
    checks.actualThreeLoopbackPosts=boot.requests.length===3&&boot.requests.every(row=>row.method==='POST'&&row.path==='/v1/chat/completions');
    checks.completedReflection=boot.events.some(row=>row.kind==='role-experience-reflection'&&row.persisted===true&&row.feeling===true);
    checks.reflectionReachedFreshRequest=boot.requests.at(-1)?.reflectionContext===true;
  }
  const version=metadata.desktopVersion ?? linuxHost?.version ?? null;
  const allPassed=version!==null && Object.values(checks).every(value=>value===true);
  // Whitelist evidence fields: never include installation/home paths, raw model
  // messages, session IDs, stderr, headers, or ephemeral browser credentials.
  const report = JSON.stringify({
    evidenceGrade:'Installed DSH Web host + loopback HTTP (synthetic reply); no desktop or real-model answer verification',
    version,platform:process.platform,arch:process.arch,runnerNode:process.version,
    purpose:defaultScope ? 'Diagnostic without workspace override; check observations for whether default diary contains the story' : 'Aligned named-role test',
    allPassed,checks,
    observations:boot.events.filter(event=>String(event.kind).startsWith('role-experience-')),
    requests:boot.requests.map(({index,method,path,bytes,namedExperience,reflectionContext,toolAdvertised})=>({
      index,chatPost:method==='POST' && path==='/v1/chat/completions',bytes,namedExperience,
      ...(reflection?{reflectionContext,toolAdvertised}:{}),
    })),
  },null,2);
  await new Promise((resolve,reject)=>process.stdout.write(report+'\n',error=>error?reject(error):resolve()));
  process.exit(allPassed?0:1);
}

const boot1 = await runBoot({ mode: 'boot1', profile: 'web', timeoutMs: 30_000 });
const boot2 = await runBoot({ mode: 'boot2', profile: 'web', timeoutMs: 25_000 });
const journalBeforeHeadless = countJournalLines(env.DSH_CHARACTER_DATA_DIR);
const boot3Headless = await runBoot({ mode: 'headless', profile: 'headless', timeoutMs: 20_000 });
const journalAfterHeadless = countJournalLines(env.DSH_CHARACTER_DATA_DIR);

const boot1Event = kind => boot1.events.find(item => item.kind === kind);
const boot2Event = kind => boot2.events.find(item => item.kind === kind);

const checks = {
  realDshVersion: metadata.desktopVersion ?? linuxHost?.version ?? 'unknown',
  cordisUninjectedDenied: boot1Event('cordis-uninjected-probe')?.denied === true,
  guardUnavailableZero: boot1.traceSummary.guardUnavailable === 0 && boot2.traceSummary.guardUnavailable === 0,
  boot1HttpCountExact3: boot1.requests.length === 3,
  boot1Turn1InjectedContractCardState: Boolean(
    boot1.requests[0]?.hasCharacterContract && boot1.requests[0]?.hasCharacterCard && boot1.requests[0]?.hasCharacterState,
  ),
  boot1Turn2WireBodyRecalledAurora: Boolean(boot1.requests[1]?.latestStateNoteHasAurora),
  boot1Turn3CompiledBeforeWithdraw: boot1Event('pre-send-window-entered')?.compiledContainsTarget === true,
  boot1Turn3WithdrawnAfterCompile: Boolean(boot1Event('withdrawal-committed-after-compile')?.amendmentEventId),
  boot1Turn3BlockedWithZeroHttp: boot1Event('boot1-turn-3-blocked')?.reason === 'error'
    && boot1.traceSummary.retractedBeforeSend.some(item => item.source === 'character-core')
    && boot1.requests.length === 3,
  boot1Turn4PostRetractWireBodyClean: Boolean(
    boot1.requests[2]?.hasCharacterCard
    && !boot1.requests[2]?.latestStateNoteHasAurora
    && boot1.requests[2]?.latestStateNoteHasCedarLantern,
  ),
  boot1RemoteBlockedUnderLocalOnly: boot1Event('boot1-remote-blocked')?.blocked === true,
  boot2ColdRestartPreservedIdentity: Boolean(
    boot1Event('boot1-s3-after-turn-1')?.characterId
    && boot1Event('boot1-s3-after-turn-1')?.characterId === boot2Event('boot2-identity')?.characterId,
  ),
  boot2ColdRestartRecalledLanternExcludedAurora: Boolean(
    boot2.requests.length === 1
    && boot2.requests[0]?.wireBodyHasCedarLantern
    && !boot2.requests[0]?.wireBodyHasAurora,
  ),
  headlessCliZeroS3Writes: journalBeforeHeadless === journalAfterHeadless
    && boot3Headless.events.some(item => item.kind === 'headless-pre-step' && item.sourceKind === 'user' && item.hasRpcId === false),
};

// Source metadata is available at host llm/stream, not necessarily at the
// HTTP receiver. Correlate only exact content digest + role matches; ambiguity
// remains unknown, never guessed from keyword presence.
function attribute(boot) {
  const sources = boot.events.filter(event => event.kind === 'r2-message-provenance').flatMap(event => event.messages ?? []);
  return boot.requests.map(req => ({ requestIndex: req.index, parseFailed: req.messageParseFailed,
    messages: (req.messageEvidence ?? []).map(message => {
      const matches = sources.filter(source => source.digest === message.digest && source.role === message.role);
      const kinds = [...new Set(matches.map(source => source.sourceKind ?? 'unknown'))];
      return { ...message, matchedSourceKind: kinds.length === 1 ? kinds[0] : 'unknown',
        sourceMatchCount: matches.length };
    }) }));
}
const attribution = growth ? { boot1: attribute(boot1), boot2: attribute(boot2) } : null;
if (growth) {
  Object.assign(checks, {
    growthBoot1AuroraAppraised: boot1Event('boot1-s3-after-turn-1')?.appraised === true,
    growthBoot1CedarAppraised: boot1Event('boot1-s3-after-turn-2')?.appraised === true,
    growthNextWireHasAuroraAffect: boot1.requests[1]?.latestStateNoteHasAuroraAffect === true,
    growthLatestContextWithdrawn: boot1.requests[2]?.latestStateNoteHasAuroraAffect === false,
    growthRestartCedarRetained: boot2.requests[0]?.wireHasCedarAffect === true,
    growthRestartAuroraExcluded: boot2.requests[0]?.wireHasAuroraAffect === false,
    growthWireMessagesParsed: [...boot1.requests, ...boot2.requests].every(req => !req.messageParseFailed && req.messageEvidence.length > 0),
    // If stale derived affect is present anywhere in the warm request, this
    // acceptance deliberately FAILS. Original L0 aurora text is not a failure.
    growthFullWarmWireDerivedWithdrawal: boot1.requests[2]?.wireHasAuroraAffect === false,
  });
}
const allPassed = Object.values(checks).every(value => value === true || typeof value === 'string');

const report = {
  evidenceGrade: ['Real DSH 0.2.2-rc.5', 'Real HTTP receiver (127.0.0.1)', 'Real OS subprocesses', 'Loopback-only preload'],
  installation: root,
  desktopVersion: metadata.desktopVersion,
  platform: metadata.platform,
  arch: metadata.arch,
  isolated,
  ...(growth ? { growthMode: 'fixture-only', attribution } : {}),
  allPassed,
  checks,
  journalBeforeHeadless,
  journalAfterHeadless,
  boot1,
  boot2,
  boot3Headless,
};

console.log(JSON.stringify(report, null, 2));
if (!allPassed) process.exitCode = 1;
