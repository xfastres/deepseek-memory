// 实验 C-2：真实检索函数 selectMemories 与四个候选打分器的对照
//
// 数据：纯合成中文记忆库（15 个主题 × 3 条 + 60 条噪声记忆 = 105 条）。
// 查询：15 条直接问法、15 条改写问法（构造上与目标记忆零二元组重叠，脚本内实测并打印）、
//       15 条无关问法（库内无答案，用于测“误注入”）。
//
// 被测：
//   V0 现状：直接调用生产代码 retrieval.js 的 selectMemories（真代码，非复刻）
//   V1 IDF-BM25：把词法项换成带 IDF 的 BM25（归一化到 0..1），其余权重不变
//   V2 V1 + 阈值：BM25 归一化 < 0.25 时不注入
//   V3 V2 + 元数据加权：tags/entities 与查询有精确命中时 +0.25
//   V4 核心卡基线：与查询无关，固定取 6 条（tier=core 优先，其次重要度、新近度）
//
// 运行：node docs/research/council/experiments/C/exp2-retrieval.mjs
// 退出码：0 表示评估完成。

import { selectMemories, grams, expandGrams, eligibility } from '../../../../../packages/dsh-memory/host/retrieval.js';

const NOW = new Date('2026-12-06T00:00:00Z');
const daysAgo = days => new Date(NOW.getTime() - days * 86_400_000).toISOString();

const TOPICS = [
  { id: 'shell', direct: '我习惯用 pwsh 做日常命令行，不要用 bash', old: '我以前一直用 bash 写脚本，挺顺手的',
    related: '终端字体我用等宽的 Cascadia，字号 12', directQuery: '我平时用哪个 shell？',
    paraphraseQuery: '脚本要跑在哪个解释器里，你帮我写对', tags: ['工具'], entities: ['pwsh', 'bash'] },
  { id: 'allergy', direct: '我对花生严重过敏，外卖都要备注不要花生', old: '我以前特别爱吃花生酱，早餐必抹',
    related: '我也不吃太辣的东西，微辣可以', directQuery: '我对什么东西过敏？',
    paraphraseQuery: '点菜能点宫保鸡丁吗', tags: ['饮食'], entities: ['花生'] },
  { id: 'coffee', direct: '我今年初戒了咖啡，现在只喝茶', old: '我每天早上一杯拿铁，雷打不动',
    related: '茶我只喝绿茶，不喝红茶', directQuery: '我还喝咖啡吗？',
    paraphraseQuery: '早上想提神，帮我推荐个喝的', tags: ['饮食'], entities: ['咖啡', '茶'] },
  { id: 'kid', direct: '我女儿小名豆豆，今年五岁，上中班', old: '我女儿刚上小班，才三岁',
    related: '她周六上午上舞蹈课，我负责送', directQuery: '豆豆现在几岁？',
    paraphraseQuery: '孩子该上什么学前班合适', tags: ['家庭'], entities: ['豆豆'] },
  { id: 'tz', direct: '我是远程工作，常驻时区 GMT+8', old: '我之前在新加坡上班，时区一样',
    related: '周五下午我一般不排会', directQuery: '我在哪个时区？',
    paraphraseQuery: '约个跨时区会议该定几点', tags: ['工作'], entities: ['远程'] },
  { id: 'gym', direct: '我健身卡到 2027 年 3 月到期，教练叫老周', old: '我在公司楼下的健身房练，年卡还没到期',
    related: '我练以力量为主，有氧一周两次', directQuery: '我的健身教练是谁？',
    paraphraseQuery: '想加练力量该找谁带', tags: ['运动'], entities: ['老周', '健身'] },
  { id: 'editor', direct: '我写代码用 VS Code，主题是暗色', old: '我以前用 Sublime 写前端',
    related: '插件我只装了 GitLens 和 ESLint', directQuery: '我平时用什么编辑器？',
    paraphraseQuery: '写点小脚本哪个 IDE 顺手', tags: ['工具'], entities: ['VS Code'] },
  { id: 'trip', direct: '我每年十月去一次京都，住同一家旅馆', old: '我以前国庆都待在家，哪儿也不去',
    related: '我不喜欢跟团，只自由行', directQuery: '我每年十月去哪里？',
    paraphraseQuery: '秋天适合去哪儿散心', tags: ['旅行'], entities: ['京都'] },
  { id: 'food', direct: '我不吃香菜，也不要葱', old: '我以前吃兰州拉面一定加香菜',
    related: '米饭比面条更常吃', directQuery: '我有什么忌口？',
    paraphraseQuery: '点汤面的时候要注意放什么', tags: ['饮食'], entities: ['香菜'] },
  { id: 'sleep', direct: '我通常 23 点睡，早上 6 点半起床', old: '我去年熬夜到两点是常态',
    related: '睡前我会读半小时纸质书', directQuery: '我一般几点起床？',
    paraphraseQuery: '明天几点叫醒我比较合适', tags: ['作息'], entities: [] },
  { id: 'car', direct: '我开一辆黑色的 Model 3，车牌尾号 7', old: '我之前开的是白色油车',
    related: '车停地库 B2，靠近电梯', directQuery: '我的车是什么颜色？',
    paraphraseQuery: '地库里哪台是我的', tags: ['出行'], entities: ['Model 3'] },
  { id: 'pet', direct: '我养了一只叫团子的橘猫，今年三岁', old: '我以前养过一只叫小黑的狗',
    related: '猫粮只吃冻干，不吃膨化', directQuery: '我家猫叫什么名字？',
    paraphraseQuery: '家里那只毛孩子要不要打疫苗', tags: ['宠物'], entities: ['团子'] },
  { id: 'bank', direct: '我工资卡是招行的，信用卡还款日每月 10 号', old: '我以前用建行卡发工资',
    related: '记账我用 Excel，不用 App', directQuery: '我哪天要还信用卡？',
    paraphraseQuery: '这个月扣款是什么时候', tags: ['财务'], entities: ['招行'] },
  { id: 'jp', direct: '我在学日语，每周二晚上上课', old: '我去年学过一阵韩语，放弃了',
    related: '我日语目标是明年考 N3', directQuery: '我每周二晚上做什么？',
    paraphraseQuery: '这周有空档能加一节课吗', tags: ['学习'], entities: ['日语'] },
  { id: 'bp', direct: '我血压偏高，每天吃一片氨氯地平', old: '我以前体检血压一直正常',
    related: '我每年 11 月做一次体检', directQuery: '我每天要吃什么药？',
    paraphraseQuery: '出差该随身带哪些常用药', tags: ['健康'], entities: ['氨氯地平'] },
];

