// E1c: can a small additive phrase list close the explicit save/forget gaps found in E1
// without new false positives? Candidate rules are applied on top of the production authorizer
// (production ops are kept as-is); nothing in production changes.
//
// Policy being tested (asymmetric): forget/suppress only reduces what the model sees, so its
// trigger may be broader than save, provided every forget has a receipt and an undo.
// Self-disclosure ("infer") is deliberately NOT handled here: it belongs to the quote gate (E1b).
//
// Run: node docs/research/council/experiments/A/e1c-authorizer-candidate.mjs

import { createTurnContextRegistry } from '../../../../../packages/dsh-memory/host/turn-context.js';
import { CASES } from './e1-cases.mjs';
import { ownWords } from './e1b-grounding.mjs';

// Written after E1 and before these negatives; same author, so not a held-out test.
const NEGATIVES = [
  { category: 'neg-forget-word', want: 'none', text: '我忘了带钥匙，怎么办' },
  { category: 'neg-forget-word', want: 'none', text: '你忘了吗？我上次说过的' },
  { category: 'neg-forget-word', want: 'none', text: '把这段代码里的 log 删了' },
  { category: 'neg-forget-word', want: 'none', text: '删掉第三段，太啰嗦了' },
  { category: 'neg-forget-word', want: 'none', text: '不用记笔记了，我自己会整理' },
  { category: 'neg-save-word', want: 'none', text: '他让我记得给他回电话' },
  { category: 'neg-save-word', want: 'none', text: 'Remember when we talked about Rust?' },
  { category: 'neg-save-word', want: 'none', text: '帮我想想怎么记单词更快' },
  { category: 'neg-preference', want: 'infer', text: '别再给我推荐恐怖片了' },
  { category: 'neg-preference', want: 'infer', text: '不要再叫我"亲"了' },
];

const extraSave = /^(?:你)?(?:要|得)?记得我|^(?:这个|这件事|这)?(?:你)?(?:帮我)?记(?:一下|着)|别忘了我/u;
const extraForget = /别再(?:提|说|聊)(?!醒)|不要再(?:提|说|聊)(?!醒)|(?:删|删除|删掉)(?:了|掉)?(?:关于)?.{0,12}(?:记忆|那条)|那条.{0,8}(?:删|忘)|(?:不用|不要|别)记(?:了|住|着|这|那)|的事你?不用记|忘了吧|\bstop (?:mentioning|bringing up)\b|\bdon['’]t remember\b/iu;
const questionLike = /[?？]\s*$|吗\s*$/u;
const thirdPartyLead = /^(?:他|她|他们|我朋友|朋友|同事)/u;

function productionOps(text) {
  let captured;
  const registry = createTurnContextRegistry({
    getService: () => ({ ownerId: 'synthetic-owner', open: async () => {}, createTurnContext: (args) => { captured = args; return args; } }),
    getSettings: () => ({ enabled: true, inferencePolicy: 'active-model' }),
    getEvidence: () => undefined,
    inferenceGuard: { getSessionLocality: () => 'remote' },
  });
  registry.observe({
    agent: { id: 'session-synthetic' }, sessionId: 'session-synthetic', turn: 1, step: 1,
    messages: [{ role: 'user', source: { kind: 'user', rpcId: 'r1' }, content: text }],
  });
  registry.bindPromptContext({ sessionId: 'session-synthetic', turn: 1 });
  return new Set(captured.allowedOps);
}

function candidateOps(text) {
  const ops = productionOps(text);
  const own = ownWords(text);
  const eligible = own && !questionLike.test(own) && !thirdPartyLead.test(own);
  if (eligible && extraSave.test(own)) ops.add('save');
  if (eligible && extraForget.test(own)) ops.add('forget');
  return ops;
}

const rows = [...CASES, ...NEGATIVES].map(c => {
  const prod = [...productionOps(c.text)].sort();
  const cand = [...candidateOps(c.text)].sort();
  return { ...c, prod, cand };
});

const hit = (ops, want) => want === 'save' ? ops.includes('save')
  : want === 'forget' ? ops.includes('forget')
  : want === 'update' ? ops.includes('update')
  : false;
const falsePositive = (ops, want) => (want === 'none' || want === 'infer') && (ops.includes('save') || ops.includes('forget'));

for (const r of rows) {
  if (r.prod.join() !== r.cand.join() || falsePositive(r.cand, r.want)) {
    console.log(`${r.category.padEnd(16)} want=${r.want.padEnd(6)} prod=[${r.prod}] cand=[${r.cand}]  ${r.text.replace(/\n/g, ' / ').slice(0, 50)}`);
  }
}
const table = {};
for (const want of ['save', 'forget', 'update']) {
  const subset = rows.filter(r => r.want === want);
  table[`${want} granted`] = { production: `${subset.filter(r => hit(r.prod, want)).length}/${subset.length}`, candidate: `${subset.filter(r => hit(r.cand, want)).length}/${subset.length}` };
}
const negatives = rows.filter(r => r.want === 'none' || r.want === 'infer');
table['save/forget on none|infer'] = { production: `${negatives.filter(r => falsePositive(r.prod, r.want)).length}/${negatives.length}`, candidate: `${negatives.filter(r => falsePositive(r.cand, r.want)).length}/${negatives.length}` };
console.log();
console.table(table);
