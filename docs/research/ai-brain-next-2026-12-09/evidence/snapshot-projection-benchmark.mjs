// Non-production local performance experiment. No host, provider or network is created.
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const source = resolve(process.argv[2] ?? 'sources/draft');
const lab = await mkdtemp(join(tmpdir(), 's3-single-proj-'));
const moduleAt = async (where, path) => import(pathToFileURL(join(where,path)).href);
const sizes = [100, 1_000, 5_000], repetitions = 32;
const fixedAt = '2026-01-03T00:00:00.000Z';
const sampleView = { workspaceId: 'A', routeView: 'local', limit: 2 };
const reports = [];
const stats = values => {
  const s = [...values].sort((a,b)=>a-b);
  return Object.fromEntries([[.50,'p50_ms'],[.95,'p95_ms'],[.99,'p99_ms']]
    .map(([p,n])=>[n, Number(s[Math.ceil(s.length*p)-1].toFixed(4))]));
};
try {
  const stage = join(lab, 'prototype');
  await cp(source, stage, { recursive: true, filter: p => !p.includes('/docs/') && !p.includes('/.git/') });
  const corePath='packages/character-core/src/index.js';
  const patchPath=join(stage, corePath);
  const old=await readFile(patchPath,'utf8');
  const insertion='  async readVisibleDiaries(options = {}) {';
  assert.equal(old.split(insertion).length,2,'exact method anchor changed');
  const method=[
    '  async compileAndDiariesForBenchmark(query, options) {',
    '    const limit = Number.isInteger(options.limit) && options.limit > 0 ? Math.min(options.limit, 14) : 3;',
    '    return this.#project(options, result => {',
    '      const compiled = {',
    '        ...compileContext(result, query, { ...result.view, tokenMeter: options.tokenMeter }),',
    '        journal_seq: result.journal_revision,',
    '        journal_head_hash: result.journal_head_hash,',
    '        l1_sync_status: result.l1_sync_status,',
    '        l1_head: result.l1_head,',
    '      };',
    '      return { compiled, diaries: projectVisibleDiaries(result.events, result, limit) };',
    '    });',
    '  }',
    '',
  ].join('\n');
  await writeFile(patchPath,old.replace(insertion,method+insertion));

  const {CharacterCore: Base} = await moduleAt(source,corePath);
  const {CharacterCore: Variant} = await moduleAt(stage,corePath);
  const {CharacterStore,journalRow} = await moduleAt(source,'packages/character-core/src/store.js');
  const {validateTurn,validateCandidate,makeDraft} = await moduleAt(source,'packages/character-core/src/extractor-validator.js');
  const {turn,episode} = await moduleAt(source,'packages/character-core/fixtures/synthetic.js');

  for (const size of sizes) {
    const directory=join(lab,'events-'+size), store=new CharacterStore(directory);
    await store.initialize({bornName:'Synthetic role', bornAt:'2026-01-01T00:00:00.000Z'},()=>{});
    await store.withStore(async (cache,lock) => {
      const rows=[]; const {birth_hash: birth}=cache.root;
      for (let i=0;i<size;++i) {
        const text = 'Synthetic river workshop note '+i;
        const envelope=validateTurn(turn(text,{workspaceId:'A',time:fixedAt,session:'test-'+i}));
        const item=validateCandidate(episode(envelope,text,{significance_tier:2}),envelope,{owner:true});
        const meta={provider:'test', model:'offline-fixture',prompt_version:'bench@1',calibration_version:null};
        const draft=makeDraft(item,envelope,'owner:bench-'+i,fixedAt,meta);
        rows.push(journalRow(draft,i+1,rows.at(-1)?.hash??birth,birth));
      }
      await store.append(cache,lock,rows);
    });
    await store.close();

    const base=await Base.open(directory), variant=await Variant.open(directory);
    try {
      await base.writeDailyDiary('A','2026-01-03');
      const view={...sampleView, now:new Date().toISOString()};
      const query='river workshop';
      const serial=async()=>({compiled:await base.compile(query,view),diaries:await base.readVisibleDiaries(view)});
      const together=async()=>variant.compileAndDiariesForBenchmark(query,view);
      const expected=await serial(), measured=await together();
      assert.deepEqual(measured,expected);
      assert.ok(expected.diaries.length && expected.compiled.compiled_event_ids.length);
      for(let i=0;i<6;i++){await serial();await together();}
      const samples=[[],[]];const operations=[serial,together];
      for(let i=0;i<repetitions;i++){
        for(const j of (i%2===0?[0,1]:[1,0])){
          const start=performance.now();
          const read=await operations[j]();
          samples[j].push(performance.now()-start);
          assert.equal(read.compiled.journal_head_hash, expected.compiled.journal_head_hash);
        }
      }
      const a=stats(samples[0]), b=stats(samples[1]);
      reports.push({events:size,iterations_each:repetitions,serial:a,single_snapshot:b,
        p95_ratio:Number((a.p95_ms/b.p95_ms).toFixed(2)),outputs_deep_equal:true,compiled_context_estimated_tokens:expected.compiled.totalTokens,
        diary_days:expected.diaries.length, network_requests:0});
    } finally { await variant.close(); await base.close(); }
  }
  console.log(JSON.stringify({runtime:process.version,platform:process.platform,arch:process.arch,
    case:'warm local store, one known workspace, immutable during sample; both paths use real local store, locks and projections',
    not_measured:'DSH full request/model generation, concurrent write latency, production auth/traffic',reports},null,2));
} finally {await rm(lab,{recursive:true,force:true});}