const FILLERS = [];
const tools = ['Obsidian', 'Notion', 'Figma', 'Slack', 'Excel', 'VS Code'];
const tasks = ['记笔记', '画原型', '做预算', '排期', '写文档', '管需求'];
let seed = 20261206;
const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
for (const tool of tools) {
  for (const task of tasks) {
    if (FILLERS.length >= 60) break;
    FILLERS.push({
      id: `filler-${FILLERS.length + 1}`,
      content: `我用 ${tool} 做${task}，用了两年多`,
      type: 'preference', tags: ['工具'], entities: [tool],
      confidence: 0.6, importance: 3, tier: 'detail',
      updated_at: daysAgo(Math.floor(rand() * 400)), accepted_at: daysAgo(Math.floor(rand() * 400)),
    });
  }
}
const times = ['周一', '周三', '周五', '周六', '周日'];
const acts = ['跑步', '游泳', '爬山', '看电影', '逛超市'];
for (const time of times) {
  for (const act of acts) {
    if (FILLERS.length >= 60) break;
    FILLERS.push({
      id: `filler-${FILLERS.length + 1}`,
      content: `${time}我一般去${act}，别的日子不去`,
      type: 'event', tags: ['作息'], entities: [],
      confidence: 0.6, importance: 2, tier: 'detail',
      updated_at: daysAgo(Math.floor(rand() * 400)), accepted_at: daysAgo(Math.floor(rand() * 400)),
    });
  }
}

