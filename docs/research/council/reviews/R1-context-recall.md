# 反方审查报告 · `R1-context-recall`

## 1. 元信息

- **审查编号**：`R1-context-recall`（反方审查员 R1：上下文注入架构、召回机制与成本/暴露面）
- **主攻推翻对象**：提案 A（`reports/A-claude.md`）；交叉攻击提案 B / C / D
- **实际运行身份**：`Antigravity research 子 Agent (Model: inherit / Gemini 4 Neon XHigh)`（不冒充原外部提案模型）
- **唯一源码基线**：`main` `209bcca621746496ca49baa60f6fe5a2b417063e`
- **冻结提案快照**：`ecdc4dadfb94598a5f767c0f8b7771d4100b2724`（标签 `council-r3-proposals-freeze`）
- **核验与纪律**：仅读取白名单文档、真实仓内源码与实验脚本；未读取 `01-kimi-research.md`、`02-minimax-companion.md` 或任何本机用户数据（`~/.dsh/`）；历史证据仅引用 `reviews/legacy-evidence.md` 已核验主源，不将旧报告本身作独立证明。

---

## 2. 对提案 A 的致命攻击

### A-1 · 违背既有产品定位 + 依赖真实 Schema 不存在的幽灵字段 `kind='profile'` + 1.5k 软上限从未验证
- **代码/实验位置**：`reports/A-claude.md:3,191,193,234`；`docs/design/memory-engine-v3-final.md:18,29,104,148,207`；`packages/provider-git-ledger/src/schema.js:7,169-200`；`packages/memory-engine/src/tools.js:19-26`；`packages/memory-engine/src/engine.js:515`；`experiments/A/e3-recall.mjs:127,174-177`；`experiments/A/results/e3.txt:34,43`。
- **反例 / 失败条件**：
  1. **直接冲突既有承诺**：`memory-engine-v3-final.md:18,29,148` 明确承诺“极薄核心卡（192–256 token 硬上限）最小化供给云端 AI”且 `session-extraction` 禁入 `core`。A 放宽 6×–8× 至 ~1.5k 软上限，且在 `e3-recall.mjs:127,175` 中 M6 实际调用的是**无上限** `profileCard(memories)`（默认 `cap=Infinity`），`+1500` 填充时已达 **2,050 token / 257.9 条/轮**（`e3.txt:34`），`+5000` 达 **4,797 token / 752 条**（`e3.txt:43`），报告宣称的 1.5k 软上限**一次都没测过**。
  2. **幽灵字段自相矛盾**：A 声称切片 1“只改宿主层，不改 schema”，卡编译器按 `kind=profile` 或 `tier=core` 收集（`A-claude.md:191,193`）。但 `schema.js:7,169-200` 与 `tools.js:19-26` **根本没有 `kind` 字段**（`MEMORY_TYPES` 仅 8 类）。若按 `type∈{constraint,preference,fact}` 收集，项目知识 `J*` 会全部涌入卡内瞬间撑爆预算；若按 `tier==='core'` 收集，切片 2 靠 `session-extraction` 写入的自然自我披露（如“对花生过敏”）会被 `engine.js:515`（`CORE_TIER_FORBIDDEN`）硬拒绝进 `core`，导致 A 首个主打体验（`A-claude.md:39`）根本无法入卡。
- **严重度**：**致命（Blocker）**

