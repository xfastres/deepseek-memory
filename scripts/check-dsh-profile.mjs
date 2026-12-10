#!/usr/bin/env node
// Read only the explicitly supplied profile manifest and linked package files.
// No plugin import, host startup, profile update, character access or network.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';

const bundle = '@local/dsh-memory';
const bad = message => { throw new Error(message); };
function manifest(file, description) {
  try { return JSON.parse(readFileSync(file, 'utf8')); }
  catch { bad(description + '的 package.json 不存在或不是有效 JSON。'); }
}
function real(file) {
  try { return realpathSync(file); } catch { return null; }
}
function isFile(file) {
  try { return statSync(file).isFile(); } catch { return false; }
}

function check(directory) {
  const folder = resolve(directory);
  const profileFile = join(folder, 'package.json');
  const profile = manifest(profileFile, 'Profile');
  const selected = profile?.dsh?.profile?.bundles;
  const count = Array.isArray(selected) ? selected.filter(id => id === bundle).length : 0;
  if (count === 0) bad('未启用角色 Bundle：在 dsh.profile.bundles 中添加一次 @local/dsh-memory。');
  if (count > 1) bad('dsh.profile.bundles 重复启用了 @local/dsh-memory，请只保留一项。');

  const spec = profile?.dependencies?.[bundle];
  if (typeof spec !== 'string' || !spec.startsWith('link:') || !spec.slice(5).trim()) {
    bad('此检查用于源码安装：dependencies 中应有 @local/dsh-memory 的 link: 路径。');
  }
  const target = real(resolve(folder, spec.slice(5)));
  if (!target) bad('link: 目标不存在。请指向完整仓库的 packages/dsh-memory。');
  const linked = real(join(folder, 'node_modules', '@local', 'dsh-memory'));
  if (!linked) bad('尚未安装链接。请在指定 Profile 的目录运行 pnpm install。');
  if (relative(linked, target) !== '') bad('已安装的链接与配置不一致。请核对 link: 路径后在 Profile 目录运行 pnpm install。');
  const m = manifest(join(target, 'package.json'), '插件');
  if (m?.name !== bundle) bad('link: 目标不是 @local/dsh-memory。');
  const path = m.dsh?.bundle?.patch;
  if (typeof path !== 'string' || !path || isAbsolute(path)) bad('插件没有有效的相对 DSH Bundle patch 路径。');
  const patch = real(resolve(target, path));
  const rel = patch && relative(target, patch);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel) || !isFile(patch)) bad('找不到插件内的 DSH Bundle patch 文件。');

  // The development bundle deliberately loads adjacent repo packages via relative imports.
  for (const file of ['character-core/src/index.js', 'memory-engine/src/index.js',
                       'provider-git-ledger/src/ledger.js', 'l0-conversation/src/index.js']) {
    if (!isFile(join(target, '..', file))) bad('需要完整源码仓库；缺少相邻组件 ' + file + '。');
  }
  const req = createRequire(profileFile);
  for (const entry of [bundle, bundle + '/character-host', bundle + '/client']) {
    try { if (!isFile(req.resolve(entry))) throw new Error(); }
    catch { bad('不能从此 Profile 解析插件入口：' + entry + '。'); }
  }
}

if (process.argv.length !== 3) {
  console.error('用法：node scripts/check-dsh-profile.mjs "<DSH Profile 目录>"');
  process.exitCode = 2;
} else {
  try {
    check(process.argv[2]);
    console.log('Profile link OK：Bundle 已启用，源码链接和入口文件可解析。此检查未启动 DSH；请重启后验证侧栏。');
  } catch (e) {
    console.error('Profile link：' + e.message);
    process.exitCode = 1;
  }
}
