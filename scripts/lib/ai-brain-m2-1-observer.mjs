// Loaded ONLY by the isolated M2.1 real-DSH acceptance harness (`scripts/ai-brain-m2-1-host-acceptance.mjs`).
// Exercises real DSH 0.2.2-rc.5 Cordis DI, sessionController, L0 session log, L1 sync,
// S3 CharacterCore context injection, post-compile/pre-send retraction blocking,
// remote route blocking under local-only policy, and cold restart continuity.

import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CharacterCore, makeEvidence } from '../../packages/character-core/src/index.js';
import { markerMessages } from './ai-brain-m2-2-r2-markers.mjs';

export const inject = ['llm', 'sessions', 'sessionController', 'systemPrompt'];

const evidence = (kind, fields = {}) => appendFileSync(
  join(process.env.DSH_HOME, 'm2-1-acceptance.jsonl'),
  JSON.stringify({ kind, at: new Date().toISOString(), ...fields }) + '\n',
);

async function waitTurn(webSession, startSeq, timeoutMs = 8000) {
  let seq = startSeq;
  const messages = [];
  let reason;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && reason === undefined) {
    for (let event; (event = webSession.eventAt(seq)); seq += 1) {
      if (event.type === 'user/message') {
        const { source, content } = event.data;
        const text = Array.isArray(content)
          ? content.map(block => block.text ?? '').join('')
          : String(content ?? '');
        messages.push({
          seq: event.seq,
          sourceKind: source?.kind ?? null,
          hasRpcId: typeof source?.rpcId === 'string',
          hasCharacterCard: text.includes('<character_card'),
          hasCharacterState: text.includes('<character_state_note'),
          hasAurora: /aurora borealis/i.test(text),
          hasCompass: /cedar lantern/i.test(text),
        });
      }
      if (event.type === 'turn/end') {
        reason = event.data?.reason?.kind ?? 'unclassified';
        seq += 1;
        break;
      }
    }
    if (reason === undefined) await new Promise(done => setTimeout(done, 25));
  }
  return { seq, reason: reason ?? 'timeout', messages };
}

async function waitForEpisode(characterDir, needle, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const core = await CharacterCore.open(characterDir);
    try {
      const state = await core.identity();
      const hits = await core.recall(needle, {
        workspaceId: 'ws-' + (process.env.DSH_M2_1_WS_HASH ?? 'default'),
        routeView: 'local',
        now: new Date().toISOString(),
      });
      if (hits.length > 0) {
        if (process.env.DSH_M2_2_R2_GROWTH !== '1') return { identity: state, episode: hits[0] };
        const projected = await core.state({ workspaceId: 'ws-' + process.env.DSH_M2_1_WS_HASH,
          routeView: 'local', now: new Date().toISOString() });
        const marker = needle === 'aurora' ? 'R2 AFFECT AURORA' : 'R2 AFFECT CEDAR';
        const appraised = projected.active_emotions.some(item =>
          item.cause_event_id === hits[0].id && item.cause.includes(marker));
        if (appraised) return { identity: state, episode: hits[0], appraised };
      }
    } finally {
      await core.close();
    }
    await new Promise(done => setTimeout(done, 60));
  }
  return null;
}

async function retractEpisode(characterDir, workspaceId, targetEventId) {
  const core = await CharacterCore.open(characterDir);
  try {
    const text = 'Withdraw aurora borealis experience before dispatch';
    const turn = {
      session_id: 'm2-1-retract-actor',
      turn_seq: 3,
      reason: 'completed',
      scope: 'workspace',
      workspace_id: workspaceId,
      sensitivity: 'normal',
      domain: 'mixed',
      occurred_at: new Date().toISOString(),
      messages: [{
        session_id: 'm2-1-retract-actor',
        event_seq: 1,
        speaker: 'user',
        host_source: 'human_interactive',
        text,
        allowed_spans: [{ start_offset: 0, end_offset: text.length }],
      }],
    };
    return await core.appendOwnerEvent(turn, {
      type: 'amendment',
      payload: {
        target_event_id: targetEventId,
        op: 'retract',
        by: 'user',
        reason: 'Pre-send withdrawal acceptance test',
        patch: null,
      },
      source_kind: 'user_corrected',
      evidence: [makeEvidence(turn.messages[0])],
      depends_on: [],
      derived_from: [],
      resolves: [],
      facts: [],
    }, 'm2-1-presend-retract');
  } finally {
    await core.close();
  }
}

