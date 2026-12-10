// End-to-end HTTP check for the Host route: a real loopback server, real
// requests, real JSON. This proves the handler behaves over the wire; that DSH
// itself mounts it is proven separately by loading the plugin inside the app.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { apply, createPingHandler, createRoutes, getHostSecurityContext, PING_PATH } from '../index.js';
import { CHARACTER_WORKSPACE_PATH } from '../host/http-app.js';
import { apply as applyCharacter } from '../character-host.js';
import { add, control, repository } from '../../character-core/fixtures/synthetic.js';
import { writeSettings } from '../host/settings.js';

function listen() {
  const handler = createPingHandler();
  const server = createServer((req, res) => {
    if (req.url === PING_PATH) {
      handler(req, res);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

function request(port, { path = PING_PATH, method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const sent = { host: `127.0.0.1:${port}`, ...headers };
    if (payload !== undefined) sent['content-length'] = String(payload.length);
    import('node:http').then(({ request: httpRequest }) => {
      const req = httpRequest({ host: '127.0.0.1', port, path, method, headers: sent }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
      });
      req.on('error', reject);
      if (payload !== undefined) req.write(payload);
      req.end();
    }, reject);
  });
}

test('a loopback browser-ish request gets JSON over a real socket', async () => {
  const { server, port } = await listen();
  try {
    const response = await request(port, {
      headers: { 'sec-fetch-site': 'same-origin', origin: `http://127.0.0.1:${port}` },
    });
    assert.equal(response.status, 200);
    assert.match(response.headers['content-type'], /application\/json/);
    assert.equal(response.headers['cache-control'], 'no-store');
    const body = JSON.parse(response.body);
    assert.equal(body.ok, true);
    assert.equal(typeof body.pid, 'number');
  } finally {
    server.closeAllConnections?.();    server.close();
  }
});

test('a foreign Host header is refused over a real socket', async () => {
  const { server, port } = await listen();
  try {
    const response = await request(port, { headers: { host: 'evil.example.com' } });
    assert.equal(response.status, 403);
    assert.equal(JSON.parse(response.body).error, 'forbidden');
  } finally {
    server.closeAllConnections?.();    server.close();
  }
});

test('a cross-site request is refused, and an unknown path stays 404', async () => {
  const { server, port } = await listen();
  try {
    const crossSite = await request(port, { headers: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(crossSite.status, 403);

    const missing = await request(port, { path: '/api/dsh-memory/unknown' });
    assert.equal(missing.status, 404);
  } finally {
    server.closeAllConnections?.();    server.close();
  }
});

test('wrong methods are rejected with JSON rather than a crash', async () => {
  const { server, port } = await listen();
  try {
    const response = await request(port, { method: 'POST' });
    assert.equal(response.status, 405);
    assert.equal(JSON.parse(response.body).error, 'method-not-allowed');
  } finally {
    server.closeAllConnections?.();    server.close();
  }
});

function listenAll(dataDir) {
  const routes = createRoutes({ dataDir, lookup: () => undefined });
  const table = new Map(routes.map((route) => [route.path, route.handler]));
  const server = createServer((req, res) => {
    const handler = table.get(req.url);
    if (handler) { handler(req, res); return; }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, port, closeRoutes: routes.close });
    });
  });
}

test('the memory routes answer over a real socket, with the fence intact', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-memory-http-'));
  const { server, port, closeRoutes } = await listenAll(dir);
  try {
    const state = await request(port, { path: '/api/dsh-memory/state' });
    assert.equal(state.status, 200);
    const parsed = JSON.parse(state.body);
    assert.equal(parsed.ok, true);
    assert.ok(Array.isArray(parsed.memories));

    const forged = await request(port, { path: '/api/dsh-memory/state', headers: { host: 'evil.example.com' } });
    assert.equal(forged.status, 403);

    const crossSite = await request(port, {
      path: '/api/dsh-memory/add',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site', origin: 'http://evil.example.com' },
      body: { content: '从别的站点写入', sourceRef: { session_id: 's', event_seq: 1 } },
    });
    assert.equal(crossSite.status, 403, 'a cross-site page cannot mutate memories');
    const after = await request(port, { path: '/api/dsh-memory/state' });
    assert.equal(JSON.parse(after.body).memories.length, 0, 'the refused write left nothing behind');
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    await closeRoutes();
    await rm(dir, { recursive: true, force: true });
  }
});

