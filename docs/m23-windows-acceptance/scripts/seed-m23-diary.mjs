#!/usr/bin/env node
/**
 * Seed synthetic character diary data into the isolated acceptance character dir.
 * Does not touch production ~/.dsh paths.
 */
import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve('F:/dsh-m23-accept');
const CHARACTER_DIR = join(ROOT, 'character-core');
const MEMORY_DIR = join(ROOT, 'memory');
const WORKTREE = resolve('F:/deepseek-memory/.agents/worktrees/m23-acceptance-e0be6c1');

function assertIsolated(p) {
  const norm = resolve(p).toLowerCase();
  if (norm.includes('\\.dsh') || norm.includes('/.dsh') || norm.includes('yanghuisong\\.dsh')) {
    throw new Error(`Refusing production-like path: ${p}`);
  }
}

assertIsolated(CHARACTER_DIR);
assertIsolated(MEMORY_DIR);

if (existsSync(CHARACTER_DIR)) rmSync(CHARACTER_DIR, { recursive: true, force: true });
mkdirSync(CHARACTER_DIR, { recursive: true });
mkdirSync(MEMORY_DIR, { recursive: true });

const coreUrl = pathToFileURL(join(WORKTREE, 'packages/character-core/src/index.js')).href;
const { CharacterCore, makeEvidence } = await import(coreUrl);

const ZONE = 'Asia/Shanghai';
const TRUSTED = 'trusted-ws';
const OTHER = 'other-ws';

// Wall-clock now is ~2026-12-10T02:30Z / 10:30 Asia/Shanghai.
// Episode occurred_at must be in the past or projection hides them.
const nowStamp = '2026-12-10T02:20:00.000Z';        // 10:20 CST
const todayStamp = '2026-12-10T01:10:00.000Z';      // 09:10 CST today
const yesterdayStamp = '2026-12-09T01:10:00.000Z';  // yesterday
const archiveStamp = '2026-11-25T01:10:00.000Z';    // 15 days before 2026-12-10
const enrollStamp = '2026-11-20T00:00:00.000Z';     // enroll before archive day

const core = await CharacterCore.open(CHARACTER_DIR, {
  bornName: 'M23 Acceptance Lyra',
  bornAt: '2026-11-01T00:00:00.000Z',
});

function turn(text, { workspaceId, time, session }) {
  return {
    session_id: session,
    turn_seq: 3,
    reason: 'completed',
    scope: 'workspace',
    workspace_id: workspaceId,
    sensitivity: 'normal',
    domain: 'mixed',
    occurred_at: time,
    messages: [{
      session_id: session,
      event_seq: 1,
      speaker: 'user',
      host_source: 'human_interactive',
      text,
      allowed_spans: [{ start_offset: 0, end_offset: text.length }],
    }],
  };
}

async function addEpisode(name, summary, { workspaceId, time, session, tags = [] }) {
  const input = turn(`Synthetic evidence for ${name}`, { workspaceId, time, session });
  const evidence = input.messages.map((message) => makeEvidence(message));
  return core.appendOwnerEvent(input, {
    type: 'episode',
    payload: {
      title: name.slice(0, 100),
      summary,
      significance_tier: 4,
      significance_basis: 'milestone',
      tags,
    },
    source_kind: 'user_stated',
    evidence,
    depends_on: [],
    derived_from: [],
    resolves: [],
    facts: [],
  }, name.replace(/[^A-Za-z0-9_-]/g, '-'));
}

async function addAppraisal(episodeId, causeText, { workspaceId, time, session }) {
  const input = turn('Synthetic appraisal', { workspaceId, time, session });
  const evidence = input.messages.map((message) => makeEvidence(message));
  return core.appendOwnerEvent(input, {
    type: 'appraisal',
    payload: {
      episode_id: episodeId,
      emotions: [{
        label: '好奇',
        valence_tier: 0,
        arousal_tier: 1,
        cause_text: causeText,
        cause_kind: 'shared_experience',
      }],
    },
    source_kind: 'subjective',
    evidence,
    depends_on: [],
    derived_from: [episodeId],
    resolves: [],
    facts: [],
  }, `app-${episodeId}`);
}

