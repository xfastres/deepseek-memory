import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createMemoryApp, WRITE_TOKEN_HEADER } from '../host/http-app.js';
import { loadSettings, writeSettings } from '../host/settings.js';
import { add, control, repository } from '../../character-core/fixtures/synthetic.js';

const fetchLoopback=globalThis.fetch;

// Executes the real plugin factory, main slot, hook callbacks and event handlers,
// not a separately rendered demo. This harness does not stand in for DSH Desktop.
function harness(route,{allowBirth=false, locale='zh',sessionService=null,uiWorkspace=null}={}) {
  let state = [], effects = [], cleanups = [], cursor = 0, render, changed, pending;
  const regs = [];
  const reqs = [];
  const services = [];
  let sidebarLabel;
  let main;
  let zh;
  let registration;
  const listeners = new Map();
  const React = {
    Fragment: Symbol('fragment'), createElement(type, props, ...children) { return {type,props:props??{},children:children.flat(Infinity)}; },
    useState(initial) { const i=cursor++; if (!(i in state)) state[i]=typeof initial==='function'?initial():initial;
      return [state[i],(val)=>{const next=typeof val==='function'?val(state[i]):val; if(next!==state[i]) {state[i]=next;changed=true;}}]; },
    useRef(initial) { const i=cursor++; return state[i]??=( { current:initial } ); },
    useEffect(fn,deps) { const i=cursor++; const last=effects[i]; if(!last||deps.some((v,j)=>v!==last[j])) {effects[i]=deps;pending.push(()=>{cleanups[i]?.();cleanups[i]=fn();});} },
  };
  const setup=async()=>{
    globalThis.window={__ModuleLoader__:{load(s){registration=s;}},addEventListener(k,f){listeners.set(k,f);},removeEventListener(k){listeners.delete(k);}};
    globalThis.document={visibilityState:'visible',createElement(){return {dataset:{},remove(){}};},head:{append(){}},addEventListener(k,f){listeners.set(k,f);},removeEventListener(k){listeners.delete(k);}};
    globalThis.fetch=async(path,opts)=>{reqs.push(String(path));if(!allowBirth){assert.match(path,/^api\/dsh-memory\/character\/workspace(?:\?|$)/);assert.equal(opts.method??'GET','GET');}return route(new URL(path,'http://example.invalid/'),opts);};
    await import('../client.js?harness='+Math.random());
    const plugin=registration.factory(()=>React);
    plugin.apply({effect(f){ f(); },locale:{register(_ns,dict){zh=dict[locale];},bind(){return (k)=>zh[k]??k;}},
      get(service){services.push(service);return service==='sessions'?sessionService:service==='uiWorkspace'?uiWorkspace:null;},slots:{inject(_,f){f();},register(opts,fn){regs.push([opts,fn]);}}
    });
    sidebarLabel=regs.find(([o])=>o.name==='sidebar.panellist')[0].label();
    main=regs.find(([o])=>o.name==='main')[1];
    mount(main());
  };
  function mount(el) {
    cleanups.forEach(f=>f?.());state=[];effects=[];cleanups=[];
    render=()=>{cursor=0;pending=[];changed=false;const tree=el.type(el.props);pending.forEach(f=>f());return tree;};
  }
  async function settle() {let tree; for(let i=0;i<15;i++){tree=render();await new Promise(resolve=>setImmediate(resolve));if(!changed)return tree;}throw Error('render did not settle');}
  return {setup,mount,settle,reopen:()=>mount(main()),reqs,listeners,services, get sidebarLabel(){return sidebarLabel;}};
}
function nodes(t){return t&&typeof t==='object'?[t,...(t.children??[]).flat(Infinity).flatMap(nodes)]:[];}
function text(t){return t==null||typeof t==='boolean'?'':typeof t==='object'?(t.children??[]).flat(Infinity).map(text).join(' '):String(t);}
function button(t,label){const n=nodes(t).find(n=>n.type==='button' && (text(n).trim()===label||n.props['aria-label']===label));assert.ok(n,'missing control: '+label);return n;}
function ok(ws) {return {status:200,ok:true,text:async()=>JSON.stringify({ok:true,workspace:ws})};}
const allDays=Array.from({length:16},(_,n)=>'2026-12-'+String(20-n).padStart(2,'0'));
const ws=(url,version='accepted')=>{
  const before=url.searchParams.get('before'), limit=Number(url.searchParams.get('limit')??12);
  const filtered=allDays.filter(x=>!before||x<before);
  const days=filtered.slice(0,limit);
  const day=url.searchParams.get('day')??days[0];
  return {
    conversationState:'active',
    today:allDays[0],
    character:{name:'Test character',intro:'A verified introduction',emotion:'平静',focus:'Recorded focus',relationship:'自然形成的关系记录',
      values:['Honesty','Curiosity'],voiceGuides:['Speak naturally','Disagree gently'],
      personalityChanges:[{trait:'openness',day:allDays[0]}],
      interests:['Music'],opinions:[{topic:'Learning',position:'值得持续探索'}]},
    archive:{days:days.map(day=>({day,zone:'Asia/Shanghai',recordedAt:day+'T18:00:00Z'})),nextBefore:filtered.length>limit?days.at(-1):null},
    diary:day&&allDays.includes(day)?{day,zone:'Asia/Shanghai',recordedAt:day+'T18:00:00Z',backfilled:false,revision:'opaque-private-version',paragraphs:[version+' '+day],sources:[{id:'private-id-001',kind:'episode',title:'Earlier conversation'}]}:null,
    experiences:[{id:'event-1',day:allDays[0],title:'Verified shared moment',kind:'episode'}],
    growth:[{id:'event-2',day:allDays[0],kind:'interest_event',text:'Recorded interest'}],
  };
};
test('the existing slot opens at Now and archive navigation retains all older diaries and About timelines',async()=>{
  const h=harness(u=>ok(ws(u)));await h.setup();let t=await h.settle();
  assert.equal(h.sidebarLabel,'角色空间');assert.match(text(t),/Test character/);
  assert.equal(button(t,'此刻').props['aria-current'],'page');
  assert.deepEqual(nodes(t).filter(n=>n.type==='nav')[0].children.map(text),['此刻','日记','关于她']);
  assert.doesNotMatch(text(t),/accepted 2026|工作记忆|高级诊断|记忆管理|private-id-001/);
  assert.deepEqual(h.services,[],'an ordinary role visit does not even look up the session service');
  assert.equal(h.reqs.length,1);
  button(t,'日记').props.onClick();t=await h.settle();
  assert.match(text(t),/accepted 2026-12-20/);assert.equal(nodes(t).filter(e=>e.type==='h1').length,1);
  assert.doesNotMatch(text(t),/private-id-001|opaque-private-version|Git 账本|Host 候选队列/);
  assert.equal(h.reqs.length,2);
  button(t,'更早的日期').props.onClick(); t=await h.settle();
  assert.ok(h.reqs.some(p=>p.includes('before=2026-12-09')));assert.match(text(t),/accepted 2026-12-08/);
  button(t,'2026-12-05').props.onClick();t=await h.settle();assert.match(text(t),/accepted 2026-12-05/);assert.doesNotMatch(text(t),/accepted 2026-12-08/);
  button(t,'关于她').props.onClick();t=await h.settle();
  assert.equal(nodes(t).filter(n=>n.type==='nav').length,1,'About has no nested navigation');
  for(const title of ['关于她','我们的关系','我的性格','我在意的事'])assert.ok(nodes(t).some(n=>n.type==='h2'&&text(n)===title),title+' is a first-class About area');
  assert.match(text(t),/Speak naturally/);assert.match(text(t),/开放与探索/);
  assert.match(text(t),/关系 · 自然形成的关系记录/);
  assert.doesNotMatch(text(t),/共同经历|成长轨迹/);
  button(t,'此刻').props.onClick();t=await h.settle();
  assert.match(text(t),/今天的片段/);assert.match(text(t),/Verified shared moment/);
  assert.match(text(t),/此刻的她/);assert.match(text(t),/平静/);assert.match(text(t),/Recorded focus/);
  assert.doesNotMatch(text(t),/最近的日记|继续聊天/);
});
test('Now shows only fresh owner-projected state; untrusted session targets never become an action', async () => {
  let quiet=false;
  const h=harness(u=>{
    const data=ws(u);
    data.character={name:'小满',focus:quiet?null:'给蓝风铃配一条绳',emotion:quiet?null:'期待',firstWords:'初次见面。'};
    data.navigation={url:'/unverified/session/private-room',sessionId:'wrong-workspace-or-temporary'};
    if(quiet) {data.diary=null;data.archive={days:[],nextBefore:null};}
    return ok(data);
  });
  await h.setup();let panel=await h.settle();
  assert.match(text(panel),/给蓝风铃配一条绳/);assert.match(text(panel),/期待/);
  assert.match(text(panel),/此刻感受/,'the mood is shown as state metadata, not character speech');
  assert.doesNotMatch(text(panel),/accepted 2026|private-room|wrong-workspace|private-id-001/);
  assert.deepEqual(h.services,[]);assert.equal(nodes(panel).filter(n=>n.type==='a').length,0);
  assert.match(text(panel),/手动选择项目并不能隔离角色记忆/,'no unverified one-click chat target');
  button(panel,'日记').props.onClick();panel=await h.settle();
  button(panel,allDays[5]).props.onClick();panel=await h.settle();
  quiet=true;button(panel,'此刻').props.onClick();panel=await h.settle();
  assert.doesNotMatch(h.reqs.at(-1),/[?&](?:day|before)=/);
  assert.doesNotMatch(text(panel),/给蓝风铃配一条绳|期待|accepted 2026/);
  button(panel,'关于她').props.onClick();panel=await h.settle();
  assert.match(text(panel),/初始寄语/);assert.match(text(panel),/初次见面。/);
  assert.doesNotMatch(text(panel),/给蓝风铃配一条绳|期待|accepted 2026/);
});

