#!/usr/bin/env node
// Browser acceptance on the installed Linux DSH Web app. No mocked UI/API,
// patch overlays, user profile, paid-model request, credentials or traces.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertLoopbackNamespace, resolveLinuxHost } from './lib/linux-host-launch.mjs';
import { buildLinkedWebProfile, parseWebReadyLine, smokeEnvironment } from './lib/dsh-profile-smoke.mjs';

const playwrightVersion = '1.62.1';
const roleName = 'Cedar Demo';
const screenshots = [];
let phase = 'arguments and isolation';

function bounded(promise, ms) {
  let timeout;
  return Promise.race([promise, new Promise((_, reject) => {
    timeout = setTimeout(() => reject(new Error('deadline')), ms);
  })]).finally(() => clearTimeout(timeout));
}

function startWeb(entry, cwd, env) {
  const child = spawn(process.execPath, ['--expose-internals', entry, '--profile', 'web',
    '--no-open', '--host', '127.0.0.1', '--port', '0'],
  { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] });
  const closed = new Promise(resolve => {
    child.once('error', () => resolve());
    child.once('close', resolve);
  });
  const lines = createInterface({ input: child.stdout, terminal: false, crlfDelay: Infinity });
  const ready = new Promise((resolve, reject) => {
    lines.on('line', line => {
      try { const url = parseWebReadyLine(line); if (url) resolve(url); }
      catch (error) { reject(error); }
    });
  });
  return {
    url: () => bounded(Promise.race([ready, closed.then(() => { throw new Error('host exited'); })]), 35_000),
    async stop() {
      lines.close();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      try { await bounded(closed, 5_000); }
      catch { child.kill('SIGKILL'); await bounded(closed, 2_000); }
    },
  };
}

const name = (en, zh) => new RegExp('^(?:' + en + '|' + zh + ')$', 'u');
const spaceName = name('Character space', '角色空间');
const nowName = name('Now', '此刻');
const diaryName = name('Diary', '日记');
const aboutName = name('About', '关于她');
const memoryName = name('Automatic memory', '自动记忆设置');
const clickKey = async button => { await button.focus(); await button.press('Enter'); };