### A-2 · E3 “反证 256t 核心卡（跌到 2/60、33/60）”实为脚本排序与黑洞丢弃 Bug 制造的稻草人
- **代码/实验位置**：`experiments/A/e3-corpus.mjs:8,15-44`；`experiments/A/e3-recall.mjs:38-45,126-139,160,168`；`experiments/A/e3-queries.mjs:53,71`；`experiments/A/results/e3.txt:18,20,28,30`；`reports/A-claude.md:29,193`。
- **反例 / 失败条件**：
  1. **字母序 ID 偏置挤杀真实画像**：`e3-corpus.mjs:8` 把 70 条全标为 `tier:'detail'`（无一标 `core`），而 `e3-recall.mjs:38-45` 生成的 filler ID 为 `F0000–F1499`（15% 为 `kind:'profile', type:'preference'`）。`profileCard()`（`:128-129`）按 `PRIORITY` + `a.id.localeCompare(b.id)` 排序，字母 `'F'` 全部排在真实画像 `'P01–P30'` 之前！在 `+300/+1500` 填充时，37/218 条垃圾 `Fxxxx` 把 27/30 真实画像全挤出 426 字上限，仅 `constraint` 类 `P10` 幸存（且因 `P10` 在 `implicit` 被重复测 2 次，刚好凑出 `2/60`）。
  2. **M3a 截断项被永久丢弃而非退回召回池**：`e3-recall.mjs:160,168` 用 `rest = memories.filter(x => x.kind !== 'profile')` 喂给 `lexicalCurrent`，导致被 256t 卡截断的画像**既不在卡里也不在动态召回池里**，直接蒸发（公然违背 A 自己在 `:193` 写的“溢出项留给召回”），这才制造出 M3a（33/60）反不如 M0（36/60）的虚假灾难。
- **严重度**：**致命（Blocker）**

### A-3 · E3 语料“卡覆盖率虚高”，且系统性低估暴露面、工作场景干扰与真实多模型成本
- **代码/实验位置**：`experiments/A/e3-corpus.mjs:8,13-89`；`experiments/A/e3-queries.mjs:10-72`；`experiments/A/results/e3.txt:14,34,46-85`；`reports/A-claude.md:85,174,183`；`reviews/legacy-evidence.md:16`（L1 `arXiv:2610.34073`）。
- **反例 / 失败条件**：
  1. **54.3% 语料无条件硬塞换来的虚高分数**：70 条基座中 `profile(30) + open_loop(8) = 38` 条（54.3%）被 M6 无条件全灌，对应 60 问里 32 问（53.3%；其中 `implicit` 20 问占 **16 问=80%** 且 `P05/P10` 各测两次）。对照 `e3.txt:46-85` 失败清单，M6 相对 M0 在 paraphrase（+7）和 implicit（+12）上的全部 +19 增益 **100% 来自倾倒 `P*/open_loop`**，对项目/事件记忆 `J*/E*` **零增益**。
  2. **零拒答、零冲突、零工作干扰实测**：E3 全库硬编码 `scope:'global'`，含 **0 道拒答题、0 道时态/纠错冲突题、0 次真实回答评测**；A 自己承认 H2（整卡是否损害编码/工作任务）当前证据为“无”（`A-claude.md:174`），无视 L1（Memory Tax）揭示的无关上下文负净值风险。
  3. **暴露面暴涨 107× 与单模型低价幻觉**：`+1500` 时 M6 每轮发云端 **257.9 条**（M0 仅 2.4 条），用户问一句“测试命令怎么跑”也会把妻女姓名、腰椎病史、母亲手术、家庭住址全量发往云端；A 仅按 `deepseek-flash` 估算 `$0.0006/req`（`:85`），未计 `deepseek-pro`（未命中高 4.4×）或可替换昂贵主模型，也未计入重编追加膨胀。
- **严重度**：**致命（High-Blocker）**

