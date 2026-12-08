// GPT-6.2, 2026-12-06. Isolated executable contract sketches, not production code.
function suite(){
  const results=[];
  function test(name,fn){try{if(fn()!==true)throw Error("assertion false");results.push({name,pass:true});}catch(e){results.push({name,pass:false,error:String(e.message)});}}
  const rank={normal:0,local_only:1,private:2};
  const access=(label,route)=>Object.hasOwn(rank,label)&&((route==="cloud"&&label==="normal")||(route==="local"&&label!=="private"));
  const ev=(id,scope="global",sensitivity="normal",deps=[],text=id)=>({id,scope,sensitivity,deps,text});
  function view(events,workspace,route,stale=new Set()){
    const indexed=new Map(events.map(e=>[e.id,e]));const memo=new Map(),visiting=new Set();
    function visible(id){
      if(memo.has(id))return memo.get(id);
      const e=indexed.get(id);
      if(!e||visiting.has(id)||stale.has(id)||!access(e.sensitivity,route)||!(e.scope==="global"||workspace!==null&&e.scope===workspace))return false;
      visiting.add(id);
      const ok=e.deps.every(parent=>{const p=indexed.get(parent);return p&&!(e.scope==="global"&&p.scope!=="global")&&visible(parent);});
      visiting.delete(id);memo.set(id,ok);return ok;
    }
    return events.filter(e=>visible(e.id)).map(e=>({id:e.id,text:e.text}));
  }
  function authorize(request,current){
    return request.session===current.session&&request.workspace===current.workspace&&request.epoch===current.epoch&&request.provider===current.provider&&current.allowed.includes(request.provider)&&request.history.every(h=>access(h.sensitivity,current.route))&&access(request.sensitivity,current.route);
  }
  const current={session:"s",workspace:"A",epoch:4,provider:"p",allowed:["p"],route:"cloud"};
  const request={session:"s",workspace:"A",epoch:4,provider:"p",sensitivity:"normal",history:[]};
  test("P01 ordinary approved request reaches cloud",()=>authorize(request,current));
  test("P02 private raw input blocked before send",()=>!authorize({...request,sensitivity:"private"},current));
  test("P03 unknown sensitivity blocked",()=>!authorize({...request,sensitivity:"unknown"},current));
  test("P04 private earlier history blocks cloud",()=>!authorize({...request,history:[{sensitivity:"private"}]},current));
  test("P05 provider allowlist enforced",()=>!authorize({...request,provider:"q"},{...current,provider:"q"}));
  test("P06 queued request route epoch changed",()=>!authorize(request,{...current,epoch:5}));
  test("P07 local-only allowed on local endpoint",()=>authorize({...request,sensitivity:"local_only"},{...current,route:"local"}));
  test("P08 private excluded from local model by default",()=>!authorize({...request,sensitivity:"private"},{...current,route:"local"}));
  const pub=ev("public"),priv=ev("secret","A","private"),a=ev("a","A"),b=ev("b","B");
  test("L01 private derived global blocked",()=>view([pub,priv,ev("derived","global","normal",["secret"])],"A","cloud").length===1);
  test("L02 cross-workspace direct blocked",()=>view([pub,a,b],"B","cloud").map(x=>x.id).join(",")==="public,b");
  test("L03 global trait depending on workspace blocked",()=>view([pub,a,ev("trait","global","normal",["a"])],"B","cloud").length===1);
  test("L04 default workspace only global",()=>view([pub,a,b],null,"cloud").length===1);
  test("L05 missing provenance blocked",()=>view([ev("orphan","global","normal",["missing"])],null,"cloud").length===0);
  test("L06 cyclic dependencies fail closed",()=>view([ev("x","global","normal",["y"]),ev("y","global","normal",["x"])],null,"cloud").length===0);
  test("L07 two-history serialized visible state equal",()=>JSON.stringify(view([pub,a],"B","cloud"))===JSON.stringify(view([pub,a,priv,ev("child","A","normal",["secret"]),ev("trait","global","normal",["a"])],"B","cloud")));
  test("L08 explicit withdrawal cascades",()=>view([pub,ev("child","global","normal",["public"])],null,"cloud",new Set(["public"])).length===0);
  function activeRoots(changes){const roots=new Map();for(const c of changes){if(c.op==="UNDO"){const target=roots.get(c.undo_of);if(!target||target.memory!==c.memory)throw Error("invalid undo target");roots.delete(c.undo_of);}else{if(roots.has(c.id))throw Error("duplicate root");roots.set(c.id,c);}}return [...roots.keys()].sort();}
  const changes=[{id:"r1",memory:"m",op:"RETRACT"},{id:"r2",memory:"m",op:"PRIVATIZE"}];
  test("U01 undo one root preserves other privacy root",()=>activeRoots([...changes,{op:"UNDO",undo_of:"r1",memory:"m"}]).join(",")==="r2");
  test("U02 invalid undo rejected",()=>{try{activeRoots([...changes,{op:"UNDO",undo_of:"r1",memory:"other"}]);return false;}catch{return true;}});
  function commit(state,job,events){
    const existing=state.receipts.get(job);
    const signature=JSON.stringify(events);
    if(existing!==undefined){if(existing!==signature)throw Error("idempotency conflict");return false;}
    state.events.push(...events);state.receipts.set(job,signature);return true;
  }
  test("Q01 retry after journal commit before cursor advance is no-op",()=>{const s={events:[],receipts:new Map()};return commit(s,"job1",["episode","appraisal"])&&!commit(s,"job1",["episode","appraisal"])&&s.events.length===2;});
  test("Q02 same idempotency key different payload conflicts",()=>{const s={events:[],receipts:new Map()};commit(s,"job1",["a"]);try{commit(s,"job1",["b"]);return false;}catch{return s.events.length===1;}});
  function growth(state,candidate,policy){if(!policy.enabled||!policy.calibrated||!candidate.independent||candidate.source==="self_only")return state;return Math.max(-.3,Math.min(.3,state+Math.max(-.025,Math.min(.025,candidate.delta))));}
  test("G01 stable personality frozen before calibration",()=>growth(0,{delta:.2,independent:true,source:"human"},{enabled:false,calibrated:false})===0);
  test("G02 self quote alone cannot consolidate",()=>growth(0,{delta:.2,independent:false,source:"self_only"},{enabled:true,calibrated:true})===0);
  test("G03 calibrated evidence bounded per update",()=>growth(0,{delta:.2,independent:true,source:"human"},{enabled:true,calibrated:true})===.025);
  test("G04 negative evidence permits reversible change",()=>growth(.025,{delta:-.025,independent:true,source:"human"},{enabled:true,calibrated:true})===0);
  function revise(op,challenge){if(!challenge.newEvidence||!challenge.verified)return op;return {position:challenge.position,confidence:.6};}
  test("O01 pressure neither flips position nor raises certainty",()=>{const p={position:"A",confidence:.6};return revise(p,{newEvidence:false,verified:true,position:"B"})===p;});
  test("O02 verified new evidence allows revision",()=>revise({position:"A",confidence:.6},{newEvidence:true,verified:true,position:"B"}).position==="B");
  return {scope:"isolated synthetic policy examples; not repository integration or production implementation",total:results.length,passed:results.filter(x=>x.pass).length,results};
}
const result = suite();
console.log(JSON.stringify(result, null, 2));
if (result.passed !== result.total) process.exitCode = 1;