async function openAuthenticatedWeb(page, launch) {
  await page.goto(launch.href, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await page.waitForURL(url => url.origin === launch.origin && url.pathname === '/' && url.search === '');
}

async function walkRole(page, launch, folder) {
  phase = 'authenticated Web startup';
  await openAuthenticatedWeb(page, launch);
  const take = async file => {
    const url = new URL(page.url());
    assert.equal(url.origin, launch.origin);
    assert.ok(!url.searchParams.has('token'));
    await panel.screenshot({ path: join(folder, file), animations: 'disabled', caret: 'hide' });
    screenshots.push(file);
  };
  const panel = page.locator('section[data-workbench="character"]');
  const button = label => panel.getByRole('button', { name: label });
  const heading = label => panel.getByRole('heading', { name: label, exact: true });

  phase = 'real sidebar entry and fresh role';
  await page.getByRole('button', { name: spaceName }).click();
  await heading(name('A new beginning', '一个新的开始')).waitFor();
  await take('01-fresh-role.png');

  phase = 'labeled creation and explicit project-binding gate';
  await clickKey(button(name('Start creating', '开始创造')));
  const role = panel.getByRole('textbox', { name: name('Character name', '角色名称') });
  await role.waitFor();
  assert.ok(await role.evaluate(el => el.required));
  const create = button(name('Create character', '让角色诞生'));
  assert.ok(await create.isDisabled());
  await role.fill(roleName);
  await clickKey(create);
  await heading(roleName).waitFor();
  phase = 'verify native Workspace binding API in installed DSH';
  const bindingProbe=await page.evaluate(async()=>{
    const response=await fetch('/api/dsh-memory/character/workspace?includeWorkspaces=1',{credentials:'same-origin'});
    const body=await response.json().catch(()=>null);
    const workspace=body?.workspace;
    const binding=workspace?.workspaceBinding;
    const choices=workspace?.availableWorkspaces;
    return {status:response.status,available:choices?.available===true,
      state:binding?.state??null,
      choiceCount:Array.isArray(choices?.items)?choices.items.length:-1};
  });
  console.log(JSON.stringify({nativeWorkspaceBindingProbe:bindingProbe}));
  assert.equal(bindingProbe.status,200,'installed CharacterHost exposes the native Workspace binding route');
  assert.equal(bindingProbe.available,true,'production plugin can read the DSH workspaceRegistry');
  assert.equal(bindingProbe.state,'unbound','a newly created role starts without an invented project binding');
  phase = 'unbound Now status container appears';
  const inactive=panel.locator('.dm-wb-home-status');
  await inactive.waitFor();
  phase = 'unbound Now exposes the native project-binding reason';
  const statusHeading=inactive.locator('h3');
  await statusHeading.waitFor();
  const statusText=(await statusHeading.textContent()??'').trim();
  console.log(JSON.stringify({unboundNowStatus:statusText}));
  assert.match(statusText,name('Bind a DSH project first','先绑定一个 DSH 项目'));
  phase = 'unbound Now hero and Manage action are available';
  await panel.locator('.dm-wb-hero-avatar').waitFor();
  const manageCta=inactive.getByRole('button',{name:name('Open Manage','前往管理')});
  assert.equal(await inactive.getByRole('button',{name:name('Enable character conversations','启用角色交流')}).count(),0,
    'an unbound character must not offer activation');
  await page.setViewportSize({width:360,height:820});
  await manageCta.scrollIntoViewIfNeeded();
  assert.ok(await manageCta.evaluate(el=>{
    const box=el.getBoundingClientRect(),root=el.closest('[data-workbench]');
    return box.height>=44&&box.left>=-1&&box.right<=window.innerWidth+1&&root.scrollWidth<=root.clientWidth+1;
  }),'the project-binding route fits a narrow view and has a 44px target');
  await take('01b-unbound-now-360px.png');
  await page.setViewportSize({width:1180,height:840});
  await manageCta.click();
  const binding=panel.locator('.dm-workspace-binding');
  await binding.waitFor();
  await binding.getByRole('heading',{name:name('Character project binding','角色项目绑定')}).waitFor();
  await page.waitForFunction(()=>document.querySelector('.dm-workspace-binding')?.getAttribute('aria-busy')==='false');
  const emptyProjects=await binding.getByText(name('No available DSH projects. Create a project in DSH first.','没有可用的 DSH 项目。请先在 DSH 中创建项目。')).count();
  const projectChoices=await binding.locator('select').count();
  assert.ok(emptyProjects===1||projectChoices===1,
    'Manage must show either the real empty-project state or native DSH project choices');
  await take('02-manage-project-binding.png');

  const primary = panel.getByRole('navigation', { name: spaceName });
  const now = primary.getByRole('button', { name: nowName });
  const diary = primary.getByRole('button', { name: diaryName });
  await now.click();
  await panel.locator('.dm-wb-home-status h3').waitFor();
  assert.match((await panel.locator('.dm-wb-home-status h3').textContent()??'').trim(),
    name('Bind a DSH project first','先绑定一个 DSH 项目'));
  await take('02b-unbound-now.png');
  await now.focus();
  await page.keyboard.press('Tab');
  assert.ok(await diary.evaluate(el => el === document.activeElement && el.matches(':focus-visible')));
  await page.keyboard.press('Enter');
  const story = panel.getByRole('article', { name: diaryName });
  await story.getByRole('heading', { name: name('No diary entries yet', '还没有可阅读的日记') }).waitFor();
  assert.equal(await diary.getAttribute('aria-current'), 'page');

  phase = 'narrow 360px diary fit';
  await page.setViewportSize({ width: 360, height: 820 });
  // Give the host responsive sidebar and the role panel a chance to both reflow.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const geometry = await panel.evaluate(el => {
    const box = el.getBoundingClientRect();
    const date = el.querySelector('input[type="date"]').getBoundingClientRect();
    const title = el.querySelector('.dm-wb-story h2').getBoundingClientRect();
    return { width:window.innerWidth, panelLeft:box.left, panelRight:box.right,
      clientWidth:el.clientWidth, scrollWidth:el.scrollWidth, dateToEmptyHeading:title.top-date.bottom };
  });
  console.log(JSON.stringify({diaryMobileGeometry:geometry}));
  assert.ok(geometry.panelLeft>=-1 && geometry.panelRight<=geometry.width+1 &&
    geometry.scrollWidth<=geometry.clientWidth+1,'role panel fits the viewport');
  for (const control of [now, diary, primary.getByRole('button', { name: aboutName })]) {
    assert.ok(await control.evaluate(el => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.left >= -1 && box.right <= window.innerWidth + 1;
    }));
  }
  assert.ok(geometry.dateToEmptyHeading>=0 && geometry.dateToEmptyHeading<=64,
    'narrow empty diary follows the date control without a stretched row');
  await take('03-diary-360px.png');
  await page.setViewportSize({ width: 1180, height: 840 });

  phase = 'About, four character areas and no nested navigation';
  await primary.getByRole('button', { name: aboutName }).click();
  await heading(name('About her', '关于她')).waitFor();
  const about = panel.locator('.dm-wb-about-grid');
  await about.waitFor();
  assert.equal(await about.locator('.dm-wb-about-card').count(), 4);
  assert.equal(await panel.getByRole('navigation', { name: aboutName }).count(), 0,
    'About has no duplicate nested navigation');
  for (const label of ['Our relationship', 'My personality', 'What I care about']) {
    await about.getByRole('heading', { name: name(label, ({'Our relationship':'我们的关系','My personality':'我的性格','What I care about':'我在意的事'})[label]) }).waitFor();
  }
  await take('04-about-v3.png');

  phase = 'automatic memory controls, save without bypassing the project gate';
  await button(name('Manage', '管理')).click();
  await button(memoryName).click();
  await heading(memoryName).waitFor();
  const toggle = panel.getByRole('checkbox', { name: name('Automatic memory \\(master switch\\)', '自动记忆总开关') });
  await toggle.waitFor();
  assert.ok(await toggle.isChecked());
  const reflection = panel.getByRole('checkbox', {
    name: name('Allow character reflection and conversation continuity', '允许角色理解交流与延续话题'),
  });
  assert.ok(!(await reflection.isChecked()));
  await toggle.uncheck();
  await button(name('Save settings', '保存设置')).click();
  await panel.getByText(name('Settings saved\\.', '设置已保存。')).waitFor();
  await button(name('Back to character space', '返回角色空间')).click();
  await heading(name('Bind a DSH project first', '先绑定一个 DSH 项目')).waitFor();
  assert.equal(await panel.getByRole('region',{name:nowName}).getByRole('button',{
    name:name('Enable character conversations','启用角色交流'),
  }).count(),0,'changing memory settings cannot bypass the native project binding gate');
  await take('05-unbound-now-after-settings.png');
  await diary.click();
  await story.getByRole('heading', { name: name('No diary entries yet', '还没有可阅读的日记') }).waitFor();
}