### A-4 · 核查真实源码 `packages/dsh-memory/index.js:544-601`：冻结 `systemPrompt.section` 存在四重真实实现隐患
- **代码/实验位置**：`packages/dsh-memory/index.js:446-449,544-601,624,648,671-697`；`packages/dsh-memory/host/injection.js:10-13,259-281`；`packages/dsh-memory/host/inference-guard.js:85,133-139,177-198`；`packages/memory-engine/src/engine.js:452-466`；`packages/memory-engine/src/handles.js:19,69-80`；`reports/A-claude.md:72,184,194`；`reviews/legacy-evidence.md:28`（L13）。
- **反例 / 失败条件**：
  1. **多会话与切换 workspace 失真**：现行 `index.js:544-551` 的 `section` 是全局静态串，所有 `sessionId`、`workspaceId`、`promptScopes`、B3 `canInjectForSession`、及 `suppressed` 过滤均耦合在 `context` 回调（`:558-600`）。动态 `section` 回调未在真实 DSH `0.2.2-rc.5` 实测（L13）；且若同会话切换 `workspaceId`（`:573,577`），冻结卡要么跨区泄漏/漏注项目约束，要么被迫解冻破坏前缀稳定；若 Turn 1 时 `injection.snapshot.at` 尚未就绪（`:576`），会冻结空卡或破坏首轮冻结。
  2. **rc.5 遗忘/纠错引发整份 System Prompt 重复追加且无法撤回**：A 自承锁定宿主 `0.2.2-rc.5` 的 `runtime-context.ts:64-72` 在 section 变化时**追加整份渲染后的 system prompt**（非增量 diff，`A-claude.md:72`）。用户经工具（`:624`）或 HTTP UI（`:648`）遗忘/纠错卡内条目时，既无法清除早期轮次原文（`:184`），还会把整份 1.5k–2k+ system prompt 重发进对话历史。
  3. **CAS 句柄契约断裂或 LRU 静默失效**：`engine.js:461` 仅对 `tier==='core'` 预注册句柄。卡内 30–250 条若不挂句柄，会话内纠错/遗忘必须多耗一轮 `memory_search`；若全挂句柄，单卡即占满 `HandleStore` 512 上限（`handles.js:19,69`）近半，几次搜索后早期卡句柄被 LRU 静默驱逐报 `HANDLE_UNKNOWN`，但冻结卡文本仍展示死句柄。
  4. **`local-only` 出站逃逸盲区与 Step-1 污点爆炸**：`inference-guard.js:85` 的 `memoryMarker` 仅识别旧 header 与 `[MDH]#...~...`，不识别新 `dsh-memory:card`；漏改即逃逸。即便补齐 `markTainted`（`index.js:587`），首轮无条件塞 1.5k 卡会让**每个本地会话在 Step 1 即永久标污**，做完纯代码问答也无法切换远程模型。
- **严重度**：**高危（High）**

---

## 3. 对 B / C / D 在上下文与召回上的致命漏洞

### 提案 B（SQLite FTS5 v2 CJK-Hybrid + 350–550t 冻结卡 + 每轮非系统动态召回）
1. **L12 高频专名 IDF 误杀与 `c1_*` 单字误召回并存**（`reports/B-gemini.md:42,127,136`；`reviews/legacy-evidence.md:27`）：B 用库内 BM25 + 最低得分门槛做拒答。单用户千条记忆中，核心专名（用户名“阿锋”、主项目“license-guard”）若 $df/N \ge 30\%$，IDF 趋近 0 被压杀至门槛下；另一端 `content_unigrams (c1_*)` 单字索引制造大量字面碰撞，B 自身 Exp 1 在仅 120 条上就发生 **3 条未提及拒答误召回**（“柯基犬”“量子物理公式”“妈妈生日”）。
2. **零字面重叠天花板靠未验证“上位词标签”硬兜**（`B-gemini.md:127,136`）：B 自身 44 题集已漏检“住在哪个城市和区域”→“上海浦东张江”；提议写时补上位词标签（`["上海","居住城市"]`）无任何模型实测，且无法覆盖隐式场景（“点外卖”→“花生过敏”）。
3. **零仓内 Node 实测 + 误诊 DSH 接口 + L11 崩库竞态**（`B-gemini.md:17,23,52,98,159,168,189`；`projection.js:130-155`；`legacy-evidence.md:26,33`）：B 未读 `host/retrieval.js` 与 DSH 源码、未跑 Node 测试，把已是 user-role 快照的 `systemPrompt.context` 误诊为“每轮重写 system prompt”，且设 `visibilityEpoch` 递增即重编冻结卡（`:52`——任何无关 `detail` 写入都击穿 KV 缓存！）；“删 `.sqlite` 后 `rebuild()`”直接触发 L11 Windows `EBUSY/EPERM` 文件锁与 `projection.js:153` 无条件 ack outbox 丢提交；其“工作/陪伴双模式”违背 `v3-final.md:190`，且核心引证与旧报告同源（L18 不计独立票）。

