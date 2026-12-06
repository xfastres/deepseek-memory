// E3: does the memory a good answer needs actually reach the prompt?
// Retrieval-level only: no model is called, so this measures the ceiling a model could reach,
// not answer quality. Synthetic corpus and queries; production selectMemories() imported read-only.
//
// Run: node docs/research/council/experiments/A/e3-recall.mjs [--json]

import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { selectMemories } from '../../../../../packages/dsh-memory/host/retrieval.js';
import { CORPUS } from './e3-corpus.mjs';
import { QUERIES } from './e3-queries.mjs';

const NOW = new Date('2026-12-08T09:00:00.000Z');
const BUDGET = 800;          // production DEFAULT_BUDGET (chars) for the injected block
const LIMIT = 6;             // production injection DEFAULT_LIMIT

// DeepSeek's published rough ratio: ~0.6 token per CJK char, ~0.3 per other char.
export function estTokens(text) {
  let t = 0;
  for (const ch of text) t += /[\u3400-\u9fff\uff00-\uffef\u3000-\u303f]/u.test(ch) ? 0.6 : 0.3;
  return Math.round(t);
}

// ---------- deterministic filler (distractors) ----------
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const TOPICS = ['咖啡店', '地铁', '天气', '电影', '跑步', '加班', '会议', '代码', '游戏', '音乐', '书', '旅行', '同事', '孩子', '学校',
  '体检', '牛肉面', '数据库', '发版', '周末', '公园', '快递', '手机', '电脑', '健身房', '火锅', '雨天', '考试', '老师', '邻居'];
const EPISODE_T = ['用户{d}提到{a}的事，觉得还行', '用户{d}和朋友聊了{a}', '用户{d}抱怨{a}太麻烦', '用户{d}说最近{a}有点多', '用户{d}问过关于{a}的问题'];
const PROFILE_T = ['用户不太喜欢{a}', '用户比较在意{a}', '用户偶尔会去{a}附近', '用户觉得{a}很重要'];
export function filler(count, seed = 7) {
  const r = rng(seed);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const a = TOPICS[Math.floor(r() * TOPICS.length)];
    const profile = r() < 0.15;
    const tpl = profile ? PROFILE_T[Math.floor(r() * PROFILE_T.length)] : EPISODE_T[Math.floor(r() * EPISODE_T.length)];
    const d = `${1 + Math.floor(r() * 11)}月${1 + Math.floor(r() * 28)}日`;
    const id = `F${String(i).padStart(4, '0')}`;
    out.push({ id, memory_id: id, kind: profile ? 'profile' : 'episode', type: profile ? 'preference' : 'event',
      content: tpl.replace('{a}', a).replace('{d}', d), status: 'active', scope: 'global', tier: 'detail',
      importance: 3, confidence: 0.9, accepted_at: '2026-10-01T00:00:00.000Z', updated_at: '2026-10-01T00:00:00.000Z',
      last_change_id: 'MC-' + id, tags: [], entities: [] });
  }
  return out;
}

// ---------- methods ----------
const render = list => list.map(x => '- ' + x.content).join('\n');

function lexicalCurrent(memories, query, budget = BUDGET) {
  const sel = selectMemories(memories, query, { now: NOW, limit: LIMIT, budget });
  return sel.chosen.map(e => e.memory);
}