async function verifyColdRole(page, launch) {
  phase = 'authenticate after restarting installed host';
  await openAuthenticatedWeb(page, launch);
  const panel = page.locator('section[data-workbench="character"]');
  // Observe the browser's original request, including a 503. Filtering for
  // successes or calling the API first would hide a cold-open failure.
  const firstRead = control => Promise.all([
    page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.origin === launch.origin && url.pathname === '/api/dsh-memory/character/workspace' &&
        response.request().method() === 'GET';
    }),
    control.click(),
  ]).then(([response]) => response.status());

  phase = 'first role read after restarting installed host';
  const nowStatus = await firstRead(page.getByRole('button', { name: spaceName }));
  console.log(JSON.stringify({ coldRoleFirstRead: nowStatus }));
  assert.equal(nowStatus, 200);
  await panel.getByRole('heading', { name: roleName, exact: true }).waitFor();
  await panel.locator('.dm-wb-home-status h3').waitFor();
  assert.match((await panel.locator('.dm-wb-home-status h3').textContent()??'').trim(),
    name('Bind a DSH project first','先绑定一个 DSH 项目'));

  phase = 'first diary read after restarting installed host';
  const diary = panel.getByRole('navigation', { name: spaceName }).getByRole('button', { name: diaryName });
  const diaryStatus = await firstRead(diary);
  console.log(JSON.stringify({ coldRoleDiaryRead: diaryStatus }));
  assert.equal(diaryStatus, 200);
  assert.equal(await diary.getAttribute('aria-current'), 'page');
  await panel.getByRole('article', { name: diaryName }).getByRole('heading', {
    name: name('No diary entries yet', '还没有可阅读的日记'),
  }).waitFor();
  return { coldRoleFirstRead: nowStatus, coldRoleDiaryRead: diaryStatus, persistedRoleAndUnbound: true };
}