test('character workspace is opt-in, scoped to date reads and revoked immediately on disposal', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-character-workspace-http-'));
  const handlers = new Map();
  const effects = [];
  const ctx = {
    effect: start => effects.push(start()),
    on: () => () => {},
    webServer: {
      register(route) {
        handlers.set(route.path, route.handler);
        return () => handlers.delete(route.path);
      },
    },
  };
  apply(ctx, { dataDir: dir });
  const security = getHostSecurityContext(ctx);
  const handler = handlers.get(CHARACTER_WORKSPACE_PATH);
  assert.equal(typeof handler, 'function');
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const send = (query = '', opts = {}) => request(port, { path: CHARACTER_WORKSPACE_PATH + query, ...opts });
  try {
    assert.equal((await send()).status, 503);
    const received = [];
    let called;
    let finish;
    const started = new Promise(resolve => { called = resolve; });
    const slow = new Promise(resolve => { finish = resolve; });
    const adapter = async opts => {
      received.push(opts);
      if (opts.day === '2026-12-10') {
        called();
        await slow;
      }
      return { diary: { day: opts.day ?? '2026-12-09', paragraphs: ['synthetic'] } };
    };
    const off = security.registerCharacterWorkspace(adapter);
    assert.equal(typeof off, 'function');
    assert.equal(security.registerCharacterWorkspace(adapter), null);
    const response = await send('?day=2026-12-09&before=2026-12-12&limit=12');
    assert.equal(response.status, 200);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.equal(JSON.parse(response.body).workspace.diary.day, '2026-12-09');
    assert.deepEqual(received, [{ day: '2026-12-09', before: '2026-12-12', limit: 12 }]);
    for (const query of ['?workspaceId=another', '?day=2026-02-30', '?limit=31', '?limit=1&limit=2']) {
      assert.equal((await send(query)).status, 400);
    }
    assert.equal((await send('', { method: 'POST' })).status, 405);
    assert.equal((await send('', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403);
    assert.equal(received.length, 1);
    const pending = send('?day=2026-12-10');
    await started;
    off();
    const offAgain = security.registerCharacterWorkspace(adapter);
    assert.equal(typeof offAgain, 'function');
    finish();
    const revoked = await pending;
    assert.equal(revoked.status, 503);
    assert.equal(JSON.parse(revoked.body).workspace, undefined);
    off();
    assert.equal((await send()).status, 200, 'stale disposer cannot revoke replacement registration');
    offAgain();
    assert.equal((await send()).status, 503);
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
    for (const off of effects.reverse()) await off?.();
    await rm(dir, { recursive: true, force: true });
  }
});

test('date paging and withdrawal use the S3 data on the existing DSH route', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'dsh-character-diary-http-'));
  const { path: characterDir, core } = await repository(t, { bornName: 'Archive test' });
  const nowIso = '2026-12-19T12:00:00.000Z';
  const now = () => new Date(nowIso);
  const zone = 'Asia/Shanghai';
  await core.reconcileDailyDiary('A', { timeZone: zone, now: '2026-12-02T00:00:00.000Z', maxDays: 1 });
  const sourceId = await add(core, 'Shoreline map fixture', { time: '2026-12-02T15:59:00.000Z' }, {}, { source_kind: 'user_stated' });
  await add(core, 'New day atlas fixture', { time: '2026-12-02T16:01:00.000Z' }, {}, { source_kind: 'user_stated' });
  await add(core, 'Third real diary fixture', { time: '2026-12-06T12:01:00.000Z' }, {}, { source_kind: 'user_stated' });
  await core.reconcileDailyDiary('A', { timeZone: zone, now: nowIso, maxDays: 30 });
  const registrations = new Map();
  const memoryEffects = [];
  const charEffects = [];
  const ctx = {
    effect: start => { memoryEffects.push(start()); },
    on: () => () => {},
    webServer: { register(route) { registrations.set(route.path, route.handler); return () => registrations.delete(route.path); } },
  };
  apply(ctx, { dataDir, now });
  const security = getHostSecurityContext(ctx);
  const charCtx = {
    fiber: { runtime: { name: 'dsh-character-host' } },
    dshMemorySecurity: security,
    effect: start => { charEffects.push(start()); },
    on: () => () => {},
  };
  await writeSettings(dataDir, { enabled: true, inferencePolicy: 'local-only' });
  const adapter = applyCharacter(charCtx, {
    dataDir, characterDir, workspaceEnabled: true, defaultWorkspaceId: 'A', timeZone: zone, now,
  });
  assert.ok(adapter);
  const handler = registrations.get(CHARACTER_WORKSPACE_PATH);
  const server = createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const get = async query => {
    const response = await request(port, { path: CHARACTER_WORKSPACE_PATH + query });
    assert.equal(response.status, 200, response.body);
    return JSON.parse(response.body).workspace;
  };
  try {
    const archiveDays = view => view.archive.days.map(row=>row.day);
    const first = await get('?limit=1');
    assert.equal(first.character.name, 'Archive test');
    assert.deepEqual(archiveDays(first), ['2026-12-06']);
    assert.equal(first.diary.day, '2026-12-06', 'quiet later days do not replace the latest real story');
    assert.equal(first.archive.nextBefore, '2026-12-06');
    const older = await get('?before=' + first.archive.nextBefore + '&day=2026-12-02');
    assert.deepEqual(archiveDays(older), ['2026-12-03','2026-12-02']);
    assert.equal(older.archive.nextBefore,null);
    assert.match(older.diary.paragraphs.join(' '), /Shoreline map/);
    assert.doesNotMatch(JSON.stringify(older.diary), /New day atlas/);
    assert.deepEqual(older.diary.linkedExperiences.map(row => row.id), [sourceId],
      'an ordinary conversation linked by the selected diary must be addressable');
    assert.equal(older.experiences.some(row => row.id === sourceId), false, 'the curated timeline stays unchanged');
    const next = await get('?day=2026-12-03');
    assert.match(next.diary.paragraphs.join(' '), /New day atlas/);
    assert.equal(next.diary.linkedExperiences.length, 1);
    assert.equal(next.diary.linkedExperiences[0].day, '2026-12-03');
    assert.equal(next.diary.linkedExperiences.some(row => row.id === sourceId), false, 'only the selected day supplies link targets');
    await control(core, 'withdraw-shoreline-map', sourceId, 'retract', null, {
      time: '2026-12-18T15:59:00.000Z',
    });
    const corrected = await get('?day=2026-12-02');
    assert.doesNotMatch(JSON.stringify(corrected), /Shoreline map/);
    assert.deepEqual(archiveDays(corrected), ['2026-12-06','2026-12-03']);
    assert.equal(corrected.diary,null);
    const quiet = await get('?day=2026-12-18');
    assert.equal(quiet.diary,null);
    assert.deepEqual(archiveDays(quiet), archiveDays(corrected));
    await writeSettings(dataDir, { enabled: false, inferencePolicy: 'local-only' });
    const paused = await get('?day=2026-12-03');
    assert.equal(paused.diary.revision, next.diary.revision, 'pausing automatic capture does not erase existing history');
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
    for (const off of charEffects.reverse()) await off?.();
    for (const off of memoryEffects.reverse()) await off?.();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('first-use role creation uses the existing owner HTTP fence, survives reopening and cannot replace a role',async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'dsh-role-birth-http-'));
  const characterDir=join(dataDir,'character-core');
  const handlers=new Map(),memoryEffects=[],characterEffects=[];
  const ctx={effect:start=>memoryEffects.push(start()),on:()=>()=>{},
    webServer:{register(route){handlers.set(route.path,route.handler);return ()=>handlers.delete(route.path);}}};
  const now=()=>new Date('2026-12-10T12:00:00Z');
  apply(ctx,{dataDir,now});
  const security=getHostSecurityContext(ctx);
  const mount=()=>applyCharacter({fiber:{runtime:{name:'dsh-character-host'}},dshMemorySecurity:security,
    effect:start=>characterEffects.push(start()),on:()=>()=>{}},{dataDir,characterDir,workspaceEnabled:true,now});
  let adapter=mount();
  const server=createServer((req,res)=>{const handler=handlers.get(new URL(req.url,'http://localhost').pathname);
    if(handler)return handler(req,res);res.writeHead(404);res.end();});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;
  const get=()=>request(port,{path:CHARACTER_WORKSPACE_PATH});
  const post=(body,headers={})=>request(port,{path:CHARACTER_WORKSPACE_PATH,method:'POST',body,headers});
  try{
    assert.deepEqual(JSON.parse((await get()).body).workspace,{setup:{required:true}});
    assert.equal(adapter.getCore(),null,'reading setup does not create a character');
    await assert.rejects(adapter.open(),{code:'ENOENT'},'normal runtime must not birth a default character');
    const state=await request(port,{path:'/api/dsh-memory/state'});
    assert.equal(state.status,200,state.body);
    const token=JSON.parse(state.body).writeToken;assert.ok(token);
    const headers={'content-type':'application/json','x-dsh-memory-token':token};
    assert.equal((await post({name:'小满'},{'content-type':'application/json'})).status,401);
    assert.equal((await post({name:'小满'},{...headers,'sec-fetch-site':'cross-site'})).status,403);
    assert.equal((await post({name:'小满'},{'x-dsh-memory-token':token})).status,415);
    assert.equal((await post({name:'小满',directory:'/unsafe'},headers)).status,400);
    const result=await post({name:'小满',preset:'warm',relationship:'friend',background:'喜欢观察自然'},headers);
    assert.equal(result.status,201,result.body);
    const original=await adapter.getCore().identity();
    assert.equal(original.born_name,'小满');assert.equal(original.origin_relation,'creator');
    assert.equal((await post({name:'Another'},headers)).status,409);
    let view=JSON.parse((await get()).body).workspace;
    assert.equal(view.character.name,'小满');assert.equal(view.character.background,'喜欢观察自然');
    for(const off of characterEffects.splice(0).reverse())await off?.();
    adapter=mount();
    view=JSON.parse((await get()).body).workspace;
    assert.equal(view.character.name,'小满');
    assert.deepEqual(await adapter.getCore().identity(),original);
    assert.equal((await post({name:'Another'},headers)).status,409);
  }finally{
    server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));
    for(const off of characterEffects.reverse())await off?.();
    for(const off of memoryEffects.reverse())await off?.();
    await rm(dataDir,{recursive:true,force:true,maxRetries:5,retryDelay:50});
  }
});