const memories = [];
const relevance = new Map();
for (const topic of TOPICS) {
  const mk = (suffix, content, extra = {}) => ({
    id: `${topic.id}-${suffix}`, content, type: extra.type ?? 'fact', scope: 'global',
    status: 'active', tier: extra.tier ?? 'detail', sensitivity: 'normal',
    tags: topic.tags ?? [], entities: topic.entities ?? [],
    confidence: extra.confidence ?? 0.9, importance: extra.importance ?? 4,
    valid_to: null, valid_from: null, slot_key: null,
    updated_at: daysAgo(extra.days ?? 10), accepted_at: daysAgo(extra.days ?? 10),
  });
  const direct = mk('direct', topic.direct, { days: 10 });
  const old = mk('old', topic.old, { days: 400, confidence: 0.8, importance: 3 });
  const related = mk('related', topic.related, { days: 200, importance: 3 });
  memories.push(direct, old, related, ...[]);
  relevance.set(`direct-${topic.id}`, [direct.id]);
  relevance.set(`para-${topic.id}`, [direct.id]);
}
for (const filler of FILLERS) memories.push(filler);

const queries = [];
for (const topic of TOPICS) {
  queries.push({ id: `direct-${topic.id}`, text: topic.directQuery, answerable: true, kind: 'direct', topic: topic.id });
  queries.push({ id: `para-${topic.id}`, text: topic.paraphraseQuery, answerable: true, kind: 'paraphrase', topic: topic.id });
}
const NO_ANSWER = ['推荐一款机械键盘', '周末去哪里露营比较好', '怎么训练狗坐下', '附近哪家餐厅好吃',
  'Python 虚拟环境怎么建', '怎么写退休规划', '换轮胎大概多少钱', '学吉他难吗', '去冰岛要签证吗',
  '怎么做红烧肉', '阳台种什么花好', '地铁几号线到机场', '推荐一部电影', '怎么注销社保卡', '生日送什么礼物好'];
for (const [index, text] of NO_ANSWER.entries()) {
  queries.push({ id: `none-${index + 1}`, text, answerable: false, kind: 'no-answer', topic: null });
}

// ---------- 打分器 ----------
const docOf = memory => `${memory.content} ${(memory.tags ?? []).join(' ')} ${(memory.entities ?? []).join(' ')}`;
const docs = new Map(memories.map(memory => [memory.id, expandGrams(grams(docOf(memory)))]));
const df = new Map();
for (const set of docs.values()) for (const gram of set) df.set(gram, (df.get(gram) ?? 0) + 1);
const N = memories.length;
const avgLen = [...docs.values()].reduce((sum, set) => sum + set.size, 0) / N;

function bm25(memory, querySet, { k1 = 1.2, b = 0.75 } = {}) {
  const docGrams = docs.get(memory.id);
  let score = 0;
  for (const gram of querySet) {
    const termDf = df.get(gram) ?? 0;
    if (termDf === 0 || !docGrams.has(gram)) continue;
    const idf = Math.log(1 + (N - termDf + 0.5) / (termDf + 0.5));
    const tf = 1;
    score += idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * docGrams.size / avgLen));
  }
  return score;
}

const recency = updatedAt => {
  const then = Date.parse(updatedAt);
  if (Number.isNaN(then)) return 0;
  return 1 / (1 + Math.max(0, (NOW.getTime() - then) / 86_400_000) / 30);
};

function rankVariant(variant) {
  const out = new Map();
  for (const query of queries) {
    const querySet = expandGrams(grams(query.text));
    const raw = memories.map(memory => ({ memory, raw: bm25(memory, querySet) }));
    const max = Math.max(0, ...raw.map(entry => entry.raw));
    const eligible = memories.filter(memory => eligibility(memory, { now: NOW, scope: 'global' }) === null);
    const scored = eligible.map(memory => {
      const lexical = max > 0 ? bm25(memory, querySet) / max : 0;
      const importance = Math.min(5, Math.max(1, Number(memory.importance) || 3)) / 5;
      const confidence = Math.min(1, Math.max(0, Number(memory.confidence) || 0.6));
      let total = lexical * 0.6 + recency(memory.accepted_at) * 0.15 + importance * 0.15 + confidence * 0.1;
      let dropped = null;
      if (variant.threshold !== undefined && lexical < variant.threshold) dropped = 'below-threshold';
      if (variant.metadataBoost) {
        const text = query.text.toLowerCase();
        const metaHit = [...(memory.tags ?? []), ...(memory.entities ?? [])].some(item => item && text.includes(String(item).toLowerCase()));
        if (metaHit) total += 0.25;
      }
      return { memory, lexical, total, dropped };
    }).filter(entry => entry.dropped === null)
      .sort((left, right) => right.total - left.total || left.memory.id.localeCompare(right.memory.id))
      .slice(0, 6);
    out.set(query.id, scored.map(entry => entry.memory));
  }
  return out;
}

