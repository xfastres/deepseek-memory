import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CharacterCore } from '../src/index.js';
import { add, control, episode, repository, turn } from '../fixtures/synthetic.js';

const entry = fileURLToPath(new URL('../bin/companion-local.mjs', import.meta.url));
const eventId = /ev-[0-9a-f]{24}/;
const roleId = /ch-[0-9a-f]{16}/;
const view = { workspaceId: 'local-companion-v1', routeView: 'local' };
const run = (directory, ...lines) => spawnSync(process.execPath, [entry, directory], {
  input: lines.join('\n') + '\n', encoding: 'utf8', timeout: 20_000,
  stdio: ['pipe', 'pipe', 'pipe'],
});
function session(directory, ...lines) {
  const child = run(directory, ...lines, '退出');
  assert.equal(child.error, undefined);
  assert.equal(child.status, 0, child.stderr || child.stdout);
  assert.equal(child.stderr, '');
  return child.stdout;
}
const firstId = output => {
  const id = output.match(eventId)?.[0];
  assert.ok(id, output);
  return id;
};
async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'ai-brain-companion-local-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('a new OS process continues the same role from a menu, not from a keyword, and records a follow-up', async t => {
  const dir = await workspace(t);
  const startup = session(dir, '继续');
  assert.match(startup, /创建 名字/);
  assert.deepEqual(await readdir(dir), []);

  const creation = session(dir, '创建 微光', '记录 纸鸢约定 | 下次一起选一张杏黄色宣纸');
  const originalRole = creation.match(roleId)?.[0];
  assert.ok(originalRole, creation);
  const id = firstId(creation);
  assert.match(creation, /已记录.*已选中/);
  const journal = join(dir, 'journal.jsonl');
  const firstJournal = await readFile(journal, 'utf8');
  const pick = session(dir, '角色', '继续', '继续 1', '来源');
  assert.ok(pick.includes(originalRole));
  assert.match(pick, /1\. 纸鸢约定/);
  assert.match(pick, /已选中.*纸鸢约定/);
  assert.match(pick, /来源：本机操作者记录/);
  assert.match(pick, /下次一起选一张杏黄色宣纸/);
  assert.ok(pick.includes(id));
  assert.equal(await readFile(journal, 'utf8'), firstJournal, 'reading and selecting must not write a receipt or new fact');

  const resumed = session(dir, '创建 另一个', '进展 不该自动选择', '继续 ' + id, '进展 我们已选定浅杏色');
  assert.match(resumed, /已有一个角色/);
  assert.doesNotMatch(resumed, /另一个/);
  assert.match(resumed, /请先用“继续”选择/);
  assert.match(resumed, /已记录进展/);
  const reopened = session(dir, '继续 ' + id, '来源');
  assert.match(reopened, /我们已选定浅杏色/);
  const rows = (await readFile(journal, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].event_id, id);
  assert.equal(rows[0].source_kind, 'user_stated');
  assert.equal(rows[0].sensitivity, 'local_only');
  assert.deepEqual(rows[1].derived_from, [id]);
  assert.deepEqual(rows[1].evidence.map(ref => ref.quote), ['我们已选定浅杏色']);

  const core = await CharacterCore.open(dir);
  try {
    assert.equal((await core.exportDossier({ ...view, routeView: 'remote' })).episodes.length, 0);
    assert.ok((await core.exportDossier(view)).episodes.some(row => row.event_id === id));
  } finally {
    await core.close();
  }
});