test('native Workspace capability alone never opens an unbound or temporary conversation',async()=>{
  const calls=[];
  const native={
    openWorkspace:id=>calls.push(['openWorkspace',id]),
    openSession:id=>calls.push(['openSession',id]),
  };
  for (const uiWorkspace of [null,native]) {
    const h=harness(url=>{
      const data=ws(url);
      data.navigation={workspaceId:'11111111-2222-4333-8444-555555555555',
        sessionId:'temporary-session',isOwner:true,url:'/other-workspace'};
      return ok(data);
    },{uiWorkspace});
    await h.setup();let page=await h.settle();
    assert.match(text(page),/无法验证角色会话.*手动选择项目并不能隔离角色记忆/);
    assert.doesNotMatch(text(page),/11111111|temporary-session|other-workspace|和她说说话/);
    assert.deepEqual(h.services,[]);
    button(page,'日记').props.onClick();page=await h.settle();
    button(page,'此刻').props.onClick();page=await h.settle();
    assert.match(text(page),/无法验证角色会话/);
    assert.deepEqual(h.services,[]);
  }
  assert.deepEqual(calls,[]);
});

test('an empty day is quiet: a diary marker without a visible source is not promoted as a new entry',async()=>{
  let evidenced=false;
  const h=harness(u=>{const data=ws(u);data.character={name:'小满'};data.experiences=[];
    data.diary.sources=evidenced?[{id:'owner-visible',title:'Blue wind chime'}]:[{title:'Unresolved'}];
    return ok(data);});
  await h.setup();let p=await h.settle();assert.match(text(p),/今天还没有可展示的共同片段/);
  assert.doesNotMatch(text(p),/最近的日记|Unresolved|accepted 2026|生日|当下心情/);
  assert.ok(!nodes(p).some(n=>n.type==='button'&&text(n).startsWith('最近的日记')),'Now has no duplicate diary shortcut');
  evidenced=true;button(p,'刷新').props.onClick();p=await h.settle();
  button(p,'日记').props.onClick();p=await h.settle();
  assert.match(h.reqs.at(-1),/limit=12/);assert.match(text(p),/accepted 2026-12-20/);
});

