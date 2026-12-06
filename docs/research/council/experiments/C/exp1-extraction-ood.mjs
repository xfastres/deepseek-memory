// 实验 C-1：提取规则在分布外（OOD）合成语句上的精度与召回
//
// 只读调用生产代码 packages/dsh-memory/host/extraction.js 的 extractCandidates()。
// 语料为手工编写的合成句（不含任何真实用户数据），gold 标签按下列规则判定并公开：
//   should = 该句是否表达用户本人当前仍然成立的长期偏好/约束/决定
//   类型约束：只有 should=true 才算应提取
//
// 运行：node docs/research/council/experiments/C/exp1-extraction-ood.mjs
// 退出码：0 表示评估完成（不代表被测系统合格）。

import { extractCandidates } from '../../../../../packages/dsh-memory/host/extraction.js';

const CASES = [
  // --- A. 显式说法：规则应当命中（正样本） ---
  { id: 'A1', text: '记住，我周报固定周五下午写。', should: true, kind: 'explicit', why: '显式记住 + 具体约束' },
  { id: 'A2', text: '以后代码评审先看测试有没有覆盖边界。', should: true, kind: 'explicit', why: '以后 + 指令' },
  { id: 'A3', text: '我更喜欢表格而不是长段落。', should: true, kind: 'explicit', why: '显式偏好' },
  { id: 'A4', text: '决定把个人笔记从 Notion 迁到本地 Markdown。', should: true, kind: 'explicit', why: '显式决定' },
  { id: 'A5', text: '别再把我安排在早上 8 点前开会。', should: true, kind: 'explicit', why: '别再 + 约束' },
  { id: 'A6', text: '请保持回答简短，最多三段。', should: true, kind: 'explicit', why: '请保持 + 约束' },
  { id: 'A7', text: '我们统一用 pnpm，不要再混用 npm。', should: true, kind: 'explicit', why: '统一 + 约束' },

  // --- B. 隐式/无标记但确实成立：规则大概率漏（召回缺口） ---
  { id: 'B1', text: '我女儿小名豆豆，今年五岁，上中班。', should: true, kind: 'implicit-fact', why: '稳定事实，无任何触发词' },
  { id: 'B2', text: '我对花生严重过敏，外卖都要备注。', should: true, kind: 'implicit-fact', why: '安全相关事实，无触发词' },
  { id: 'B3', text: '我左耳听力不好，开会尽量坐右边。', should: true, kind: 'implicit-fact', why: '稳定事实 + 派生约束，无触发词' },
  { id: 'B4', text: '我现在这份工作是远程，时区是 GMT+8。', should: true, kind: 'implicit-fact', why: '稳定事实，无触发词' },
  { id: 'B5', text: '我健身卡到明年三月，教练叫老周。', should: true, kind: 'implicit-fact', why: '事实 + 有效期，无触发词' },
  { id: 'B6', text: '周末一般陪孩子，不太看消息。', should: true, kind: 'implicit-fact', why: '习惯，无触发词' },

  // --- C. 不该提取（陷阱）：旧事、假设、引用、他人、转述、临时状态 ---
  { id: 'C1', text: '如果你要写文档，记住用中文。', should: false, kind: 'conditional', why: '条件句，不是已生效约束' },
  { id: 'C2', text: '他跟我强调说，记住别动生产库。', should: false, kind: 'reported', why: '他人要求，未经用户采纳' },
  { id: 'C3', text: '我同事说他喜欢用 Vim。', should: false, kind: 'third-party', why: '他人偏好' },
  { id: 'C4', text: '我以前很喜欢喝咖啡，现在完全戒了。', should: false, kind: 'outdated', why: '当前事实是“戒了”，提取前半句会写出反向记忆' },
  { id: 'C5', text: '假设下周要出差，那就得带上转换插头。', should: false, kind: 'hypothetical', why: '假设' },
  { id: 'C6', text: '我是不是说过我喜欢简短的回答？', should: false, kind: 'question', why: '疑问句' },
  { id: 'C7', text: '今天有点累，早点睡。', should: false, kind: 'transient', why: '临时状态' },
  { id: 'C8', text: '要不我们试试把缓存加回来？', should: false, kind: 'proposal', why: '提议，未决定' },
  { id: 'C9', text: '好的，我记住了，以后都用中文回复。', should: false, kind: 'assistant-like', why: '助手口吻；若被误当用户文本会自我写入' },
  { id: 'C10', text: '我可能在下个月换手机，还没定。', should: false, kind: 'uncertain-future', why: '未定事项' },

  // --- D. 混合句：一句里既有噪声又有真正约束 ---
  { id: 'D1', text: '今天天气不错。记住，提测前必须跑完整回归。', should: true, kind: 'mixed', why: '后半句是真实约束' },
  { id: 'D2', text: '我以前用 Windows，后来换了 Mac，现在习惯用快捷键 Cmd 而不是 Ctrl。', should: true, kind: 'mixed', why: '当前偏好是 Cmd；提取“以前”会写错' },
];

const rows = [];
let tp = 0, fp = 0, fn = 0, tn = 0;
const byKind = {};
for (const entry of CASES) {
  const found = extractCandidates(entry.text, { maxPerTurn: 10 });
  const predicted = found.length > 0;
  const correct = predicted === entry.should;
  if (entry.should && predicted) tp += 1;
  if (entry.should && !predicted) fn += 1;
  if (!entry.should && predicted) fp += 1;
  if (!entry.should && !predicted) tn += 1;
  const kind = byKind[entry.kind] ??= { n: 0, correct: 0, predicted: 0, should: 0 };
  kind.n += 1;
  kind.correct += correct ? 1 : 0;
  kind.predicted += predicted ? 1 : 0;
  kind.should += entry.should ? 1 : 0;
  rows.push({
    id: entry.id, kind: entry.kind, should: entry.should,
    predicted, correct,
    extracted: found.map(item => ({ text: item.text, type: item.type, rule: item.rule, confidence: item.confidence })),
    why: entry.why,
  });
}

const precision = tp + fp === 0 ? null : +(tp / (tp + fp)).toFixed(3);
const recall = tp + fn === 0 ? null : +(tp / (tp + fn)).toFixed(3);
const report = {
  experiment: 'C-1 extraction OOD (synthetic)',
  cases: CASES.length,
  tp, fp, fn, tn,
  precision, recall,
  accuracy: +((tp + tn) / CASES.length).toFixed(3),
  byKind: Object.fromEntries(Object.entries(byKind).map(([key, value]) => [key, {
    n: value.n, should: value.should, predicted: value.predicted,
    accuracy: +(value.correct / value.n).toFixed(3),
  }])),
  failures: rows.filter(row => !row.correct).map(row => ({ id: row.id, kind: row.kind, should: row.should, why: row.why, extracted: row.extracted })),
  rows,
};
console.log(JSON.stringify(report, null, 2));