const VARIANTS = [
  { id: 'V0-current-bigram', real: true },
  { id: 'V1-bm25-idf' },
  { id: 'V2-bm25-threshold', threshold: 0.25 },
  { id: 'V3-bm25-threshold-meta', threshold: 0.25, metadataBoost: true },
  { id: 'V4-core-card-query-independent', coreCard: true },
];

// 写入时检索线索：模拟“由写入模型给出 3–5 个检索标签”。这是对机制（索引时扩充）的
// 预言机模拟，不验证模型生成标签的质量；标签质量需要另做端到端实验。
const CUES = {
  shell: ['shell', '终端', '命令行', '脚本', 'pwsh'],
  allergy: ['过敏', '花生', '坚果', '外卖', '忌口'],
  coffee: ['咖啡', '茶', '提神', '戒咖啡', '早餐'],
  kid: ['孩子', '女儿', '豆豆', '幼儿园', '年龄'],
  tz: ['时区', '远程', '会议', 'GMT+8', '上班'],
  gym: ['健身', '教练', '力量训练', '老周', '年卡'],
  editor: ['编辑器', 'IDE', 'VS Code', '主题', '写代码'],
  trip: ['旅行', '京都', '十月', '秋天', '自由行'],
  food: ['忌口', '香菜', '葱', '点菜', '汤面'],
  sleep: ['起床', '睡觉', '叫醒', '作息', '23 点'],
  car: ['车', 'Model 3', '地库', '颜色', '停车'],
  pet: ['猫', '宠物', '团子', '疫苗', '橘猫'],
  bank: ['还款', '信用卡', '工资卡', '招行', '扣款'],
  jp: ['日语', '上课', '周二', '学习', '空档'],
  bp: ['血压', '药', '氨氯地平', '常用药', '出差'],
};
// 读时查询改写：模拟“主模型把口语问法改写成检索词”，同样使用真 selectMemories。
const QUERY_EXPANSION = {
  'para-shell': '我平时用哪个 shell？脚本 pwsh bash 命令行',
  'para-allergy': '过敏 花生 点菜 忌口',
  'para-coffee': '咖啡 茶 提神 早餐',
  'para-kid': '孩子 女儿 豆豆 幼儿园 年龄',
  'para-tz': '时区 远程 会议 GMT+8',
  'para-gym': '健身 教练 力量训练 老周',
  'para-editor': '编辑器 IDE VS Code 主题',
  'para-trip': '旅行 京都 十月 秋天',
  'para-food': '忌口 香菜 葱 点菜 汤面',
  'para-sleep': '起床 睡觉 叫醒 作息',
  'para-car': '车 Model 3 地库 停车',
  'para-pet': '猫 宠物 团子 疫苗',
  'para-bank': '还款 信用卡 工资卡 扣款',
  'para-jp': '日语 上课 周二 学习',
  'para-bp': '血压 药 氨氯地平 出差',
};