test('About has exactly four content areas and no duplicate chat or diary entry points',async()=>{
  const h=harness(u=>ok(ws(u)));await h.setup();let p=await h.settle();
  button(p,'关于她').props.onClick();p=await h.settle();
  assert.equal(nodes(p).filter(n=>n.type==='nav').length,1);
  assert.deepEqual(nodes(p).filter(n=>n.type==='h2').map(text).slice(-4),['关于她','我们的关系','我的性格','我在意的事']);
  assert.doesNotMatch(text(p),/共同经历|成长轨迹|翻看日记|继续聊天/);
});

test('a legacy profile can still be completed from About without creating a second role',async()=>{
  let submitted=null;
  const reply=(body)=>({status:200,ok:true,text:async()=>JSON.stringify(body)});
  const h=harness((url,opts)=>{
    if(url.pathname.endsWith('/state'))return reply({ok:true,writeToken:'legacy-test-token'});
    if(opts.method==='POST'){submitted=JSON.parse(opts.body);return reply({ok:true});}
    const data=ws(url);data.character.name=submitted?.name??'旧角色';data.legacySetupAvailable=!submitted;
    data.character.firstWords='原来的出生寄语';return ok(data);
  },{allowBirth:true});
  await h.setup();let p=await h.settle();assert.doesNotMatch(text(p),/补全角色档案/);
  button(p,'关于她').props.onClick();p=await h.settle();button(p,'补全角色档案').props.onClick();p=await h.settle();
  const name=nodes(p).find(n=>n.type==='input'&&n.props.required);assert.equal(name.props.value,'旧角色');
  name.props.onChange({target:{value:'小满'}});p=await h.settle();
  await nodes(p).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});p=await h.settle();
  assert.equal(submitted.mode,'complete-legacy');assert.equal(submitted.name,'小满');
  assert.match(text(p),/小满/);
  button(p,'关于她').props.onClick();p=await h.settle();
  assert.match(text(p),/原来的出生寄语/);
  assert.deepEqual(h.services,[]);
});

test('paused, not yet activated and unknown host states never claim the role is listening', async () => {
  let state='paused';
  const h=harness(u=>{
    const data=ws(u);data.conversationState=state;data.activationAvailable=state==='needs-activation';
    data.character.focus='stale focus';return ok(data);
  });
  await h.setup();let panel=await h.settle();
  assert.match(text(panel),/角色交流已暂停/);assert.doesNotMatch(text(panel),/stale focus|试聊请使用测试资料/);
  state='needs-activation';button(panel,'刷新').props.onClick();panel=await h.settle();
  assert.ok(button(panel,'启用角色交流'));assert.doesNotMatch(text(panel),/stale focus|试聊请使用测试资料/);
  assert.match(text(panel),/手动选择项目不能隔离角色记忆/);
  state=undefined;button(panel,'刷新').props.onClick();panel=await h.settle();
  assert.match(text(panel),/无法确认角色交流状态/);assert.doesNotMatch(text(panel),/stale focus|试聊请使用测试资料/);
  assert.deepEqual(h.services,[]); // none of these states may probe other sessions
});

test('the inactive Now view keeps the role home without showing unverified updates or starting capture', async () => {
  const h=harness(u=>{
    const data=ws(u);
    data.conversationState='needs-activation';
    data.activationAvailable=true;
    data.character.focus='unverified activity';
    return ok(data);
  });
  await h.setup();
  const panel=await h.settle();
  const hero=nodes(panel).find(n=>n.props.className==='dm-wb-hero');
  assert.ok(hero,'inactive uses the same identity header as active');
  assert.ok(nodes(hero).some(n=>n.props.className==='dm-wb-hero-avatar'));
  assert.match(text(panel),/尚未启用角色交流/);
  assert.doesNotMatch(text(panel),/unverified activity|accepted 2026|private-id/);
  assert.match(text(panel),/手动选择项目不能隔离角色记忆/);
  assert.ok(button(panel,'启用角色交流'));
  assert.equal(h.reqs.length,1);
  assert.deepEqual(h.services,[]);
});

const reply=(body,status=200)=>({status,ok:status<400,text:async()=>JSON.stringify(body)});
function settingsPane(h,root) {
  const child=nodes(root).find(n=>typeof n.type==='function'&&n.type.name==='AutomaticMemorySettings');
  assert.ok(child,'the production settings panel is mounted separately from diagnostics');
  h.mount(child);
}
function switchControl(panel,label) {
  const row=nodes(panel).find(n=>n.type==='label'&&text(n).trim()===label);
  assert.ok(row,'missing setting: '+label);
  return nodes(row).find(n=>n.type==='input'&&n.props.type==='checkbox');
}