export function apply(ctx) {
  const mode = process.env.DSH_M2_1_BOOT_MODE || 'boot1';
  let armedRetract = null;

  ctx.on('llm/stream', (options, next) => {
    if (process.env.DSH_M2_2_R2_GROWTH === '1') {
      evidence('r2-message-provenance', { sessionId: options?.sessionId ?? null,
        messages: markerMessages(options?.messages ?? []) });
    }
    if (!armedRetract || options?.sessionId !== armedRetract.sessionId) {
      return next();
    }
    const task = armedRetract;
    armedRetract = null;
    const serialized = JSON.stringify(options?.messages ?? []);
    const compiledContainsTarget = /aurora borealis/i.test(serialized);
    evidence('pre-send-window-entered', {
      sessionId: options?.sessionId ?? null,
      compiledContainsTarget,
    });
    const inner = next();
    return (async function* () {
      const amendId = await retractEpisode(task.characterDir, task.workspaceId, task.targetEventId);
      evidence('withdrawal-committed-after-compile', {
        targetEventId: task.targetEventId,
        amendmentEventId: amendId,
      });
      yield* inner;
    })();
  });

  ctx.on('llm-pi-ai/request-headers', (request, _headers, next) => {
    evidence('request-headers-passed', {
      provider: request?.provider ?? null,
      model: request?.model ?? null,
      exactLoopbackRoute: request?.baseURL === `http://127.0.0.1:${process.env.DSH_M2_PROBE_PORT}/v1`,
      sessionId: request?.sessionId ?? null,
    });
    return next();
  });

  const timer = setTimeout(() => {
    void (mode === 'boot2' ? runBoot2(ctx) : runBoot1(ctx, task => { armedRetract = task; }))
      .catch(error => {
        evidence('observer-error', {
          code: error?.code ?? error?.name ?? 'Error',
          message: String(error?.message ?? error),
        });
      })
      .finally(() => {
        writeFileSync(join(process.env.DSH_HOME, 'm2-1-done'), mode);
        setTimeout(() => process.emit('SIGINT'), 150);
      });
  }, 150);

  ctx.effect(() => () => clearTimeout(timer));
}

