#!/usr/bin/env node
// Developer probe against a pinned installed rc.5 CLI, never a user profile.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { probeChecks, readinessReasons } from './lib/ai-brain-native-workspace-observer.mjs';
import { parseWebReadyLine, smokeEnvironment } from './lib/dsh-profile-smoke.mjs';
import { assertLoopbackNamespace, resolveLinuxHost } from './lib/linux-host-launch.mjs';

export function probeOverlay(available, missing) {
  return [{insert:[
    {id:'ai-brain-native-probe-available',name:available},
    {id:'ai-brain-native-probe-optional-isolate',name:'@deepseek-ai/cordis-plugin-group',group:true,
      isolate:{workspaceRegistry:true},config:[{id:'ai-brain-native-probe-missing',name:missing}]},
  ]}];
}

export function validateProbeReceipt(receipt,mode) {
  const expected=probeChecks[mode];
  if (!Array.isArray(expected) || !receipt || Object.keys(receipt).length!==3 ||
      receipt.mode!==mode || receipt.ok!==true || !Array.isArray(receipt.checks) ||
      receipt.checks.length!==expected.length || expected.some((name,i)=>receipt.checks[i]!==name)) return null;
  return [...expected];
}

function readReceipt(root,mode) {
  const path=join(root,'native-receipt-'+mode+'.json');
  if (!existsSync(path)) return null;
  const result=JSON.parse(readFileSync(path,'utf8'));
  if (result.ok===false) {
    const phase=probeChecks[mode].includes(result.phase)?result.phase:'startup';
    const kind=result.kind==='assertion'?'assertion':'runtime';
    const diagnostic=readinessReasons.includes(result.diagnostic)?' '+result.diagnostic:'';
    throw new Error('observer '+mode+' '+phase+' '+kind+diagnostic);
  }
  const checked=validateProbeReceipt(result,mode);
  if (!checked) throw new Error('invalid observer receipt');
  return checked;
}

async function stop(child, closed) {
  async function wait(ms) {
    const timer=new AbortController();
    try {
      return await Promise.race([closed.then(()=>true),delay(ms,false,{signal:timer.signal})]);
    } finally { timer.abort(); }
  }
  if (child.exitCode===null && child.signalCode===null) child.kill('SIGTERM');
  if (await wait(4000)) return;
  child.kill('SIGKILL');
  if (!(await wait(1500))) throw new Error('isolated host shutdown deadline');
}

async function run() {
  const [installation,git,...rest]=process.argv.slice(2);
  if (process.platform!=='linux' || rest.length || !installation || !git ||
      !isAbsolute(installation) || !isAbsolute(git) || basename(git)!=='git' || !existsSync(git)) {
    throw new Error('usage: node scripts/ai-brain-native-workspace-probe.mjs <absolute installed DSH dir> <absolute git>');
  }
  assertLoopbackNamespace();
  const host=resolveLinuxHost(installation);
  const root=realpathSync(mkdtempSync(join(tmpdir(),'ai-brain-native-workspace-')));
  let child, closed, lines, evidence;
  try {
    const env={...smokeEnvironment(root,git),AI_BRAIN_NATIVE_WORKSPACE_PROBE:'1'};
    for (const folder of ['HOME','DSH_HOME','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_CACHE_HOME','XDG_RUNTIME_DIR','TMPDIR']) {
      mkdirSync(env[folder],{recursive:true,mode:0o700});
    }
    writeFileSync(join(root,'owned-synthetic-fixture'),'',{flag:'wx',mode:0o600});
    const observer=new URL('./lib/ai-brain-native-workspace-observer.mjs',import.meta.url).href;
    const plugin=mode=>{
      const path=join(root,'observer-'+mode+'.mjs');
      writeFileSync(path,`import {applyNativeProbe} from ${JSON.stringify(observer)};
export function apply(ctx) { return applyNativeProbe(ctx,${JSON.stringify(mode)}); }
`);
      // Neither wrapper declares workspaceRegistry as a required dependency.
      return pathToFileURL(path).href;
    };
    const overlay=join(root,'probe-only.patch.yml');
    writeFileSync(overlay,JSON.stringify(probeOverlay(plugin('available'),plugin('missing'))));
    child=spawn(process.execPath,['--expose-internals',host.entry,'--profile','web',
      '--patch',overlay,'--no-open','--host','127.0.0.1','--port','0'],{
      cwd:root,env,stdio:['ignore','pipe','ignore'],
    });
    let exited=false, ready=false, badReady=false;
    closed=new Promise(resolve=>{
      const end=()=>{exited=true;resolve();};
      child.once('close',end);child.once('error',end);
    });
    lines=createInterface({input:child.stdout,terminal:false,crlfDelay:Infinity});
    lines.on('line',line=>{
      try { if (parseWebReadyLine(line)) ready=true; } catch { badReady=true; }
    });
    const deadline=performance.now()+35_000;
    while (performance.now()<deadline) {
      if (badReady) throw new Error('Web readiness not loopback');
      if (exited) throw new Error('installed Web process exited before receipt');
      if (existsSync(join(root,'unexpected-model-step'))) throw new Error('unexpected model step attempted');
      const available=readReceipt(root,'available'), missing=readReceipt(root,'missing');
      if (ready && available && missing) {
        evidence={installedDshVersion:host.version,profile:'web',loopbackOnly:true,available,missing,
          modelStepsOrRequestsAttempted:0,preparedAuthorization:false};
        break;
      }
      await delay(25);
    }
    if (!evidence) throw new Error('installed Web readiness or optional DI receipt deadline');
  } finally {
    lines?.close();
    try { if (child) await stop(child,closed); }
    finally {
      const attempted=existsSync(join(root,'unexpected-model-step'));
      rmSync(root,{recursive:true,force:true});
      if (attempted) throw new Error('unexpected model step attempted');
    }
  }
  assert.ok(evidence);
  process.stdout.write(JSON.stringify(evidence)+'\n');
}

if (import.meta.main) {
  try { await run(); }
  catch (error) {
    // Unknown native failures can contain a URL, filesystem path or id.
    const controlled=/^(?:observer (?:available|missing) [a-z-]+ (?:assertion|runtime)(?: [a-z-]+)?|usage: node scripts\/ai-brain-native-workspace-probe\.mjs <absolute installed DSH dir> <absolute git>|invalid observer receipt|Web readiness not loopback|installed Web process exited before receipt|unexpected model step attempted|installed Web readiness or optional DI receipt deadline|isolated host shutdown deadline)$/u;
    process.stderr.write('Native workspace probe failed: '+(controlled.test(error?.message)?error.message:'environment or startup')+'\n');
    process.exitCode=1;
  }
}