test('paused recovery reads only settings first, writes only the chosen switch after Save, and re-reads Now',async()=>{
  const operations=[];
  let settings={enabled:false,autoAccept:false,roleReflection:false,inferencePolicy:'local-only'};
  const h=harness((url,options)=>{
    const route=url.pathname.split('/').at(-1), method=options.method??'GET';
    const patch=options.body ? JSON.parse(options.body) : null;
    operations.push({route,method,patch});
    if(route==='workspace') {const data=ws(url);data.conversationState=settings.enabled?'active':'paused';return ok(data);}
    if(route==='state')return reply({ok:true,writeToken:'fixture-owner-write-token',memories:[{content:'Do not render ledger content'}]});
    if(route==='settings'&&method==='POST') {
      assert.equal(options.headers['x-dsh-memory-token'],'fixture-owner-write-token');
      settings={...settings,...patch};
    }
    return reply({ok:true,settings});
  },{allowBirth:true});
  await h.setup();let page=await h.settle();
  button(page,'查看自动记忆设置').props.onClick();settingsPane(h,await h.settle());
  page=await h.settle();
  assert.match(text(page),/不只影响这个角色/);assert.match(text(page),/模型步骤和费用/);
  assert.deepEqual(operations.map(x=>[x.method,x.route]),[['GET','workspace'],['GET','settings']]);
  assert.equal(button(page,'保存设置').props.disabled,true);
  const master=switchControl(page,'自动记忆总开关');
  assert.equal(master.props.checked,false);master.props.onChange({target:{checked:true}});
  page=await h.settle();
  assert.equal(operations.length,2,'changing a checkbox does not write until Save is chosen');
  assert.equal(button(page,'保存设置').props.disabled,false);
  const save=nodes(page).find(n=>n.type==='form').props.onSubmit;
  await Promise.all([save({preventDefault(){}}),save({preventDefault(){}})]);
  page=await h.settle();
  assert.match(text(page),/设置已保存/);
  assert.doesNotMatch(text(page),/Do not render ledger content|fixture-owner-write-token/);
  assert.deepEqual(operations.slice(2),[{route:'state',method:'GET',patch:null},
    {route:'settings',method:'POST',patch:{enabled:true}}]);
  assert.equal(settings.roleReflection,false);assert.equal(settings.inferencePolicy,'local-only');
  assert.deepEqual(h.services,[]);
  h.reopen();page=await h.settle();
  assert.doesNotMatch(text(page),/角色交流已暂停|查看自动记忆设置/);
  assert.match(text(page),/无法验证角色会话/);
  assert.equal(operations.at(-1).route,'workspace','active state re-enters from the role projection, not an optimistic setting');
});

test('settings read and ambiguous write failures are honest and recover only by re-reading',async()=>{
  let failRead=true, settings={enabled:false,autoAccept:true,roleReflection:true};
  const operations=[];
  const h=harness((url,options)=>{
    const route=url.pathname.split('/').at(-1), method=options.method??'GET';
    operations.push(method+' '+route);
    if(route==='workspace'){const data=ws(url);data.conversationState='paused';return ok(data);}
    if(route==='state')return reply({ok:true,writeToken:'private-fixture-token'});
    if(method==='POST'){
      settings={...settings,...JSON.parse(options.body)};
      return reply({ok:false,error:'synthetic-network-result-not-known'},503);
    }
    if(failRead)return reply({ok:false,error:'not-ready'},503);
    return reply({ok:true,settings});
  },{allowBirth:true});
  await h.setup();let page=await h.settle();
  button(page,'查看自动记忆设置').props.onClick();settingsPane(h,await h.settle());
  page=await h.settle();
  assert.match(text(page),/无法读取自动记忆设置/);
  assert.ok(!nodes(page).some(n=>n.type==='input'));
  failRead=false;
  button(page,'重试').props.onClick();page=await h.settle();
  assert.equal(switchControl(page,'自动记忆总开关').props.checked,false);
  switchControl(page,'自动记忆总开关').props.onChange({target:{checked:true}});page=await h.settle();
  await nodes(page).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});page=await h.settle();
  assert.match(text(page),/无法确认设置是否保存/);assert.doesNotMatch(text(page),/设置已保存/);
  assert.ok(!nodes(page).some(n=>n.type==='input'),'the UI must not promise either state after an unknown outcome');
  assert.equal(operations.filter(x=>x==='POST settings').length,1,'do not auto-retry a possibly-applied write');
  button(page,'重试').props.onClick();page=await h.settle();
  assert.equal(switchControl(page,'自动记忆总开关').props.checked,true);
  assert.equal(switchControl(page,'允许低风险候选自动写入（默认关闭）').props.checked,true);
  assert.equal(switchControl(page,'允许角色理解交流与延续话题').props.checked,true);
  assert.equal(operations.filter(x=>x==='POST settings').length,1);
});

test('management reaches the same automatic memory panel without opening diagnostic or session data',async()=>{
  const h=harness(url=>url.pathname.endsWith('/workspace')?ok(ws(url)):
    reply({ok:true,settings:{enabled:true,autoAccept:false}}),{allowBirth:true});
  await h.setup();let page=await h.settle();
  button(page,'管理').props.onClick();page=await h.settle();
  button(page,'自动记忆设置').props.onClick();settingsPane(h,await h.settle());
  page=await h.settle();
  assert.equal(switchControl(page,'允许角色理解交流与延续话题').props.checked,false,'omitted reflection is not an opt-in');
  assert.deepEqual(h.reqs.map(path=>path.split('?')[0]),['api/dsh-memory/character/workspace','api/dsh-memory/settings']);
  assert.deepEqual(h.services,[]);
});

