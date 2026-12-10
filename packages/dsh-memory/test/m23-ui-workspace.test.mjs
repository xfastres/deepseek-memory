import test from 'node:test';
import assert from 'node:assert/strict';
import { add, control, repository } from '../../character-core/fixtures/synthetic.js';

// Executes the real plugin factory, main slot, hook callbacks and event handlers,
// not a separately rendered demo. This harness does not stand in for DSH Desktop.
function harness(route,{allowBirth=false}={}) {
  let state = [], effects = [], cleanups = [], cursor = 0, render, changed, pending;
  const regs = [];
  const reqs = [];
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
    plugin.apply({effect(f){ f(); },locale:{register(_ns,dict){zh=dict.zh;},bind(){return (k)=>zh[k]??k;}},
      get(){return null;},slots:{inject(_,f){f();},register(opts,fn){regs.push([opts,fn]);}}
    });
    const el=regs.find(([o])=>o.name==='main')[1]();
    render=()=>{cursor=0;pending=[];changed=false; const tree=el.type(el.props);pending.forEach(f=>f());return tree;};
  };
  async function settle() {let tree; for(let i=0;i<15;i++){tree=render();await new Promise(resolve=>setImmediate(resolve));if(!changed)return tree;}throw Error('render did not settle');}
  return {setup,settle,reqs,listeners};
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
    character:{name:'Test character',intro:'A verified introduction',emotion:null,focus:null},
    archive:{days:days.map(day=>({day,zone:'Asia/Shanghai',recordedAt:day+'T18:00:00Z'})),nextBefore:filtered.length>limit?days.at(-1):null},
    diary:day&&allDays.includes(day)?{day,zone:'Asia/Shanghai',recordedAt:day+'T18:00:00Z',backfilled:false,revision:'opaque-private-version',paragraphs:[version+' '+day],sources:[{id:'private-id-001',kind:'episode',title:'Earlier conversation'}]}:null,
    experiences:[{id:'event-1',day:allDays[0],title:'Verified shared moment',kind:'episode'}],
    growth:[{id:'event-2',day:allDays[0],kind:'interest_event',text:'Recorded interest'}],
  };
};
test('existing Memory slot opens directly at diary, reaches dates outside first 14, source IDs never become overview copy',async()=>{
  const h=harness(u=>ok(ws(u)));await h.setup();let t=await h.settle();
  assert.match(text(t),/Test character/);assert.match(text(t),/accepted 2026-12-20/);assert.equal(nodes(t).filter(e=>e.type==='h1').length,1);
  assert.doesNotMatch(text(t),/private-id-001|opaque-private-version|Git 账本|Host 候选队列/);
  assert.equal(h.reqs.length,1);
  button(t,'更早的日期').props.onClick(); t=await h.settle();
  assert.ok(h.reqs.some(p=>p.includes('before=2026-12-09')));assert.match(text(t),/accepted 2026-12-08/);
  button(t,'2026-12-05').props.onClick();t=await h.settle();assert.match(text(t),/accepted 2026-12-05/);assert.doesNotMatch(text(t),/accepted 2026-12-08/);
  button(t,'共同经历').props.onClick();t=await h.settle();assert.match(text(t),/Verified shared moment/);assert.doesNotMatch(text(t),/accepted 2026/);
  button(t,'成长轨迹').props.onClick();t=await h.settle();assert.match(text(t),/Recorded interest/);
});
test('unavailable is not an empty diary or a made-up identity and management remains reachable',async()=>{
  const h=harness(()=>({status:503,ok:false,text:async()=>JSON.stringify({ok:false,error:'character-workspace-unavailable'})}));await h.setup();let t=await h.settle();
  assert.match(text(t),/角色资料尚未连接/);assert.doesNotMatch(text(t),/Moss|今天很安静/);
  button(t,'记忆管理').props.onClick();t=await h.settle();assert.ok(nodes(t).some(n=>typeof n.type==='function'&&n.props.area==='manage'));
  button(t,'高级诊断').props.onClick();t=await h.settle();assert.ok(nodes(t).some(n=>typeof n.type==='function'&&n.props.area==='advanced'));
});
test('refresh refetches host-visible projection and discards prior content after withdrawal',async()=>{
  let active=true;const h=harness(u=>{const data=ws(u);if(!active){data.diary=null;data.archive.days=[];data.archive.nextBefore=null;data.experiences=[];data.growth=[];}return ok(data);});
  await h.setup();let t=await h.settle();assert.match(text(t),/accepted 2026/);active=false;
  button(t,'刷新').props.onClick();t=await h.settle();assert.doesNotMatch(text(t),/accepted 2026|Earlier conversation/);assert.match(text(t),/还没有可阅读的日记/);
});
test('a diary source drills down only when a fresh visible shared experience still exists',async()=>{
  let revoked=false;
  const h=harness(u=>{
    const data=ws(u);data.diary.sources=[{id:'event-1',kind:'observed',title:'Linked source'},{id:'receipt-internal',kind:'receipt',title:'Receipt only'}];
    if(revoked) data.experiences=[];
    return ok(data);
  });
  await h.setup();let t=await h.settle();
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
  await h.setup();let t=await h.settle();
  button(t,allDays[1]).props.onClick();t=await h.settle();
  assert.match(text(t),/暂时无法读取角色资料/);assert.doesNotMatch(text(t),/accepted 2026/);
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
  assert.match(text(panel),/Blue wind chime/);
  assert.doesNotMatch(text(panel),/Other workspace note/);
  assert.ok(!nodes(panel).some(n=>n.type==='button' && text(n)==='Speculative note'));
  button(panel,'共同经历').props.onClick(); panel=await h.settle();
  assert.doesNotMatch(text(panel),/Blue wind chime/,'the tab alone does not promote routine entries');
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

test('first use presents a role creation form and navigates to the saved character profile',async()=>{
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
  assert.match(text(panel),/一个新的开始/);
  button(panel,'开始创造').props.onClick();panel=await h.settle();
  const input=nodes(panel).find(n=>n.type==='input'&&n.props.required===true);
  assert.ok(input);input.props.onChange({target:{value:'小满'}});
  panel=await h.settle();
  const select=nodes(panel).filter(n=>n.type==='select');select[0].props.onChange({target:{value:'warm'}});
  panel=await h.settle();const form=nodes(panel).find(n=>n.type==='form');
  await form.props.onSubmit({preventDefault(){}});panel=await h.settle();
  assert.equal(saved.name,'小满');assert.equal(saved.preset,'warm');assert.match(text(panel),/小满/);
  assert.match(text(panel),/出生寄语/);assert.match(text(panel),/现在可以返回聊天/);
});
