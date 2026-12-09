// Trusted local inspection/UTC diary trigger for explicitly isolated synthetic stores.
// Do not use on production/real personal data. No model, scheduler or network.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CharacterCore } from '../src/index.js';
const [directory, workspaceId, command = 'inspect', day] = process.argv.slice(2);
if (!directory || !workspaceId || !['inspect', 'seal-day'].includes(command) ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(workspaceId) || (command === 'seal-day' && !day)) {
  throw new Error('Usage: node packages/character-core/bin/host-experience.mjs <isolated-data-directory> <workspace-id> inspect|seal-day [YYYY-MM-DD]');
}
const path = resolve(directory);
if (!existsSync(join(path, 'identity.json'))) throw new Error('existing isolated S3 identity required');
const core = await CharacterCore.open(path);
try {
  const view = { workspaceId, routeView: 'local', now: new Date().toISOString() };
  const diaryTrigger = command === 'seal-day' ? await core.writeDailyDiary(workspaceId, day) : null;
  const dossier = await core.exportDossier(view);
  console.log(JSON.stringify({ evidenceLevel: 'local S3 projection; not model experience',
    identity: dossier.state.identity, state: dossier.state, episodes: dossier.episodes,
    diaryTrigger, diaries: await core.readVisibleDiaries({ ...view, limit: 14 }),
    evaluationTasks: await core.extractionStatus({ workspaceId }) }, null, 2));
} finally { await core.close(); }
