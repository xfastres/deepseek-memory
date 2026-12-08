// Bounded opt-in, synthetic-only. This runner starts no chat, model, external tool, or network connection.
import { lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { CharacterCore } from '../src/index.js';

const usage = 'Usage: sandbox-scheduler.mjs --synthetic <existing-synthetic-directory> <workspace> [--ticks=1..120] [--interval-ms=100..60000]';
function options(args) {
  const [flag, directory, workspace, ...switches] = args;
  if (flag !== '--synthetic' || !directory || directory.startsWith('--') || !/^[A-Za-z0-9_-]{1,128}$/u.test(workspace ?? '')) return null;
  const settings = new Map();
  for (const arg of switches) {
    const option = /^--(ticks|interval-ms)=([1-9][0-9]{0,5})$/u.exec(arg);
    if (!option || settings.has(option[1])) return null;
    settings.set(option[1], Number(option[2]));
  }
  const ticks = settings.get('ticks') ?? 12;
  const interval = settings.get('interval-ms') ?? 5_000;
  if (ticks > 120 || interval < 100 || interval > 60_000 || (ticks - 1) * interval > 3_600_000) return null;
  return { directory: resolve(directory), workspace, ticks, interval };
}

async function requireSyntheticStore(directory) {
  try {
    const [root, identity, journal] = await Promise.all([lstat(directory),
      lstat(join(directory, 'identity.json')), lstat(join(directory, 'journal.jsonl'))]);
    if (root.isDirectory() && identity.isFile() && journal.isFile()) return;
  } catch { /* Report a stable refusal for a missing or inaccessible store. */ }
  throw new Error('scheduler requires an existing synthetic character store');
}

const settings = options(process.argv.slice(2));
if (!settings) {
  console.error(usage);
  process.exitCode = 2;
} else {
  const stop = new AbortController();
  const requestStop = () => stop.abort();
  process.once('SIGINT', requestStop);
  process.once('SIGTERM', requestStop);
  let core;
  try {
    await requireSyntheticStore(settings.directory);
    core = await CharacterCore.open(settings.directory, { enableSandboxActivities: true });
    const activities = core.sandboxActivities(settings.workspace);
    for (let tick = 1; tick <= settings.ticks && !stop.signal.aborted; tick++) {
      const result = await activities.tick();
      console.log(JSON.stringify({ tick, ...result }));
      if (stop.signal.aborted || tick >= settings.ticks) break;
      try {
        await sleep(settings.interval, undefined, { signal: stop.signal });
      } catch (error) {
        if (error.code !== 'ABORT_ERR' || !stop.signal.aborted) throw error;
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    process.off('SIGINT', requestStop);
    process.off('SIGTERM', requestStop);
    await core?.close();
  }
}
