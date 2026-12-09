// Runs only against a fresh, already-packaged local preview. No access to installed DSH.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

if (process.argv.length !== 3) throw new Error("Usage: node smoke.mjs <built-preview-directory>");
const pkg = resolve(process.argv[2]);
const entry = join(pkg, 'app/packages/character-core/bin/companion-local.mjs');
const tmp = mkdtempSync(join(tmpdir(), 'brain-first-smoke-'));
const role = join(tmp,'role');
const reports=[];
const ids=new Set();
function invoke(section,args,d=role) {
  const result = spawnSync(process.execPath, [entry,d], { input: args.join('\n')+'\n', encoding:'utf8', timeout:12_000 });
  assert.ifError(result.error);
  ids.add(result.pid);
  const resultText = result.stdout+'\n'+result.stderr;
  reports.push({section,exit:result.status});
  return { ...result, text:resultText };
}
function ok(section,args) {const r=invoke(section,args);assert.equal(r.status,0,r.text);return r.text;}
const read = () => JSON.parse(readFileSync(join(role,'identity.json'),'utf8'));
try {
  const start=ok('create',['创建 小灯','记录 蓝瓷铃 | 我们把蓝瓷铃挂到窗边，下次继续贴标签。','继续','退出']);
  const stableId = start.match(/\bev-[0-9a-f]{24}\b/u)?.[0];
  assert.ok(stableId,start);
  const roleId = read().character_id;
  assert.ok(roleId?.startsWith('ch-'));
  const resume = ok('cold reopen',['角色','继续','继续 1', '来源', '进展 绿色标签贴好了。','退出']);
  assert.match(resume,/蓝瓷铃/u);
  assert.match(resume,/贴标签/u);
  assert.match(resume,/来源/u);
  assert.equal(read().character_id,roleId);
  const expanded = ok('cold reopen after progress',['继续 '+stableId,'来源','退出']);
  assert.match(expanded,/绿色标签/u);
  ok('correct',['更正 '+stableId+' | 我们改为把红蜻蜓卡片放到桌上。','退出']);
  const revised = ok('cold reopen after correction',['继续 '+stableId, '来源','退出']);
  assert.match(revised,/红蜻蜓/u);
  assert.doesNotMatch(revised,/我们把蓝瓷铃挂到窗边/u);
  ok('withdraw',['撤回 '+stableId,'退出']);
  const after = ok('cold reopen after withdrawal',['继续','退出']);
  assert.doesNotMatch(after,/蓝瓷铃|红蜻蜓|绿色标签/u);
  assert.equal(read().character_id,roleId);
  const foreign = join(tmp,'foreign');
  mkdirSync(foreign);
  writeFileSync(join(foreign,'sentinel.txt'),'test: unchanged\n');
  const refusal=invoke('unrelated folder refused',['创建 不该写入此目录','退出'],foreign);
  assert.notEqual(refusal.status,0,refusal.text);
  assert.deepEqual(readdirSync(foreign),['sentinel.txt']);
  assert.equal(readFileSync(join(foreign,'sentinel.txt'),'utf8'),'test: unchanged\n');
  console.log(JSON.stringify({runtime:process.version,platform:process.platform,processes:ids.size,reports,
    passed:['retained identity','no-keyword restart','source and follow-up','corrected only after reopening','withdrawn record no longer listed','no write to unrelated folder']},null,2));
} finally { rmSync(tmp,{recursive:true,force:true}); }