test('paused recovery reaches the real settings handler over loopback and preserves other permissions', {timeout:10000}, async t=>{
  const dataDir=await mkdtemp(join(tmpdir(),'role-settings-http-'));
  t.after(()=>rm(dataDir,{recursive:true,force:true}));
  const before={enabled:false,inferencePolicy:'local-only',roleReflection:true,autoAccept:true};
  await writeSettings(dataDir,before);
  const requests=[];
  // Test the live socket, real token gate/settings writer and a fresh role
  // projection, not cold Git/L1/S3 initialization on this browser deadline.
  // Actual S3 pause/activation is exercised in character-host-adapter.test.
  const readRole=()=>({
    character:{name:'小满'},archive:{days:[],nextBefore:null},diary:null,experiences:[],growth:[],
    conversationState:app.settings().enabled?'active':'paused',
  });
  const app=createMemoryApp({dataDir,getCharacterWorkspaceReader:()=>readRole});
  let ledgerReads=0;
  app.service.state=async()=>{ledgerReads++;return {head:null,memories:[]};};
  const server=createServer((req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname;
    requests.push({method:req.method,path,authorized:req.headers[WRITE_TOKEN_HEADER]===app.writeToken});
    const route=app.routes[path];
    if (route) return route(req,res);
    res.writeHead(404);res.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const base='http://127.0.0.1:'+server.address().port;
    const rejected=await fetchLoopback(base+'/api/dsh-memory/settings',{
      method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({enabled:true}),
    });
    assert.equal(rejected.status,401);
    assert.equal((await rejected.json()).error,'unauthorized');
    assert.equal(loadSettings(dataDir).settings.enabled,false,'the actual settings writer requires the owner token');
    requests.length=0;
    const h=harness((url,options)=>fetchLoopback(base+url.pathname+url.search,options),{allowBirth:true});
    const find=async pattern=>{
      const deadline=performance.now()+5000;
      while(performance.now()<deadline){
        const page=await h.settle();
        if (pattern.test(text(page))) return page;
        await delay(20);
      }
      assert.fail('timed out waiting for '+pattern);
    };
    await h.setup();let page=await find(/角色交流已暂停/);
    assert.match(text(page),/小满/);
    button(page,'查看自动记忆设置').props.onClick();settingsPane(h,await h.settle());
    page=await find(/保存设置/);
    switchControl(page,'自动记忆总开关').props.onChange({target:{checked:true}});
    page=await h.settle();
    for(const [key,value] of Object.entries(before)) assert.equal(loadSettings(dataDir).settings[key],value);
    assert.deepEqual(requests.map(x=>x.path.split('/').at(-1)),['workspace','settings']);
    assert.equal(ledgerReads,0,'viewing/shaping the pending switch does not read L1');
    await nodes(page).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
    await find(/设置已保存/);
    const after=loadSettings(dataDir).settings;
    assert.equal(after.enabled,true);
    for(const key of ['inferencePolicy','roleReflection','autoAccept']) assert.equal(after[key],before[key]);
    assert.deepEqual(requests.map(({method,path})=>method+' '+path),
      ['GET /api/dsh-memory/character/workspace','GET /api/dsh-memory/settings',
        'GET /api/dsh-memory/state','POST /api/dsh-memory/settings']);
    assert.equal(requests.at(-1).authorized,true);
    assert.equal(ledgerReads,1,'explicit save goes through the existing owner-token path once');
    h.reopen();page=await find(/无法验证角色会话/);
    assert.match(text(page),/小满/);assert.doesNotMatch(text(page),/角色交流已暂停/);
    assert.deepEqual(h.services,[]);
  } finally {
    server.closeAllConnections?.();
    await new Promise(resolve=>server.close(resolve));
    await app.close();
  }
});

test('refresh failure removes identity and state, and retry shows the latest real projection', async () => {
  let fail=false,focus='first thought';
  const h=harness(u=>{if(fail)return {status:500,ok:false,text:async()=>'{"ok":false}'};
    const data=ws(u);data.character.focus=focus;return ok(data);});
  await h.setup();let p=await h.settle();assert.match(text(p),/first thought/);
  fail=true;button(p,'刷新').props.onClick();p=await h.settle();
  assert.match(text(p),/暂时无法读取角色资料/);assert.doesNotMatch(text(p),/Test character|first thought|试聊请使用测试资料/);
  fail=false;focus='second thought';button(p,'刷新').props.onClick();p=await h.settle();
  assert.match(text(p),/second thought/);assert.doesNotMatch(text(p),/first thought/);
});

test('the fallback and current navigation are localized in English too', async()=>{
  const h=harness(u=>ok(ws(u)),{locale:'en'});await h.setup();const p=await h.settle();
  assert.equal(h.sidebarLabel,'Character space');
  assert.equal(button(p,'Now').props['aria-current'],'page');
  assert.ok(button(p,'About'));assert.ok(button(p,'Manage'));
  assert.match(text(p),/choosing a project manually doesn’t isolate character memory/i);assert.doesNotMatch(text(p),/wb[A-Z]|approved|private-id-001/);
});

test('unavailable is not an empty diary or a made-up identity and management remains reachable',async()=>{
  const h=harness(()=>({status:503,ok:false,text:async()=>JSON.stringify({ok:false,error:'character-workspace-unavailable'})}));await h.setup();let t=await h.settle();
  assert.match(text(t),/角色资料尚未连接/);assert.doesNotMatch(text(t),/Moss|今天很安静/);
  button(t,'管理').props.onClick();t=await h.settle();assert.deepEqual(h.services,[]);
  button(t,'记忆管理').props.onClick();t=await h.settle();assert.ok(nodes(t).some(n=>typeof n.type==='function'&&n.props.area==='manage'));
  button(t,'管理').props.onClick();t=await h.settle();
  button(t,'高级诊断').props.onClick();t=await h.settle();assert.ok(nodes(t).some(n=>typeof n.type==='function'&&n.props.area==='advanced'));
});
test('even the legacy memory manager does not read unrelated chat history until explicitly requested',async()=>{
  let reads=0;
  const sessionService={async refresh(){reads++;},list:{getSnapshot:()=>({ids:[],byId:{}})}};
  const h=harness(u=>u.pathname.endsWith('/workspace')?ok(ws(u)):
    {status:503,ok:false,text:async()=>'{"ok":false}'},{allowBirth:true,sessionService});
  await h.setup();let p=await h.settle();
  button(p,'管理').props.onClick();p=await h.settle();button(p,'记忆管理').props.onClick();p=await h.settle();
  h.mount(nodes(p).find(n=>typeof n.type==='function'&&n.props.area==='manage'));p=await h.settle();
  assert.deepEqual(h.services,[]);assert.equal(reads,0);
  assert.match(text(p),/其他项目/);
  button(p,'读取本机今日会话').props.onClick();p=await h.settle();
  assert.deepEqual(h.services,['sessions']);assert.equal(reads,1);assert.match(text(p),/今天还没有可显示的交互/);
  button(p,'收起会话原文').props.onClick();p=await h.settle();
  assert.doesNotMatch(text(p),/今天还没有可显示的交互/);assert.equal(reads,1);
});

test('refresh refetches host-visible projection and discards prior content after withdrawal',async()=>{
  let active=true;const h=harness(u=>{const data=ws(u);if(!active){data.diary=null;data.archive.days=[];data.archive.nextBefore=null;data.experiences=[];data.growth=[];}return ok(data);});
  await h.setup();let t=await h.settle();button(t,'日记').props.onClick();t=await h.settle();assert.match(text(t),/accepted 2026/);active=false;
  button(t,'刷新').props.onClick();t=await h.settle();assert.doesNotMatch(text(t),/accepted 2026|Earlier conversation/);assert.match(text(t),/还没有可阅读的日记/);
});
test('a diary source drills down only when a fresh visible shared experience still exists',async()=>{
  let revoked=false;
  const h=harness(u=>{
    const data=ws(u);data.diary.sources=[{id:'event-1',kind:'observed',title:'Linked source'},{id:'receipt-internal',kind:'receipt',title:'Receipt only'}];
    if(revoked) data.experiences=[];
    return ok(data);
  });
  await h.setup();let t=await h.settle();button(t,'日记').props.onClick();t=await h.settle();
  assert.equal(nodes(t).filter(n=>n.type==='button'&&text(n)==='Receipt only').length,0);
  button(t,'Linked source').props.onClick();t=await h.settle();
  assert.equal(nodes(t).filter(n=>n.props['data-selected-source']==='true').length,1);
  assert.match(text(t),/Verified shared moment/);assert.doesNotMatch(text(t),/event-1|receipt-internal/);
  button(t,'日记').props.onClick();t=await h.settle();revoked=true;
  button(t,'Linked source').props.onClick();t=await h.settle();assert.doesNotMatch(text(t),/Verified shared moment/);
  assert.match(text(t),/这条经历已不可见/);
});
test('reports real read failures differently from empty history, never presents another day as the selected day',async()=>{
  const h=harness(u=>{const data=ws(u);if(u.searchParams.get('day'))data.diary.day=allDays[0];return ok(data);});
  await h.setup();let t=await h.settle();button(t,'日记').props.onClick();t=await h.settle();
  button(t,allDays[1]).props.onClick();t=await h.settle();
  assert.match(text(t),/暂时无法读取角色资料/);assert.doesNotMatch(text(t),/accepted 2026/);
  button(t,'返回角色空间').props.onClick();t=await h.settle();assert.equal(button(t,'此刻').props['aria-current'],'page');
});

test('a real S3 projection links an ordinary diary source without promoting it to the curated list', async t => {
  const { core } = await repository(t, { bornName: '小满' });
  const earlier = '2026-12-09', day = '2026-12-10';
  const write = day => core.reconcileDailyDiary('A', { day, now:day+'T12:00:00.000Z', timeZone:'UTC' });
  await add(core, 'Earlier afternoon sketch', {time:earlier+'T10:00:00.000Z'}, {}, {source_kind:'user_stated'});
  const source=await add(core, 'Blue wind chime', {time:day+'T09:00:00.000Z'}, {}, {source_kind:'user_stated'});
  await add(core, 'Speculative note', {time:day+'T10:00:00.000Z'}, {}, {source_kind:'inferred'});
  await add(core, 'Other workspace note', {workspaceId:'B',time:day+'T10:01:00.000Z'}, {}, {source_kind:'user_stated'});
  await write(earlier);
  await write(day);
  const read = d => core.readDiaryWorkbench({workspaceId:'A',routeView:'local', day:d, now:day+'T15:00:00.000Z'});
  const before=await read(day);
  const older=await read(earlier);
  let latest=before;

  const h=harness(u=>ok(u.searchParams.get('day')===earlier ? older : latest));
  await h.setup(); let panel=await h.settle();
  assert.match(text(panel),/小满/u);
  assert.doesNotMatch(text(panel),/Blue wind chime|Other workspace note/);
  button(panel,'日记').props.onClick();panel=await h.settle();
  assert.match(text(panel),/Blue wind chime/);
  assert.doesNotMatch(text(panel),/Other workspace note/);
  assert.ok(!nodes(panel).some(n=>n.type==='button' && text(n)==='Speculative note'));
  button(panel,'关于她').props.onClick();panel=await h.settle();
  assert.equal(nodes(panel).filter(n=>n.type==='nav').length,1);
  assert.doesNotMatch(text(panel),/Blue wind chime/,'About does not promote ordinary diary sources into the profile');
  button(panel,'日记').props.onClick(); panel=await h.settle();
  button(panel,'Blue wind chime').props.onClick(); panel=await h.settle();
  const selected=nodes(panel).find(n=>n.props['data-selected-source']==='true');
  assert.ok(selected, 'the existing experience view focuses the clicked real diary source');
  assert.match(text(selected),/Blue wind chime/);
  assert.ok(h.reqs.at(-1).includes('day='+day),'the fresh read is pinned to the diary that was clicked');

  button(panel,'日记').props.onClick(); panel=await h.settle();
  button(panel,earlier).props.onClick(); panel=await h.settle();
  assert.doesNotMatch(text(panel),/Blue wind chime/);
  button(panel,'Earlier afternoon sketch').props.onClick(); panel=await h.settle();
  assert.match(text(nodes(panel).find(n=>n.props['data-selected-source']==='true')),/Earlier afternoon sketch/);

  button(panel,'日记').props.onClick(); panel=await h.settle();
  button(panel,day).props.onClick(); panel=await h.settle();
  await control(core,'withdraw-chime',source,'retract',null,{time:day+'T13:00:00.000Z'});
  latest=await read(day);
  button(panel,'Blue wind chime').props.onClick(); panel=await h.settle();
  assert.doesNotMatch(text(panel),/Blue wind chime/);
  assert.match(text(panel),/这条经历已不可见/);
});

test('an archived diary can return directly to the latest fresh projection', async () => {
  let latest = 'initial';
  const h = harness(u => ok(ws(u, latest)));
  await h.setup();
  let panel = await h.settle();
  button(panel,'日记').props.onClick();panel=await h.settle();
  assert.match(text(panel), /initial 2026-12-20/);
  button(panel, '更早的日期').props.onClick();
  panel = await h.settle();
  button(panel, '2026-12-05').props.onClick();
  panel = await h.settle();
  assert.match(text(panel), /initial 2026-12-05/);

  latest = 'fresh';
  button(panel, '返回最新日记').props.onClick();
  panel = await h.settle();
  const url = new URL(h.reqs.at(-1), 'http://example.invalid/');
  assert.equal(url.searchParams.has('before'), false);
  assert.equal(url.searchParams.has('day'), false);
  assert.match(text(panel), /fresh 2026-12-20/);
  assert.doesNotMatch(text(panel), /initial 2026-12-05|返回最新日记/);
});

test('first use hides the empty tabs and opens Now after creation without silently changing settings',async()=>{
  let saved=null;
  const response=(body,status=200)=>({status,ok:status<400,text:async()=>JSON.stringify(body)});
  const h=harness((u,opts)=>{
    if(u.pathname.endsWith('/state'))return response({ok:true,writeToken:'synthetic-owner-token'});
    if(opts.method==='POST'){
      assert.equal(opts.headers['x-dsh-memory-token'],'synthetic-owner-token');
      saved=JSON.parse(opts.body);
      return response({ok:true,role:{name:saved.name}},201);
    }
    if(!saved)return ok({setup:{required:true}});
    const data=ws(u);data.character={name:saved.name,bornAt:'2026-12-10T00:00:00Z',firstWords:'你好，愿我们慢慢认识彼此。',relationship:'朋友'};return ok(data);
  },{allowBirth:true});
  await h.setup();let panel=await h.settle();
  assert.match(text(panel),/一个新的开始/);assert.equal(nodes(panel).filter(n=>n.type==='nav').length,0);
  button(panel,'开始创造').props.onClick();panel=await h.settle();
  const input=nodes(panel).find(n=>n.type==='input'&&n.props.required===true);
  assert.ok(input);input.props.onChange({target:{value:'小满'}});
  panel=await h.settle();
  const select=nodes(panel).filter(n=>n.type==='select');select[0].props.onChange({target:{value:'warm'}});
  panel=await h.settle();const form=nodes(panel).find(n=>n.type==='form');
  await form.props.onSubmit({preventDefault(){}});panel=await h.settle();
  assert.equal(saved.name,'小满');assert.equal(saved.preset,'warm');assert.match(text(panel),/小满/);
  assert.equal(button(panel,'此刻').props['aria-current'],'page');
  button(panel,'关于她').props.onClick();panel=await h.settle();
  assert.match(text(panel),/初始寄语/);assert.match(text(panel),/你好，愿我们慢慢认识彼此。/u);
  assert.equal(h.reqs.filter(p=>p.includes('/settings')).length,0);
});

test('returning to a pending area cannot resurrect the previous projection with the same coordinates',async()=>{
  let old=true, finishArchive, finishNow;
  const h=harness(u=>{
    if(old) {
      const data=ws(u);data.character.focus='old sensitive-looking synthetic interest';
      return ok(data);
    }
    return new Promise(resolve=>{
      if(u.searchParams.get('limit')==='1') finishNow=()=>resolve(ok(ws(u,'freshened')));
      else finishArchive=()=>resolve(ok(ws(u,'old sibling')));
    });
  });
  await h.setup();
  let t=await h.settle();assert.match(text(t),/old sensitive-looking synthetic interest/);
  old=false;
  button(t,'日记').props.onClick();t=await h.settle();assert.equal(typeof finishArchive,'function');
  button(t,'此刻').props.onClick();t=await h.settle();assert.equal(typeof finishNow,'function');
  assert.doesNotMatch(text(t),/old sensitive-looking synthetic interest/);
  finishArchive();t=await h.settle();assert.doesNotMatch(text(t),/old sibling|old sensitive-looking synthetic interest/);
  finishNow();t=await h.settle();assert.equal(button(t,'此刻').props['aria-current'],'page');
  assert.doesNotMatch(text(t),/old sensitive-looking synthetic interest/);
});

test('a delayed tab keeps the current character name and tabs but never carries previous private content',async()=>{
  let requests=0, releaseDiary, diarySignal, releaseAbout;
  const h=harness((u,opts)=>{
    const count=++requests;
    const response=ws(u);
    if(count===1){response.character.focus='old private focus';return ok(response);}
    if(count===2){diarySignal=opts.signal;return new Promise(resolve=>{releaseDiary=()=>resolve(ok({...response,character:{name:'obsolete'}}));});}
    return new Promise(resolve=>{releaseAbout=()=>resolve({status:403,ok:false,text:async()=>''});});
  });
  await h.setup();let page=await h.settle();
  assert.match(text(page),/old private focus/);
  button(page,'日记').props.onClick();page=await h.settle();
  assert.match(text(page),/Test character/);
  assert.doesNotMatch(text(page),/old private focus|A verified introduction|角色资料尚未连接/);
  assert.equal(button(page,'日记').props['aria-current'],'page');
  button(page,'关于她').props.onClick();page=await h.settle();
  assert.equal(diarySignal.aborted,true);
  assert.match(text(page),/Test character/);
  releaseDiary();page=await h.settle();assert.doesNotMatch(text(page),/obsolete|Earlier conversation/);
  releaseAbout();page=await h.settle();
  assert.match(text(page),/角色资料尚未连接/);
  assert.doesNotMatch(text(page),/Test character|A verified introduction|old private focus/);
});

test('hiding the panel clears the pending name and a late response cannot restore it',async()=>{
  let release, count=0;
  const h=harness((u)=>{
    const response=ws(u);
    if(++count===1)return ok(response);
    return new Promise(resolve=>{release=()=>resolve(ok({...response,character:{name:'new verified name'}}));});
  });
  await h.setup();let page=await h.settle();
  button(page,'日记').props.onClick();page=await h.settle();
  assert.match(text(page),/Test character/);
  const first=release;
  document.visibilityState='hidden';h.listeners.get('visibilitychange')();
  page=await h.settle();assert.doesNotMatch(text(page),/Test character/);
  first();page=await h.settle();assert.doesNotMatch(text(page),/new verified name/);
  document.visibilityState='visible';h.listeners.get('visibilitychange')();
  page=await h.settle();assert.doesNotMatch(text(page),/Test character|new verified name/);
  release();page=await h.settle();assert.match(text(page),/new verified name/);
});

test('working-memory retraction explains its scope before writing in Chinese and English', async () => {
  for (const c of [
    {locale:'zh',manage:'管理',memory:'记忆管理',retract:'撤回',confirm:'确认撤回',
      scope:/原聊天不会删除.*日记里独立记录的内容可能仍保留/u,success:/已撤回这条记忆/u},
    {locale:'en',manage:'Manage',memory:'Manage memories',retract:'Retract',confirm:'Confirm retraction',
      scope:/original chat stays.*independent diary entries may remain/iu,success:/This memory was retracted/iu},
  ]) {
    const writes=[];
    let retracted=false;
    const reply=body=>({status:200,ok:true,text:async()=>JSON.stringify({ok:true,...body})});
    const h=harness((url, opts)=>{
      if(url.pathname.endsWith('/workspace'))return ok(ws(url));
      if(url.pathname.endsWith('/state'))return reply({writeToken:'scope-test-token',head:'fixture',
        memories:[{id:'M-fixture',status:retracted?'retracted':'active',content:'Synthetic memory',
          last_change_id:'change-fixture'}]});
      if(opts.method==='POST'){
        writes.push({path:url.pathname,body:JSON.parse(opts.body)});
        retracted=true;
      }
      return reply({});
    },{allowBirth:true,locale:c.locale});
    await h.setup();let p=await h.settle();
    button(p,c.manage).props.onClick();p=await h.settle();
    button(p,c.memory).props.onClick();p=await h.settle();
    h.mount(nodes(p).find(n=>typeof n.type==='function'&&n.props.area==='manage'));p=await h.settle();
    assert.doesNotMatch(text(p),c.scope);
    button(p,c.retract).props.onClick();p=await h.settle();
    const confirm=button(p,c.confirm);
    const disclosure=nodes(p).find(n=>n.props?.id&&n.props.id===confirm.props['aria-describedby']);
    assert.ok(disclosure);
    assert.match(text(disclosure),c.scope);
    assert.equal(writes.length,0,'opening confirmation must not write');
    confirm.props.onClick();p=await h.settle();
    assert.deepEqual(writes,[{path:'/api/dsh-memory/retract',
      body:{memoryId:'M-fixture',expectedBaseChangeId:'change-fixture'}}]);
    assert.match(text(p),c.success);
  }
});