async function main() {
  const args = process.argv.slice(2);
  if (process.platform !== 'linux' || args.length !== 6 || args.some(path => !isAbsolute(path))) {
    console.error('Usage (Linux, loopback-only): node scripts/ai-brain-role-browser.mjs <installed DSH dir> <pnpm JS> <git> <playwright dir> <browser cache dir> <new screenshot dir>');
    process.exitCode = 2;
    return;
  }
  const [dsh, pnpm, git, playwright, engines, output] = args;
  assertLoopbackNamespace();
  const host = resolveLinuxHost(dsh);
  assert.ok(existsSync(pnpm) && basename(git) === 'git' && existsSync(git));
  const pkg = JSON.parse(readFileSync(join(playwright, 'package.json')));
  assert.ok(pkg.name === 'playwright' && pkg.version === playwrightVersion);
  assert.ok(existsSync(engines) && !existsSync(output));
  // Do not let debug modes echo navigation URLs/cookie values.
  for (const key of ['DEBUG', 'DEBUG_FILE', 'PWDEBUG', 'PW_TEST_SCREENSHOT_NO_FONTS_READY']) delete process.env[key];
  process.env.PLAYWRIGHT_BROWSERS_PATH = engines;
  const { chromium } = await import(pathToFileURL(join(playwright, 'index.mjs')).href);
  const root = mkdtempSync(join(tmpdir(), 'ai-brain-role-browser-'));
  let server, browser;
  try {
    phase = 'stock Profile and offline source-link installation';
    const env = smokeEnvironment(root, git);
    for (const path of [env.HOME, env.DSH_HOME, env.TMPDIR, env.XDG_CONFIG_HOME, env.XDG_DATA_HOME,
                        env.XDG_CACHE_HOME, env.XDG_RUNTIME_DIR]) mkdirSync(path, { recursive: true, mode: 0o700 });
    const run = (params, cwd) => assert.equal(spawnSync(process.execPath, params, {
      cwd, env, stdio: 'ignore', timeout: 35_000,
    }).status, 0);
    run(['--expose-internals', host.entry, '--profile', 'web', '--dump-default-config'], root);
    const profile = join(env.DSH_HOME, 'profiles', 'web');
    const manifest = join(profile, 'package.json');
    const source = realpathSync(fileURLToPath(new URL('../packages/dsh-memory/', import.meta.url)));
    const linked = buildLinkedWebProfile(JSON.parse(readFileSync(manifest)), source);
    writeFileSync(manifest, JSON.stringify(linked, null, 2) + '\n');
    run([pnpm, 'install', '--offline', '--ignore-scripts', '--no-frozen-lockfile',
      '--store-dir', join(root, 'pnpm-store')], profile);
    assert.equal(realpathSync(join(profile, 'node_modules', '@local', 'dsh-memory')), source);
    const memory = join(env.DSH_HOME, 'dsh-memory');
    mkdirSync(memory, { recursive: true });
    writeFileSync(join(memory, 'memory-settings.json'), JSON.stringify({
      version: 1, enabled: true, inferencePolicy: 'local-only', autoAccept: false, roleReflection: false,
    }));
    const captures = join(root, 'screenshots');
    mkdirSync(captures);

    phase = 'starting pinned DSH and Chromium inside isolation';
    server = startWeb(host.entry, root, env);
    const launch = await server.url();
    browser = await chromium.launch({ headless: true, env, timeout: 25_000 });
    const context = await browser.newContext({ locale: 'en-US', viewport: { width: 1180, height: 840 } });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    await walkRole(page, launch, captures);
    await context.close();

    // Restart the real host with the same ordinary Profile, but use a fresh
    // browser context so page state or cached identity cannot satisfy the check.
    phase = 'restart installed DSH with the same Profile';
    await server.stop();
    server = startWeb(host.entry, root, env);
    const restarted = await server.url();
    const coldContext = await browser.newContext({ locale: 'en-US', viewport: { width: 1180, height: 840 } });
    let cold;
    try {
      const coldPage = await coldContext.newPage();
      coldPage.setDefaultTimeout(10_000);
      cold = await verifyColdRole(coldPage, restarted);
    } finally {
      await coldContext.close();
    }

    phase = 'publishing synthetic-only screenshot files';
    mkdirSync(output, { mode: 0o700 });
    for (const file of screenshots) copyFileSync(join(captures, file), join(output, file));
    console.log(JSON.stringify({
      installedDshVersion: host.version, browser: 'Chromium', roleCreatedByUIAndWorkspaceGateShown: true,
      keyboardNavigatedToDiary: true, diaryAt360px: true, aboutAndSettings: true,
      memorySettingSavedWithoutBypassingBinding: true, chatOrModelRequestSubmitted: false,
      syntheticScreenshots: screenshots.length, ...cold,
    }));
  } finally {
    try { if (browser) await browser.close(); }
    finally {
      try { if (server) await server.stop(); }
      finally { rmSync(root, { recursive: true, force: true }); }
    }
  }
}

try { await main(); }
catch (error) {
  // Playwright exceptions can embed the startup URL. Report a controlled phase
  // and error kind, never a message, browser page dump, trace, or child stream.
  const kind = error?.name === 'TimeoutError' ? 'timeout' :
    error?.code === 'ERR_ASSERTION' ? 'assertion' : 'startup or runner';
  console.error('DSH role browser acceptance failed at ' + phase + ' (' + kind + ').');
  process.exitCode = 1;
}