test('amendment uses the corrected source, and withdrawal cannot resurrect the original or its progress', async t => {
  const dir = await workspace(t);
  const id = firstId(session(dir, '创建 微光', '记录 青石路线 | 我们记成了旧桥路'));
  session(dir, '继续 ' + id, '进展 原路线支线');
  const amend = session(dir, '更正 ' + id + ' | 实际约好的是新竹径');
  assert.match(amend, /已更正/);
  const corrected = session(dir, '继续', '继续 ' + id, '来源');
  assert.match(corrected, /来源：本机操作者更正/);
  assert.match(corrected, /实际约好的是新竹径/);
  assert.doesNotMatch(corrected, /记成了旧桥路|原路线支线|青石路线/);

  const rejected = session(dir, '更正 ' + id + ' | 不支持重复更正', '继续 ' + id, '进展 已找到竹径入口');
  assert.match(rejected, /只支持一次更正/);
  const check = session(dir, '继续 ' + id);
  assert.match(check, /已找到竹径入口/);
  assert.doesNotMatch(check, /不支持重复更正/);

  assert.match(session(dir, '撤回 ' + id), /已撤回/);
  const withdrawn = session(dir, '继续', '继续 ' + id, '来源 ' + id);
  assert.match(withdrawn, /没有可继续的经历/);
  assert.match(withdrawn, /当前不可用/);
  assert.doesNotMatch(withdrawn, /记成了旧桥路|原路线支线|新竹径|竹径入口/);

  const rows = (await readFile(join(dir, 'journal.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(row => row.type), ['episode', 'episode', 'correction_episode', 'episode', 'amendment']);
  assert.equal(rows[2].payload.target_event_id, id);
  assert.equal(rows[2].source_kind, 'user_corrected');
  assert.deepEqual(rows[3].derived_from, [rows[2].event_id]);
  assert.equal(rows[4].payload.target_event_id, id);
  const core = await CharacterCore.open(dir);
  try {
    assert.deepEqual((await core.exportDossier(view)).episodes, []);
  } finally {
    await core.close();
  }
});

test('an open menu retains IDs across edits by other processes and rejects a stale selection', async t => {
  const dir = await workspace(t);
  const id = firstId(session(dir, '创建 微光', '记录 月台地图 | 商量过终点是灰塔'));
  const child = spawn(process.execPath, [entry, dir], { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  child.stdout.setEncoding('utf8');
  let output = '';
  child.stdout.on('data', data => { output += data; });
  const exited = once(child, 'exit');
  const waitFor = async pattern => {
    const until = Date.now() + 10_000;
    while (!pattern.test(output) && Date.now() < until && child.exitCode === null) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.match(output, pattern);
  };

  child.stdin.write('继续\n');
  await waitFor(/1\. 月台地图/);
  session(dir, '记录 云纹标记 | 新增的候选不该替代旧编号');
  child.stdin.write('继续 1\n');
  await waitFor(/已选中.*月台地图/);
  session(dir, '撤回 ' + id);
  child.stdin.write('进展 不应被写入的旧支线\n撤回 1\n继续\n');
  await waitFor(/不能记录进展.*选择/);
  await waitFor(/1\. 云纹标记/);
  child.stdin.end('退出\n');
  assert.deepEqual(await exited, [0, null]);
  assert.doesNotMatch(await readFile(join(dir, 'journal.jsonl'), 'utf8'), /不应被写入的旧支线/);
  const remaining = session(dir, '继续', '继续 1');
  assert.match(remaining, /已选中.*云纹标记/);
});

test('the pilot refuses non-pilot data and validates new local inputs without touching existing files', async t => {
  const dir = await workspace(t);
  const foreign = join(dir, 'identity.json');
  await writeFile(foreign, 'foreign fixture, not an AI Brain pilot\n');
  const result = run(dir, '创建 不应运行', '退出');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /不是本机体验目录/);
  assert.deepEqual(await readdir(dir), ['identity.json']);
  assert.equal(await readFile(foreign, 'utf8'), 'foreign fixture, not an AI Brain pilot\n');

  const fresh = await workspace(t);
  const output = session(fresh, '创建', '记录 空 | ', '创建 微光', '记录 长文 | ' + '长'.repeat(161), '继续');
  assert.match(output, /用法：创建 名字/);
  assert.match(output, /最多 160 个字/);
  assert.match(output, /没有可继续的经历/);
  assert.equal(await readFile(join(fresh, 'journal.jsonl'), 'utf8'), '');
});

test('trusted owner append can require its selected local source to still be visible while the store is locked', async t => {
  const { path, core } = await repository(t);
  const options = { workspaceId: view.workspaceId, sensitivity: 'local_only' };
  const root = await add(core, 'anchor-before-removal', options, {}, { source_kind: 'user_stated' });
  const another = await CharacterCore.open(path);
  try {
    await control(another, 'remove-selected-anchor', root, 'retract', null, options);
  } finally {
    await another.close();
  }
  const next = turn('A normal follow-up to the previously visible note', options);
  const followup = { ...episode(next, 'Follow-up'), source_kind: 'user_stated', derived_from: [root] };
  await assert.rejects(core.appendOwnerEvent(next, followup, 'guarded-followup', {
    requireVisibleLocalEpisode: root,
  }), /selected local episode unavailable/);
  const rows = (await readFile(join(path, 'journal.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(rows.map(row => row.type), ['episode', 'amendment']);
});

test('the pilot refuses a linked leaf directory or marker before opening the role', async t => {
  const base = await workspace(t);
  const actual = join(base, 'actual');
  const alias = join(base, 'alias');
  await mkdir(actual);
  await symlink(actual, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const aliased = run(alias, '创建 不应写入');
  assert.equal(aliased.status, 1);
  assert.match(aliased.stderr, /实际目录/);
  assert.deepEqual(await readdir(actual), []);

  const markerName = '.ai-brain-local-companion';
  if (process.platform === 'win32') {
    const folder = join(base, 'folder');
    await mkdir(folder);
    await symlink(folder, join(actual, markerName), 'junction');
  } else {
    const file = join(base, 'marker');
    await writeFile(file, 'ai-brain/local-companion-preview@1\n');
    await symlink(file, join(actual, markerName));
  }
  const linkedMarker = run(actual, '创建 不应写入');
  assert.equal(linkedMarker.status, 1);
  assert.match(linkedMarker.stderr, /不是本机体验目录/);
  assert.deepEqual(await readdir(actual), [markerName]);
});