### 提案 C（写时 `retrieval_cues` + 读时改写 V5/V6 预言机 + `tags` vs Schema）
1. **严重预言机作弊与因果倒置的靶标泄漏**（`experiments/C/exp2-retrieval.mjs:22-68,199-233`；`exp2-result.json:173-203`）：
   - **V5 写时线索**：15 个主题里 **14/15** 的 `CUES` 直接反向抄写了 `paraphraseQuery` 中的精确词面（`脚本`/`提神`/`孩子`/`时区`/`力量`/`IDE`/`秋天`/`汤面`/`叫醒`/`地库`/`疫苗`/`扣款`/`空档`/`出差`），唯一未抄写 `'点菜'` 的 `allergy` 正是 V5 唯一失败例（14/15 = 0.933）。
   - **V6 读时改写**：`QUERY_EXPANSION`（`:217-233`）直接把**检索前不可能知道的记忆答案**写入改写查询——如“点菜能点宫保鸡丁吗”凭空扩出 `花生`、“地库里哪台是我的”凭空扩出 `Model 3`、“毛孩子要不要打疫苗”凭空扩出 `猫 团子`、“出差带常用药”凭空扩出 `氨氯地平`。这属于因果不可能的测试集泄漏，且 0 真实 LLM 验证。
2. **线索放大冲突/噪声 + 门槛误杀短查询**（`exp2-result.json:181,184`；`C-deepseek.md:75,77,194`）：即便用预言机，V5 仍把 `conflictBothInjected` 从 5/15 推爆至 **13/15**、`falseInjectionRate` 升至 **0.067**；V6 未命中时强制多走一轮完整 LLM 工具往返；Baseline-0 的“≥2 不重叠 bigram”会误杀所有 2–3 字短查询（如“老周是谁？”仅 1 个 bigram→零召回），且 IDF 同踩 L12。
3. **`tags` 污染与 Schema 爆炸两难**（`C-deepseek.md:71,193,258`；`schema.js:9,102-107,182`；`tools.js:45,126-127`；`engine.js:69`）：过渡塞 `tags` 受 20 条上限约束、污染 UI 与聚类、在 `UPDATE` 时被覆写且用户删标签即毁召回；新增 `retrieval_cues` 需升 `SCHEMA_VERSION`（旧 writer 强拒写）、改 `tools.js` 严校验与全链导出，为预言机假设付出过高破坏半径。

### 提案 D（Context Broker 按需路由 + 证据包）
1. **元数据税致字符暴涨 2.76× 且无硬预算钳制**（`experiments/D/context-experiment.mjs:188-211`；`context-results.json:13,25,155`）：原型无总字符上限，将 12 字正文“2026 年起用户住在北京”包装为 **234 字**（94.9% 为 ASCII 字段样板），总字符 1020→2815（**2.76×**）。报告宣称的紧凑格式（`D-kimi.md:211-218`）未经实验验证，按模板每条仍需 ~110–140 字元数据，在 800 字预算下仅能塞 3–4 条。
2. **`correction-meta` 漏当前对照的精确 Bug + 正则路由结构性脆弱**（`context-experiment.mjs:98,126-145,172-185`；`context-results.json:45-49,197-233`）：
   - `:175` 对同 `slot_key` 当前记录 `city-beijing-current` 误过 `ranked(..., query)`（`:155` 要求 `lexical > 0`），因问句“之前是不是错把我记成上海了？”不含“北京”而被过滤。
   - 更致命的是 `route()`（`:138-145`）硬编码正则：“随便聊聊晚上吃什么”误入 `casual` 清空过敏约束；“写个校验手机号的正则”误触 `private` 全阻断；“安排杭州出差晚饭”落入 `open-loop` 丢弃偏好禁忌；`asOf()`（`:126-136`）不认相对时间且把未来“2027 年 5 月考试”误路由进 `historical`；E1 仅 10 道高字面重叠题仍漏进 2 条 filler（因单 bigram `"项目"`），使用非 schema 字段 `open_loop/due_at/inferred`（`:31-32,77`），且零缓解 KV 缓存抖动与改写盲区。

---

## 4. 真正影响架构决策的最小争议（≤2 条）与最小证伪实验

