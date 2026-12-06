// E3b: does a small local embedding model close the paraphrase gap that lexical recall leaves?
// Synthetic corpus/queries from E3. The model runs locally (ONNX, CPU); nothing leaves the machine
// except the one-time model download from Hugging Face.
//
// Setup (outside the repo):  mkdir /tmp/e3b && cd /tmp/e3b && npm init -y &&
//                            npm install --ignore-scripts @huggingface/transformers@3
// Run: TRANSFORMERS=/tmp/e3b/node_modules/@huggingface/transformers/dist/transformers.node.mjs \
//      MODEL=Xenova/bge-small-zh-v1.5 node --no-warnings docs/research/council/experiments/A/e3b-embedding.mjs

import { selectMemories } from '../../../../../packages/dsh-memory/host/retrieval.js';
import { CORPUS } from './e3-corpus.mjs';
import { QUERIES } from './e3-queries.mjs';
import { filler } from './e3-recall.mjs';

const { pipeline, env } = await import(process.env.TRANSFORMERS ?? '@huggingface/transformers');
env.cacheDir = process.env.MODEL_CACHE ?? '/tmp/e3b/models';
const MODEL = process.env.MODEL ?? 'Xenova/bge-small-zh-v1.5';
const QUERY_PREFIX = MODEL.includes('e5') ? 'query: ' : MODEL.includes('bge') ? '为这个句子生成表示以用于检索相关文章：' : '';
const DOC_PREFIX = MODEL.includes('e5') ? 'passage: ' : '';

const NOW = new Date('2026-12-08T09:00:00.000Z');
const BUDGET = 800;
const LIMIT = 6;

const t0 = Date.now();
const extract = await pipeline('feature-extraction', MODEL, { dtype: process.env.DTYPE ?? 'q8' });
const loadMs = Date.now() - t0;
const embed = async texts => {
  const out = await extract(texts, { pooling: MODEL.includes('e5') ? 'mean' : 'cls', normalize: true });
  return out.tolist();
};
const cos = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

function budgeted(ranked) {
  const out = [];
  let used = 0;
  for (const m of ranked) {
    if (out.length >= LIMIT || used + m.content.length > BUDGET) continue;
    used += m.content.length;
    out.push(m);
  }
  return out;
}

async function run(memories, label) {
  const t1 = Date.now();
  const vecs = [];
  for (let i = 0; i < memories.length; i += 64) {
    vecs.push(...await embed(memories.slice(i, i + 64).map(m => DOC_PREFIX + m.content)));
  }
  const indexMs = Date.now() - t1;
  const t2 = Date.now();
  const qv = await embed(QUERIES.map(q => QUERY_PREFIX + q.text));
  const queryMs = (Date.now() - t2) / QUERIES.length;

  const rest = memories.map((m, i) => [m, vecs[i]]).filter(([m]) => m.kind !== 'profile' && m.type !== 'open_loop');
  const card = [...memories.filter(m => m.kind === 'profile'), ...memories.filter(m => m.type === 'open_loop')];
  const lexical = (pool, text) => selectMemories(pool, text, { now: NOW, limit: LIMIT, budget: BUDGET }).chosen.map(e => e.memory);

  const methods = {
    'E1 embedding top-k only': (q, v) => budgeted(memories.map((m, i) => [m, cos(v, vecs[i])]).sort((a, b) => b[1] - a[1]).map(x => x[0])),
    'E2 card+loops + embedding(rest)': (q, v) => [...card, ...budgeted(rest.map(([m, e]) => [m, cos(v, e)]).sort((a, b) => b[1] - a[1]).map(x => x[0]))],
    'E3 card+loops + RRF(lexical, embedding)': (q, v) => {
      const lex = lexical(rest.map(([m]) => m), q.text);
      const emb = rest.map(([m, e]) => [m, cos(v, e)]).sort((a, b) => b[1] - a[1]).slice(0, 20).map(x => x[0]);
      const score = new Map();
      lex.forEach((m, r) => score.set(m, (score.get(m) ?? 0) + 1 / (60 + r)));
      emb.forEach((m, r) => score.set(m, (score.get(m) ?? 0) + 1 / (60 + r)));
      return [...card, ...budgeted([...score.entries()].sort((a, b) => b[1] - a[1]).map(x => x[0]))];
    },
  };
  const rows = [];
  for (const [name, fn] of Object.entries(methods)) {
    const byType = {};
    const misses = [];
    QUERIES.forEach((q, i) => {
      const ids = new Set(fn(q, qv[i]).map(m => m.id));
      const ok = q.need.every(id => ids.has(id));
      const t = (byType[q.type] ??= { ok: 0, n: 0 });
      t.n += 1;
      if (ok) t.ok += 1; else misses.push(q.text);
    });
    rows.push({ corpus: label, method: name, lexical: `${byType.lexical.ok}/20`, paraphrase: `${byType.paraphrase.ok}/20`,
      implicit: `${byType.implicit.ok}/20`, overall: `${Object.values(byType).reduce((a, t) => a + t.ok, 0)}/60`,
      ...(label.endsWith('+0') ? { misses: misses.join(' | ') } : {}) });
  }
  return { rows, indexMs, queryMs };
}

const report = { model: MODEL, dtype: process.env.DTYPE ?? 'q8', loadMs, runs: [] };
for (const f of [0, 1500]) {
  const r = await run([...CORPUS, ...filler(f)], `${CORPUS.length}+${f}`);
  report.runs.push({ corpus: `${CORPUS.length}+${f}`, indexMs: r.indexMs, queryMsAvg: +r.queryMs.toFixed(1) });
  console.table(r.rows.map(({ misses, ...x }) => x));
  for (const row of r.rows) if (row.misses) console.log(`misses ${row.method}: ${row.misses}`);
}
console.log(JSON.stringify(report));