const epToday = await addEpisode(
  'Harbor lighthouse sketch',
  'We sketched the harbor lighthouse together at dusk and named the beacon glow.',
  { workspaceId: TRUSTED, time: todayStamp, session: 'sess-today', tags: ['harbor', 'today'] },
);
await addAppraisal(epToday, 'Sketched harbor lighthouse together', {
  workspaceId: TRUSTED, time: todayStamp, session: 'sess-today',
});

const epYesterday = await addEpisode(
  'Cedar lantern walk',
  'We walked under cedar lanterns and counted twelve warm windows.',
  { workspaceId: TRUSTED, time: yesterdayStamp, session: 'sess-yesterday', tags: ['cedar', 'yesterday'] },
);
await addAppraisal(epYesterday, 'Walked under cedar lanterns', {
  workspaceId: TRUSTED, time: yesterdayStamp, session: 'sess-yesterday',
});

const epArchive = await addEpisode(
  'Shoreline map fixture',
  'We traced a shoreline map and marked the quiet cove.',
  { workspaceId: TRUSTED, time: archiveStamp, session: 'sess-archive', tags: ['shoreline', 'archive'] },
);
await addAppraisal(epArchive, 'Traced shoreline map together', {
  workspaceId: TRUSTED, time: archiveStamp, session: 'sess-archive',
});

await addEpisode(
  'OTHER-WORKSPACE LEAK MARKER',
  'This sentence must never appear in the trusted workspace diary.',
  { workspaceId: OTHER, time: todayStamp, session: 'sess-other', tags: ['leak'] },
);

// 1) Enroll calendar early so catch-up can create offline/archive markers.
await core.reconcileDailyDiary(TRUSTED, {
  timeZone: ZONE,
  now: enrollStamp,
  maxDays: 30,
});
// 2) Catch-up from enrollment to today (creates audience:workbench markers for quiet days).
const catchUp = await core.reconcileDailyDiary(TRUSTED, {
  timeZone: ZONE,
  now: nowStamp,
  maxDays: 30,
});
// 3) Explicit markers for the three acceptance days (today is never created by catch-up).
for (const [day, stamp] of [
  ['2026-12-10', nowStamp],
  ['2026-12-09', yesterdayStamp],
  ['2026-11-25', archiveStamp],
]) {
  await core.reconcileDailyDiary(TRUSTED, { timeZone: ZONE, now: stamp, day });
}

const workbench = await core.readDiaryWorkbench({
  workspaceId: TRUSTED,
  routeView: 'local',
  now: nowStamp,
  timeZone: ZONE,
  day: '2026-12-10',
  limit: 14,
});
const body = JSON.stringify(workbench);
if (!workbench.diary) throw new Error('today diary is null after seeding markers');
if (!body.includes('Harbor lighthouse')) throw new Error('trusted today diary missing Harbor lighthouse');
if (body.includes('OTHER-WORKSPACE LEAK MARKER')) throw new Error('other-workspace leak visible in trusted diary');
if (!Array.isArray(workbench.archive?.days) || workbench.archive.days.length < 2) {
  throw new Error(`expected archive days, got ${workbench.archive?.days?.length ?? 0}`);
}

const archive = await core.readDiaryWorkbench({
  workspaceId: TRUSTED,
  routeView: 'local',
  now: nowStamp,
  timeZone: ZONE,
  day: '2026-11-25',
  limit: 14,
});
if (!JSON.stringify(archive).includes('Shoreline map')) {
  throw new Error('archive day missing Shoreline map');
}

await core.close();

const manifest = {
  characterDir: CHARACTER_DIR,
  memoryDir: MEMORY_DIR,
  trustedWorkspaceId: TRUSTED,
  otherWorkspaceId: OTHER,
  timeZone: ZONE,
  catchUp,
  days: {
    today: '2026-12-10',
    yesterday: '2026-12-09',
    archive15: '2026-11-25',
  },
  markers: {
    today: 'Harbor lighthouse sketch',
    yesterday: 'Cedar lantern walk',
    archive: 'Shoreline map fixture',
    leak: 'OTHER-WORKSPACE LEAK MARKER',
  },
  episodeIds: { today: epToday, yesterday: epYesterday, archive: epArchive },
  diarySample: {
    day: workbench.diary.day,
    backfilled: workbench.diary.backfilled,
    paragraphs: workbench.diary.paragraphs,
    archiveDays: workbench.archive.days.slice(0, 5).map((d) => d.day),
  },
};
writeFileSync(join(ROOT, 'seed', 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify({ ok: true, ...manifest }, null, 2));