function buildFts(memories) {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE VIRTUAL TABLE m USING fts5(id UNINDEXED, content, tokenize='trigram')");
  const ins = db.prepare('INSERT INTO m (id, content) VALUES (?, ?)');
  for (const x of memories) ins.run(x.id, x.content);
  const byId = new Map(memories.map(x => [x.id, x]));
  const stmt = db.prepare('SELECT id, bm25(m) AS s FROM m WHERE m MATCH ? ORDER BY s LIMIT 50');
  return {
    search(query, budget = BUDGET) {
      const grams = new Set();
      const lower = query.toLowerCase();
      for (const w of lower.match(/[a-z0-9][a-z0-9._-]{2,}/gu) ?? []) grams.add(w);
      for (const run of lower.replace(/[^\u3400-\u9fff]+/gu, ' ').split(' ')) {
        for (let i = 0; i + 2 < run.length + 0; i += 1) if (run.length >= 3) grams.add(run.slice(i, i + 3));
      }
      const terms = [...grams].filter(g => [...g].length >= 3).map(g => '"' + g.replace(/"/g, '""') + '"');
      if (!terms.length) return [];
      const rows = stmt.all(terms.join(' OR '));
      const out = [];
      let used = 0;
      for (const row of rows) {
        const mem = byId.get(row.id);
        if (out.length >= LIMIT || used + mem.content.length > budget) continue;
        used += mem.content.length;
        out.push(mem);
      }
      return out;
    },
    close() { db.close(); },
  };
}

// A fairer FTS5 variant for CJK: pre-segment into latin words + CJK bigrams, index with
// unicode61, rank with BM25. Same budget/limit as the others.
function segment(text) {
  const lower = String(text).toLowerCase();
  const parts = [...(lower.match(/[a-z0-9]+/gu) ?? [])];
  for (const run of lower.replace(/[^\u3400-\u9fff]+/gu, ' ').split(' ')) {
    if (run.length === 1) parts.push(run);
    for (let i = 0; i + 1 < run.length; i += 1) parts.push(run.slice(i, i + 2));
  }
  return parts;
}
function buildFtsBigram(memories) {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE VIRTUAL TABLE m USING fts5(id UNINDEXED, body, tokenize='unicode61')");
  const ins = db.prepare('INSERT INTO m (id, body) VALUES (?, ?)');
  for (const x of memories) ins.run(x.id, segment(x.content).join(' '));
  const byId = new Map(memories.map(x => [x.id, x]));
  const stmt = db.prepare('SELECT id, bm25(m) AS s FROM m WHERE m MATCH ? ORDER BY s LIMIT 50');
  return {
    search(query, budget = BUDGET) {
      const terms = [...new Set(segment(query))].map(g => '"' + g.replace(/"/g, '""') + '"');
      if (!terms.length) return [];
      const out = [];
      let used = 0;
      for (const row of stmt.all(terms.join(' OR '))) {
        const mem = byId.get(row.id);
        if (out.length >= LIMIT || used + mem.content.length > budget) continue;
        used += mem.content.length;
        out.push(mem);
      }
      return out;
    },
    close() { db.close(); },
  };
}

const PRIORITY = { constraint: 0, preference: 1, fact: 2 };
function profileCard(memories, cap = Infinity) {
  const prof = memories.filter(x => x.kind === 'profile')
    .sort((a, b) => (PRIORITY[a.type] ?? 3) - (PRIORITY[b.type] ?? 3) || a.id.localeCompare(b.id));
  const out = [];
  let used = 0;
  for (const x of prof) {
    const cost = x.content.length + 3;
    if (used + cost > cap) continue;
    used += cost;
    out.push(x);
  }
  return out;
}

// ~256 tokens at 0.6 token/CJK char is ~426 CJK chars: the approved core-card ceiling.
const APPROVED_CARD_CHARS = 426;

// Deterministic session order, so snapshot churn is not an artifact of grouping by type.
function sessionOrder(list, seed = 11) {
  const r = rng(seed);
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export const failures = {};

function evaluate(memories, label) {
  const fts = buildFts(memories);
  const big = buildFtsBigram(memories);
  const rest = memories.filter(x => x.kind !== 'profile');
  const bigRest = buildFtsBigram(rest);
  const methods = {
    'M0 lexical (current prod)': query => lexicalCurrent(memories, query),
    'M1 fts5 trigram (OR of 3-grams)': query => fts.search(query),
    'M1b fts5 bigram+bm25': query => big.search(query),
    'M2a card cap 256tok (approved)': () => profileCard(memories, APPROVED_CARD_CHARS),
    'M2 card uncapped': () => profileCard(memories),
    'M3a card256 + lexical800': query => [...profileCard(memories, APPROVED_CARD_CHARS), ...lexicalCurrent(rest, query)],
    'M3 card(uncapped) + lexical800': query => [...profileCard(memories), ...lexicalCurrent(rest, query)],
    'M4 card(uncapped) + bigram800': query => [...profileCard(memories), ...bigRest.search(query)],
    'M5 inject everything': () => memories,
    // Stable card (profile + open loops) registered as a section; only the lexical recall
    // goes through the runtime-context snapshot, so churn is counted on that part alone.
    'M6 card+loops(section) + lexical(context)': Object.assign(
      query => [...profileCard(memories), ...memories.filter(x => x.type === 'open_loop'),
        ...lexicalCurrent(rest.filter(x => x.type !== 'open_loop'), query)],
      { dynamic: query => lexicalCurrent(rest.filter(x => x.type !== 'open_loop'), query) }),
  };
  const results = [];
  for (const [name, run] of Object.entries(methods)) {
    const byType = {};
    let chars = 0;
    let exposed = 0;
    for (const qy of QUERIES) {
      const chosen = run(qy.text);
      const ids = new Set(chosen.map(x => x.id));
      const ok = qy.need.every(id => ids.has(id));
      const t = (byType[qy.type] ??= { ok: 0, n: 0 });
      t.n += 1;
      if (ok) t.ok += 1;
      else if (label.endsWith('+0 filler')) (failures[name] ??= []).push(`${qy.type}: ${qy.text}`);
      chars += render(chosen).length;
      exposed += chosen.length;
    }
    // Snapshot churn: DSH appends a new runtime-context user message whenever the context
    // text differs from the last retained snapshot. Count changes over one 60-turn session.
    let previous;
    let changes = run.dynamic ? 1 : 0;
    let appended = run.dynamic ? render(run('').filter(x => !run.dynamic('').includes(x))).length : 0;
    for (const qy of sessionOrder(QUERIES)) {
      const text = render((run.dynamic ?? run)(qy.text));
      if (text !== previous && !(previous === undefined && text === '')) {
        changes += 1;
        appended += text.length;
      }
      previous = text;
    }
    const n = QUERIES.length;
    const all = Object.values(byType).reduce((a, t) => a + t.ok, 0);
    results.push({
      corpus: label, method: name,
      lexical: `${byType.lexical.ok}/${byType.lexical.n}`,
      paraphrase: `${byType.paraphrase.ok}/${byType.paraphrase.n}`,
      implicit: `${byType.implicit.ok}/${byType.implicit.n}`,
      overall: `${all}/${n}`,
      avgTokEst: estTokens('一'.repeat(Math.round(chars / n))),
      memsPerTurn: +(exposed / n).toFixed(1),
      snapshots60: changes,
      appendedTokEst: estTokens('一'.repeat(appended)),
    });
  }
  fts.close();
  big.close();
  bigRest.close();
  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // sanity: nothing in the hand-written corpus is silently excluded by production eligibility
  const excluded = selectMemories(CORPUS, '', { now: NOW, limit: 1000, budget: 1e9 }).excluded
    .filter(e => !['no-signal'].includes(e.reason));

  const all = [];
  for (const f of [0, 300, 1500]) {
    const memories = [...CORPUS, ...filler(f)];
    all.push(...evaluate(memories, `${CORPUS.length}+${f} filler`));
  }
  const cardSize = [0, 300, 1500, 5000].map(f => {
    const mem = [...CORPUS, ...filler(f)];
    const text = render(profileCard(mem));
    return { filler: f, profileItems: mem.filter(x => x.kind === 'profile').length, cardChars: text.length, cardTokensEst: estTokens(text) };
  });

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ excluded, results: all, cardSize, failures }, null, 2));
  } else {
    console.log('production eligibility exclusions in hand-written corpus:', excluded.length ? excluded : 'none');
    console.table(all);
    console.log('uncapped profile card growth (CJK-weighted token estimate):');
    console.table(cardSize);
    if (process.argv.includes('--fail')) {
      for (const key of ['M0 lexical (current prod)', 'M3 card(uncapped) + lexical800', 'M6 card+loops(section) + lexical(context)']) {
        console.log(`\nfailures (base corpus) ${key}:`);
        for (const f of failures[key] ?? []) console.log('  ' + f);
      }
    }
  }
}
