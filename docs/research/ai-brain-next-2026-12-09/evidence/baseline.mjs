// Usage: node baseline.mjs PATH_TO_REPOSITORY_ROOT (Node 24; no install or model).
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {platform,arch} from 'node:os';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const self=fileURLToPath(import.meta.url);
const repo=resolve(process.argv[2]||'.'), cli=join(repo,'packages/character-core/bin/character-cli.mjs');
const marker='铜梨七号', treatment='我们把蓝瓷铃挂到了窗边，约定给它取名铜梨七号。', control='我们把绿纸船放到了橱柜，约定给它取名石杏三号。';
const cases={identicalCue:'蓝瓷铃',sharedParaphrase:'之前那个会响的小玩意叫什么？',generic:'我们上次一起做了什么？',neutral:'今天午餐吃什么？'};
const dir=process.argv[4];
if(process.argv[3]==='--inspect'){
  const {CharacterCore}=await import(pathToFileURL(join(repo,'packages/character-core/src/index.js')));
  const c=await CharacterCore.open(dir);
  try {
    const identity=(await c.identity()).character_id,view={workspaceId:'synthetic-cli',routeView:'local'};
    const queries={};
    for(const [name,q] of Object.entries(cases)){
      const r=await c.recall(q,view), compiled=await c.compile(q,view);
      queries[name]={query:q,hits:r.length,recalledMarker:r.some(x=>x.summary.includes(marker)),compiledMarker:compiled.xml.includes(marker), evidenceInPrompt:compiled.compiled_event_ids.length,matchedSummaries:r.map(x=>x.summary)};
    }
    const state=await c.state(view);
    console.log(JSON.stringify({identity,queries,activeEmotions:state.active_emotions.length,interests:state.interests.length,relationshipNotes:state.relationship.narrative.length}));
  } finally {await c.close();}
}else{
 const manifest=[["packages/character-core/bin/character-cli.mjs","94bf78a9e4b85be6546ce2a61d630259a67fd797"],["packages/character-core/fixtures/synthetic.js","95b88fb1cf3b943ce634775d09ba45763f650d48"],["packages/character-core/package.json","96fe3bb629c128d0c32cfbdf794fe62a03789f9b"],["packages/character-core/reading/astronomy.txt","0bbc107a36e865576543063357858ced1529c35d"],["packages/character-core/reading/sqlite.txt","7644eb1077568d5c33b83e796bd8a7f1cb0c7c7e"],["packages/character-core/src/context-compiler.js","2f959e5ebd5c8446729638541d875ead9bcd4543"],["packages/character-core/src/extractor-validator.js","d7e5e6fe2ffa0a11d8e69e42ae3d6fe5fe2b30c6"],["packages/character-core/src/index.js","75e79bbb64c26d132ee5eb65d5eb47c785c32cc8"],["packages/character-core/src/l1-sync.js","7995307424d910d2c7a67460556b7dc923e2beb1"],["packages/character-core/src/projection.js","e5a5a9d8aa148b0881aaf581803d85af411c831a"],["packages/character-core/src/rules.js","682021621de688535940007e3dc347bc6a3a5d26"],["packages/character-core/src/sandbox-activities.js","4e4ee31d9c4a451dccd03a363642e80cf2234df3"],["packages/character-core/src/store.js","e0d21266cfdb555e8c3d6bd12bb7bf922d403af0"],["packages/memory-engine/package.json","5efb1bb6122c1277a5fd18c97a78928732ab1d5e"],["packages/memory-engine/src/security.js","d5cf68335a25a5c5e866ea8094ea0ef6a2bac3b3"],["packages/provider-git-ledger/package.json","e545a5d6de92b707e87ca05ae507deb1c7edf3a6"],["packages/provider-git-ledger/src/atomic-file.js","eab574a669d5e8c574264ef5e4492280ff006d2b"],["packages/provider-git-ledger/src/lock.js","d8667138e032c5d848e7b8321d9823cb27025831"]];
 for(const [name,hash] of manifest){const b=readFileSync(join(repo,name));assert.equal(createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex'),hash,name+' differs from pinned main');}
 const target=mkdtempSync(join(dirname(self),'synthetic-round-'));const commands=[];
 function run(args,input){const p=spawnSync(process.execPath,args,{env:{LANG:'C.UTF-8',TZ:'UTC'},input,encoding:'utf8',timeout:30000});assert.ifError(p.error);assert.equal(p.status,0,p.stderr);commands.push({pid:p.pid,exit:p.status});return p.stdout.trim();}
 try {
 const rows={};
 for(const [arm,seed] of Object.entries({treatment,control})){
 const place=join(target,arm);
 const seedOutput=run([cli,place],seed+'\n/quit\n');
 const first=JSON.parse(run([self,repo,'--inspect',place]));
 const reopened=JSON.parse(run([self,repo,'--inspect',place]));
 assert.equal(first.identity,reopened.identity);assert.deepEqual(first.queries,reopened.queries);
 const reply=run([cli,place],'你还记得蓝瓷铃的名字吗？\n/quit\n').split('\n').at(-1);
 rows[arm]={seed,seedReply:seedOutput.split('\n').at(-1),...reopened,identityStableAcrossProcesses:true,reply};
 }
 assert.equal(rows.treatment.queries.identicalCue.recalledMarker,true);
 assert.equal(rows.treatment.queries.identicalCue.compiledMarker,true);
 assert.equal(rows.control.queries.identicalCue.compiledMarker,false);
 assert.notEqual(rows.treatment.identity,rows.control.identity);
 console.log(JSON.stringify({source:'09c5472a9ccadf11c203a9725565f1979730ef8a',verifiedSourceBlobs:manifest.length,node:process.version,platform:platform()+'/'+arch(),timeUTC:new Date().toISOString(),mechanism:'repository synthetic CLI / FakeProvider; real filesystem; new OS processes; no actual model or host',commands,rows,comparison:{sameFixedReply:rows.treatment.reply===rows.control.reply,markerInTreatmentReply:rows.treatment.reply.includes(marker),markerInControlReply:rows.control.reply.includes(marker)}},null,2));
 } finally{rmSync(target,{recursive:true,force:true});}
}

