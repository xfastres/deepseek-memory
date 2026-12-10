#!/usr/bin/env node
/** Withdraw today's Harbor lighthouse episode via S3 owner amendment. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = resolve('F:/dsh-m23-accept');
const CHARACTER_DIR = join(ROOT, 'character-core');
const WORKTREE = resolve('F:/deepseek-memory/.agents/worktrees/m23-acceptance-e0be6c1');
const manifest = JSON.parse(readFileSync(join(ROOT, 'seed', 'manifest.json'), 'utf8'));
const episodeId = manifest.episodeIds.today;
const ZONE = 'Asia/Shanghai';
const TRUSTED = 'trusted-ws';
const nowStamp = '2026-12-10T02:45:00.000Z';

const coreUrl = pathToFileURL(join(WORKTREE, 'packages/character-core/src/index.js')).href;
const synthUrl = pathToFileURL(join(WORKTREE, 'packages/character-core/fixtures/synthetic.js')).href;
const { CharacterCore } = await import(coreUrl);
const { control } = await import(synthUrl);

const core = await CharacterCore.open(CHARACTER_DIR, { existingOnly: true });
const before = await core.readDiaryWorkbench({
  workspaceId: TRUSTED, routeView: 'local', now: nowStamp, timeZone: ZONE, day: '2026-12-10', limit: 14,
});
if (!JSON.stringify(before).includes('Harbor lighthouse')) {
  throw new Error('precondition: Harbor lighthouse not visible before withdraw');
}

await control(core, 'withdraw-harbor-lighthouse', episodeId, 'retract', null, {
  time: nowStamp,
  session: 'sess-withdraw',
  workspaceId: TRUSTED,
});

const after = await core.readDiaryWorkbench({
  workspaceId: TRUSTED, routeView: 'local', now: nowStamp, timeZone: ZONE, day: '2026-12-10', limit: 14,
});
const body = JSON.stringify(after);
if (body.includes('Harbor lighthouse')) throw new Error('Harbor lighthouse still visible after withdraw');
if (body.includes('OTHER-WORKSPACE LEAK MARKER')) throw new Error('leak visible after withdraw');

await core.close();
const report = {
  ok: true,
  withdrawn: episodeId,
  beforeParas: before.diary?.paragraphs ?? null,
  afterParas: after.diary?.paragraphs ?? null,
  afterSources: after.diary?.sources ?? null,
  experiences: (after.experiences || []).map((e) => e.title),
};
writeFileSync(join(ROOT, 'logs', 'withdraw-report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
