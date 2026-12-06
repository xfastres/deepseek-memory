// 实验 C-4：规模退化（检索是 O(N) 全表扫描；库变大时延迟与噪声如何变化）
//
// 用真 selectMemories 在 100 / 1000 / 5000 / 10000 条合成记忆上测：
//   - 每次查询耗时（Node 单线程，无冷启动补偿）
//   - 目标记忆的 Recall@6 随库规模的变化（噪声挤占）
// 退出码：0 表示评估完成。

import { selectMemories } from '../../../../../packages/dsh-memory/host/retrieval.js';

const NOW = new Date('2026-12-06T00:00:00Z');
const TARGET = {
  id: 'target', content: '我对花生严重过敏，外卖都要备注不要花生', type: 'fact', scope: 'global',
  status: 'active', tier: 'detail', sensitivity: 'normal', tags: ['健康'], entities: ['花生'],
  confidence: 0.9, importance: 5, valid_to: null, valid_from: null, slot_key: null,
  updated_at: '2026-06-01T00:00:00Z', accepted_at: '2026-06-01T00:00:00Z',
};
const QUERY = '点外卖能点花生口的菜吗';
const SUBJECTS = ['跑步计划', '读书笔记', '项目排期', '旅行清单', '健身记录', '会议纪要', '代码评审', '家庭开支'];
const VERBS = ['需要', '已经', '打算', '记得', '避免', ' prefer ', '完成后', '开始前'];

function makeMemory(index) {
  const subject = SUBJECTS[index % SUBJECTS.length];
  return {
    id: `m-${index}`, content: `${subject}${VERBS[index % VERBS.length]}${index}号事项，备注是第 ${index % 97} 条`,
    type: 'fact', scope: 'global', status: 'active', tier: 'detail', sensitivity: 'normal',
    tags: [], entities: [], confidence: 0.6, importance: 2, valid_to: null, valid_from: null, slot_key: null,
    updated_at: new Date(NOW.getTime() - (index % 300) * 86_400_000).toISOString(),
    accepted_at: new Date(NOW.getTime() - (index % 300) * 86_400_000).toISOString(),
  };
}

const rows = [];
for (const size of [100, 1000, 5000, 10000]) {
  const pool = [TARGET];
  for (let index = 0; pool.length < size; index += 1) pool.push(makeMemory(index));
  // 预热一次，避免把 JIT 计入
  selectMemories(pool, QUERY, { now: NOW, limit: 6, budget: 800 });
  const runs = 5;
  const start = process.hrtime.bigint();
  let hit = 0;
  let injected = 0;
  for (let run = 0; run < runs; run += 1) {
    const selected = selectMemories(pool, QUERY, { now: NOW, limit: 6, budget: 800 });
    injected = selected.chosen.length;
    if (selected.chosen.some(entry => entry.memory?.id === TARGET.id)) hit += 1;
  }
  const msPerQuery = Number(process.hrtime.bigint() - start) / 1e6 / runs;
  rows.push({ size, msPerQuery: +msPerQuery.toFixed(2), targetInTop6: hit === runs, injectedItems: injected });
}

console.log(JSON.stringify({ experiment: 'C-4 scale degradation (real selectMemories, synthetic)', rows }, null, 2));
