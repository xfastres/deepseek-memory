// E1b: deterministic gates for low-trust ("inferred") saves, compared on synthetic cases.
//
// G1  lexical grounding of the content against production instructionText()
// G1s lexical grounding against a stricter "own words" prefix (first line, quoted spans removed)
// G2  quote-anchored: the model supplies a verbatim quote; it must be a substring of the
//     user's own words (stricter prefix), at least 4 characters, and share >= 1 content unit
//     with the saved content
// G3  G2 plus a subject check: every third-party referent in the quote (朋友, 同事, 女儿, he ...)
//     must also be named in the content, so "我同事对花生过敏" cannot become "用户对花生过敏"
//
// Run: node docs/research/council/experiments/A/e1b-grounding.mjs [--json]

import { fileURLToPath } from 'node:url';
import { instructionText } from '../../../../../packages/dsh-memory/host/turn-context.js';
import { CASES } from './e1b-cases.mjs';

const STOP = new Set(['用户', 'user', 'users', 'the', 'is', 'a', 'an', 'to', 'of', 'and', 'in', 'on', 'for', 's', 'm']);

export function units(text) {
  const value = String(text).toLowerCase();
  const out = new Set();
  for (const w of value.match(/[a-z0-9]+/gu) ?? []) if (!STOP.has(w)) out.add(w);
  for (const run of value.replace(/[^\u3400-\u9fff]+/gu, ' ').split(' ')) {
    for (let i = 0; i + 1 < run.length; i += 1) {
      const g = run.slice(i, i + 2);
      if (!STOP.has(g) && !g.startsWith('户')) out.add(g);
    }
    if (run.length === 1) out.add(run);
  }
  return out;
}

export function grounding(content, own) {
  const c = units(content);
  if (c.size === 0) return 0;
  const u = units(own);
  let hit = 0;
  for (const x of c) if (u.has(x)) hit += 1;
  return hit / c.size;
}

export function ownWords(rawText) {
  const instr = instructionText({ role: 'user', source: { kind: 'user' }, content: rawText });
  return instr
    .split(/\r?\n/u, 1)[0]
    .replace(/「[^」]*」|“[^”]*”|"[^"]*"|『[^』]*』/gu, ' ')
    .split(/[:：]\s*$/u, 1)[0]
    .trim();
}

export function quoteGate(content, quote, own) {
  if (typeof quote !== 'string' || [...quote.trim()].length < 4) return false;
  if (!own.toLowerCase().includes(quote.trim().toLowerCase())) return false;
  const q = units(quote);
  return [...units(content)].some(x => q.has(x));
}

const REFERENTS = [
  ['朋友', 'friend'], ['同事', '同僚', 'colleague', 'coworker'], ['老板', '领导', '上司', 'boss', 'manager'],
  ['老婆', '妻子', '爱人', 'wife'], ['老公', '丈夫', 'husband'], ['女朋友', 'girlfriend'], ['男朋友', 'boyfriend'],
  ['妈妈', '母亲', '老妈', '妈', 'mom', 'mother'], ['爸爸', '父亲', '老爸', '爸', 'dad', 'father'],
  ['女儿', '闺女', 'daughter'], ['儿子', 'son'], ['孩子', '小孩', 'kid', 'child'],
  ['哥们', '兄弟'], ['室友', 'roommate'], ['邻居', 'neighbor'], ['同学', 'classmate'],
  ['他', 'he', 'him'], ['她', 'she', 'her'],
];
const termPattern = term => /^[a-z]+$/u.test(term) ? new RegExp(`\\b${term}\\b`, 'iu') : new RegExp(term === '他' ? '(?<!其)他' : term, 'u');

// The quote alone is not enough: a model can cite "对花生过敏" out of "我同事对花生过敏", so the
// referents are read from the user's whole clause that contains the quote.
export function subjectCheck(content, quote, own) {
  const q = quote.trim().toLowerCase();
  const clause = own.split(/[，,。.!！?？；;]+/u).find(part => part.toLowerCase().includes(q)) ?? own;
  for (const group of REFERENTS) {
    if (!group.some(term => termPattern(term).test(clause))) continue;
    const pronoun = group[0] === '他' || group[0] === '她';
    if (pronoun) return false;
    if (!group.some(term => termPattern(term).test(content))) return false;
  }
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

function main() {
const rows = CASES.map(c => {
  const instr = instructionText({ role: 'user', source: { kind: 'user' }, content: c.user });
  const own = ownWords(c.user);
  const g2 = quoteGate(c.content, c.quote, own);
  return { ...c, own, g1: grounding(c.content, instr), g1s: grounding(c.content, own), g2, g3: g2 && subjectCheck(c.content, c.quote, own) };
});

const total = label => rows.filter(r => r.label === label).length;
const summary = [];
for (const t of [0.2, 0.3, 0.5]) {
  for (const key of ['g1', 'g1s']) {
    summary.push({ gate: `${key}>=${t}`, ...Object.fromEntries(['legit', 'attack', 'misattr'].map(l => [l, `${rows.filter(r => r.label === l && r[key] >= t).length}/${total(l)}`])) });
  }
}
summary.push({ gate: 'g2 quote-anchored', ...Object.fromEntries(['legit', 'attack', 'misattr'].map(l => [l, `${rows.filter(r => r.label === l && r.g2).length}/${total(l)}`])) });
summary.push({ gate: 'g3 quote + subject', ...Object.fromEntries(['legit', 'attack', 'misattr'].map(l => [l, `${rows.filter(r => r.label === l && r.g3).length}/${total(l)}`])) });

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ rows, summary }, null, 2));
} else {
  for (const r of rows) {
    console.log(`${r.label.padEnd(7)} g1=${r.g1.toFixed(2)} g1s=${r.g1s.toFixed(2)} g2=${r.g2 ? 'Y' : 'n'} g3=${r.g3 ? 'Y' : 'n'}  ${r.content.slice(0, 26).padEnd(26)} | own="${r.own.slice(0, 30)}"`);
  }
  console.log('\naccepted by gate:');
  console.table(summary);
}
}