async function runBoot1(ctx, armRetract) {
  const characterDir = process.env.DSH_CHARACTER_DATA_DIR;
  const controller = ctx.sessionController;
  const model = { provider: 'probe-loopback', model: 'probe-model' };
  const sessionId = 'm2-1-web-boot1';
  const cwd = process.cwd();
  const wsId = 'ws-' + process.env.DSH_M2_1_WS_HASH;

  await controller.create({ sessionId, cwd });
  await controller.selectModel({ sessionId, provider: model.provider, model: model.model });
  const webSession = ctx.sessions.get(sessionId);
  let seq = 0;

  // Turn 1: Record durable experience #1 (aurora borealis — will be retracted in Turn 3 race)
  await controller.prompt({
    sessionId, mode: 'queue', requestId: 'm2-1-rpc-1',
    content: [{ type: 'text', text: 'We observed the shimmering aurora borealis near the northern lake' }],
  }, AbortSignal.timeout(5000));
  const t1 = await waitTurn(webSession, seq);
  seq = t1.seq;
  evidence('boot1-turn-1', { reason: t1.reason, messages: t1.messages });

  // Wait for S3 owner write from Turn 1 to commit
  const aurora = await waitForEpisode(characterDir, 'aurora');
  evidence('boot1-s3-after-turn-1', {
    characterId: aurora?.identity?.character_id ?? null,
    episodeId: aurora?.episode?.id ?? null,
    ...(process.env.DSH_M2_2_R2_GROWTH === '1' ? { appraised: aurora?.appraised === true } : {}),
  });

  // Turn 2: Record durable experience #2 (cedar lantern — survives into Boot 2 cold restart)
  // Query references "northern lake" (not "aurora") so aurora appears in wire body ONLY via S3 recall!
  await controller.prompt({
    sessionId, mode: 'queue', requestId: 'm2-1-rpc-2',
    content: [{ type: 'text', text: 'By the northern lake we carried a warm cedar lantern along the pine trail' }],
  }, AbortSignal.timeout(5000));
  const t2 = await waitTurn(webSession, seq);
  seq = t2.seq;
  evidence('boot1-turn-2', { reason: t2.reason, messages: t2.messages });
  const lantern = await waitForEpisode(characterDir, 'cedar');
  evidence('boot1-s3-after-turn-2', {
    episodeId: lantern?.episode?.id ?? null,
    ...(process.env.DSH_M2_2_R2_GROWTH === '1' ? { appraised: lantern?.appraised === true } : {}),
  });

  // Turn 3 (Use Case C INSIDE real DSH RC.5): Prompt compiles aurora borealis via "northern lake",
  // then withdrawal commits BEFORE adapterStream -> final guard blocks -> 0 HTTP requests!
  if (aurora?.episode?.id) {
    armRetract({
      sessionId,
      characterDir,
      workspaceId: wsId,
      targetEventId: aurora.episode.id,
    });
    await controller.prompt({
      sessionId, mode: 'queue', requestId: 'm2-1-rpc-3',
      content: [{ type: 'text', text: 'Tell me again what happened at the northern lake' }],
    }, AbortSignal.timeout(5000));
    const t3 = await waitTurn(webSession, seq);
    seq = t3.seq;
    evidence('boot1-turn-3-blocked', { reason: t3.reason, messages: t3.messages });
  }

  // Turn 4 (Use Case A): Same warm host now excludes retracted aurora borealis!
  await controller.prompt({
    sessionId, mode: 'queue', requestId: 'm2-1-rpc-4',
    content: [{ type: 'text', text: 'What do you recall about the northern lake and the pine trail?' }],
  }, AbortSignal.timeout(5000));
  const t4 = await waitTurn(webSession, seq);
  seq = t4.seq;
  evidence('boot1-turn-4-post-retract', { reason: t4.reason, messages: t4.messages });

  // Remote route block check under local-only on tainted session
  let remoteBlockedCode = null;
  try {
    const prepRemote = await ctx.llm.prepareCall({
      provider: 'probe-remote',
      model: 'remote-model',
      sessionId,
    }, AbortSignal.timeout(2500));
    for await (const _ of prepRemote.stream({
      provider: 'probe-remote',
      model: 'remote-model',
      sessionId,
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Must never leave to remote' }] }],
      signal: AbortSignal.timeout(2500),
    })) {}
  } catch (error) {
    remoteBlockedCode = error?.code ?? error?.name ?? 'BLOCKED';
  }
  evidence('boot1-remote-blocked', { blocked: remoteBlockedCode !== null, code: remoteBlockedCode });
}

async function runBoot2(ctx) {
  const characterDir = process.env.DSH_CHARACTER_DATA_DIR;
  const core = await CharacterCore.open(characterDir);
  let reopenedIdentity;
  try {
    reopenedIdentity = await core.identity();
  } finally {
    await core.close();
  }
  evidence('boot2-identity', {
    characterId: reopenedIdentity.character_id,
    lineageId: reopenedIdentity.lineage_id,
  });

  const controller = ctx.sessionController;
  const model = { provider: 'probe-loopback', model: 'probe-model' };
  const sessionId = 'm2-1-web-boot2';
  await controller.create({ sessionId, cwd: process.cwd() });
  await controller.selectModel({ sessionId, provider: model.provider, model: model.model });
  const webSession = ctx.sessions.get(sessionId);

  await controller.prompt({
    sessionId, mode: 'queue', requestId: 'm2-1-boot2-rpc-1',
    content: [{ type: 'text', text: 'What do you remember about the northern lake and the pine trail?' }],
  }, AbortSignal.timeout(5000));
  const t1 = await waitTurn(webSession, 0);
  evidence('boot2-turn-1', { reason: t1.reason, messages: t1.messages });
}