const results = {};
const cueMemories = memories.map(memory => {
  const topic = TOPICS.find(item => memory.id.startsWith(`${item.id}-`));
  if (!topic) return memory;
  return { ...memory, tags: [...(memory.tags ?? []), ...(CUES[topic.id] ?? [])] };
});
for (const variant of [...VARIANTS, { id: 'V5-real+write-time-cues', real: true, memories: cueMemories },
  { id: 'V6-real+query-rewrite', real: true, rewrite: true }]) {
  const pool = variant.memories ?? memories;
  const chosen = new Map();
  if (variant.real) {
    for (const query of queries) {
      const text = variant.rewrite ? (QUERY_EXPANSION[query.id] ?? query.text) : query.text;
      const selected = selectMemories(pool, text, { now: NOW, scope: 'global', limit: 6, budget: 800 });
      chosen.set(query.id, selected.chosen.map(entry => entry.memory).filter(Boolean));
    }  } else if (variant.coreCard) {
    const card = [...pool]
      .sort((left, right) => {
        const l = left.tier === 'core' ? 1 : 0; const r = right.tier === 'core' ? 1 : 0;
        if (l !== r) return r - l;
        if (right.importance !== left.importance) return right.importance - left.importance;
        return recency(right.accepted_at) - recency(left.accepted_at);
      })
      .slice(0, 6);
    for (const query of queries) chosen.set(query.id, card);
  } else {
    for (const [queryId, list] of rankVariant(variant)) chosen.set(queryId, list);
  }

  let answerable = 0; let hits6 = 0; let rr = 0; let ndcg = 0;
  let paraHit = 0; let paraN = 0; let directHit = 0; let directN = 0;
  let falseInjected = 0; let noneN = 0; let falseChars = 0;
  let conflictBoth = 0; let conflictOldAboveNew = 0; let conflictN = 0;
  let chars = 0; let injectedAny = 0;
  for (const query of queries) {
    const list = chosen.get(query.id) ?? [];
    const ids = list.map(memory => memory.id);
    chars += list.reduce((sum, memory) => sum + memory.content.length, 0);
    if (list.length) injectedAny += 1;
    if (!query.answerable) {
      noneN += 1;
      if (list.length) { falseInjected += 1; falseChars += list.reduce((sum, memory) => sum + memory.content.length, 0); }
      continue;
    }
    const gold = relevance.get(query.id) ?? [];
    answerable += 1;
    const rank = ids.findIndex(id => gold.includes(id));
    if (rank >= 0) { hits6 += 1; rr += 1 / (rank + 1); ndcg += 1 / Math.log2(rank + 2); }
    if (query.kind === 'paraphrase') { paraN += 1; if (rank >= 0) paraHit += 1; }
    if (query.kind === 'direct') {
      directN += 1;
      if (rank >= 0) directHit += 1;
      const topic = TOPICS.find(item => item.id === query.topic);
      const oldIndex = ids.indexOf(`${topic.id}-old`);
      const newIndex = ids.indexOf(`${topic.id}-direct`);
      conflictN += 1;
      if (oldIndex >= 0 && newIndex >= 0) { conflictBoth += 1; if (oldIndex < newIndex) conflictOldAboveNew += 1; }
    }
  }
  results[variant.id] = {
    answerable, recallAt6: +(hits6 / answerable).toFixed(3), mrr: +(rr / answerable).toFixed(3),
    ndcgAt6: +(ndcg / answerable).toFixed(3),
    directRecall: +(directHit / directN).toFixed(3), paraphraseRecall: +(paraHit / paraN).toFixed(3),
    noAnswerQueries: noneN, falseInjectionRate: +(falseInjected / noneN).toFixed(3),
    falseInjectionAvgChars: noneN === 0 || falseInjected === 0 ? 0 : +(falseChars / falseInjected).toFixed(1),
    conflictQueries: conflictN, conflictBothInjected: conflictBoth, oldRankedAboveNew: conflictOldAboveNew,
    avgCharsPerQuery: +(chars / queries.length).toFixed(1), queriesWithAnyInjection: injectedAny,
  };
}

// 实测改写问法与目标记忆的二元组重叠，避免“零重叠”只是口头声明。
const overlapRows = TOPICS.map(topic => {
  const target = memories.find(memory => memory.id === `${topic.id}-direct`);
  const querySet = expandGrams(grams(topic.paraphraseQuery));
  const targetSet = expandGrams(grams(docOf(target)));
  const shared = [...querySet].filter(gram => targetSet.has(gram));
  return { topic: topic.id, sharedGrams: shared.length, shared: shared.slice(0, 6) };
});

const report = {
  experiment: 'C-2 retrieval comparison (synthetic, real selectMemories for V0)',
  corpus: { memories: memories.length, topics: TOPICS.length, fillers: FILLERS.length,
    queries: queries.length, answerable: queries.filter(query => query.answerable).length },
  paraphraseOverlap: { zeroOverlap: overlapRows.filter(row => row.sharedGrams === 0).length,
    rows: overlapRows },
  results,
};
console.log(JSON.stringify(report, null, 2));