### 争议 1：核心卡预算与冻结位置——“极薄约束卡（≤256–400t，仅 `tier=core`）+ 窄动态召回” vs “中/宽画像卡（~1–1.5k t）”
- **决策分歧**：是否打破 `v3-final.md:148` 预算与最小暴露承诺，用宽常驻卡换隐式题召回，并承受云端暴露面放大、工作干扰（L1）、`local-only` 首轮标污与 DSH rc.5 遗忘整包追加代价。
- **最小可执行证伪实验**：由非提案作者编写 120 题多 workspace 合成集（30 隐式、30 改写、20 纯编码无记忆干扰、20 拒答、20 时态/冲突 + 1,500 条无 ID 偏置 filler，**修复 M3a 溢出项退回召回池**），在等 token 预算下用真实单主模型端到端对照：极薄核心卡（256t，仅 `constraint`/核心身份）+ 召回 vs 宽画像卡（1.5k 硬截断）+ 召回；同时在真实 DSH `0.2.2-rc.5` 测 20 轮含中途遗忘的 `prompt_cache_hit_tokens` 与追加 token 增量。

### 争议 2：低重叠中文改写召回的最小有效路径——“FTS5 v2（CJK bigram + 专名 IDF 下界 + slot/双时态）” vs “真实模型写时线索/读时改写” vs “可选 24MB 本地向量 RRF”
- **决策分歧**：去掉 C 的预言机作弊与 B 的单字误召回后，纯词法、真实单模型线索/改写、轻本地向量三者在零重叠改写、高频专名（L12）与拒答误注上的真实帕累托前沿。
- **最小可执行证伪实验**：在 Node v24 + 内置 `node:sqlite` 上构建 200+ 条含高频专名（$df/N=35\%$）、双时态、同 slot 冲突与 30 拒答/30 零重叠改写查询集，同测：(a) FTS5 v2（仅 bigram+ASCII，加专名 IDF 下界防 L12）+ slot winner；(b) 真实单主模型**盲生成** 3 线索 / 盲改写（严禁见测试集）；(c) `bge-small-zh-v1.5` q8 RRF。统一报 Recall@6、专名 Recall、无答案误注率、冲突并存率与 p95 延迟。

---

## 5. 可保留组合的局部设计与推翻我判断的实证条件

### 值得保留 / 组合的局部设计
1. **冻结极薄核心卡（融合 A/B，严守 `v3-final.md`）**：严格限定 `tier==='core'`、硬预算 ≤256–400t（仅硬约束与极薄核心身份），避免幽灵 `kind` 字段、保住 `preloadSessionHandles` 契约与低暴露面；仅当卡内成员发生遗忘/变更/切 workspace 时重编（绝不绑全库 `visibilityEpoch`）。
2. **SQLite FTS5 v2 + 双时态/纠错重定向（修正后的 B/D）**：去掉 `c1_*` 单字列以压低误召回、加高频专名 IDF 下界防 L12，并严格按 `v3-final.md:156-159`（L11）采用 Windows 版本化切代（`catalog.sqlite` + `index-v<gen>.sqlite`）与仅 ack 已覆盖 outbox。
3. **紧凑读时注入卫生（融合 C/D）**：保留极简绝对核验日期（如 `[2026-11]`）、`slot_key` winner 去冲突、纠正元查询同 slot 无词法门槛带入当前对照、结构化数据围栏，且元信息纳入硬字符预算。
4. **保守伦理与零后台边界（A/C/D 与 L2/L4 一致）**：不做持久连续情绪寄存器、不做图扩散、不做无确认后台 LLM 巩固；可吸收 A 的 E1c 显式遗忘短语补齐（须经第三方留出负例复验）。

### 什么实证结果会推翻我当前判断
- **推翻我对 A 宽卡路线的否决**：修复 M3a 溢出退回与 ID 排序 Bug 后，第三方真实单主模型盲测证明 1.5k 冻结卡较“≤300t 约束小卡 + 召回”端到端回答准确率净增 **≥10 个百分点**、纯编码工作任务通过率回退 **≤2%**、真实 DSH rc.5 缓存命中率 **≥80%**，且用户书面批准放宽暴露面与新增 schema 分类字段。
- **推翻我对 C 写时线索的否决**：真实主模型（零测试集泄漏）盲生成写时线索在零重叠改写题上使 Recall@6 提升 **≥+30 个百分点**、无答案误注率 **≤10%**、且不污染用户 `tags` 与冲突率。
- **推翻“纯词法 FTS5 v2 作首版足够”判断**：带专名 IDF 下界的 FTS5 v2 在统一真实中文改写集上 Top-5 召回 **<75%** 或拒答误注 **>10%**，则必须立项评估可选本地小向量 RRF。
