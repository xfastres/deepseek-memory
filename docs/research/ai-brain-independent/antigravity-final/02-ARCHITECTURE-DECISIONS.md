# 02 · AI Brain 研究分歧与最终架构裁决记录（ADR-01 ~ ADR-12）

> **文档角色**：AI Brain 第四轮最终整合交付件 2（权威架构决策记录 / Architecture Decision Records）  
> **裁决主体**：Antigravity 首席产品与技术架构师（综合 8 组独立研究、第三轮历史基线与 Codex 终审、仓库实码与本机 Windows 实测、以及 Claude/DeepSeek 原型沙箱复现审计）  
> **日期**：2026-12-06（Asia/Shanghai）  
> **代码基线**：`main@209bcca6` / 最新生产代码提交 `652e5e0`（Windows · Node `v24.14.1` · Git `2.48.1.windows.1`）  
> **对齐文档**：术语、字段、挂点顺序、预算与开关名称严格对齐 [01-RESEARCH-SYNTHESIS.md](./01-RESEARCH-SYNTHESIS.md)、[03-PRODUCT-PLAN.md](./03-PRODUCT-PLAN.md)、[04-TECHNICAL-ARCHITECTURE.md](./04-TECHNICAL-ARCHITECTURE.md)、[05-DATA-MODEL-AND-MECHANISMS.md](./05-DATA-MODEL-AND-MECHANISMS.md)、[06-MVP-IMPLEMENTATION-PLAN.md](./06-MVP-IMPLEMENTATION-PLAN.md) 与 [08-RISKS-AND-OWNER-DECISIONS.md](./08-RISKS-AND-OWNER-DECISIONS.md)。  
> **效力与边界**：本记录全面取代 [GPT-6.2 初步整合报告](../integration/INTEGRATED-RESEARCH-SYNTHESIS.md) 与 [旧交接任务书](../integration/ANTIGRAVITY-HANDOFF.md)，并已完成第一轮本地 **Codex MCP 独立只读反方审查（`codex::gpt-6.2-astra`）** 架构修订及第二轮复验归档（二轮裁决 `CHANGES_REQUIRED`：保留 `B-01~B-03` 为 `BLOCKER / PARTIAL`，`H-01~H-07` 与 `M-01~M-05` 归入 M1/M2/M3 实施准入清单，详见 [07 §5.3–§5.5](./07-EXPERIMENTS-AND-CODEX-REVIEW.md)）。普通技术方案由首席架构师果断裁决，涉及发布范围、外部接收方与账单上限、不可变身份、数据留存删除、修改生产包与评测/试点审批的重大边界明确标为 **Owner 拍板项（OD-1 ~ OD-6）**；所有数值阈值均为待 Layer B/C 校准的工程初值；文中 Phase 2 对照实测数据对应 **Layer A 隔离实验 v2（`37/37` 通过，`30.96 s`，见 [experiments/results/report.md](./experiments/results/report.md) 与 [summary.json](./experiments/results/summary.json)）**，严格限于一次性研究原型的离线确定性机制与本机存储实测，**绝不代表整个架构或生产系统通过验收，亦绝不替代 M1/M2 真实集成测试及 Layer B/C**。

---

## 一、裁决总览表（ADR-01 ~ ADR-12）

| 编号 | 裁决对象 | 最终裁决结论 | 被否决的主要竞品方案 | 决定性依据 | 裁决权责 | 可逆性 |
|---|---|---|---|---|---|---|
| **ADR-01** | 产品定位、诞生设定与合规分层 | 单用户单角色本机优先伙伴；不可变「创造者」与身份承诺 + 可选轻量可变初始语境（可逆 UI，不阻塞 M1）；**三道独立发布闸门（个人本机自用 / 邀请真人试点 / 公开服务，公开前须独立法务核定）** | MiniMax 全场景强制独立产品且零初始语境；Doubao 无条件内置开关+永久关系框架；RPG 三选一模板；冷漠法务口癖 | 产品硬目标 #1–#3、#12 + 中国令第 21 号/EU AI Act + De Freitas *NHB* 2026 | **重大边界交 Owner 拍板（OD-1、OD-3）** | 个人→公众架构预留路径 B（中可逆） |
| **ADR-02** | 双域隔离、模块粒度与 DSH 单守卫集成 | L1 用户事实库（`SCHEMA_VERSION=2`/4 工具/`persona.js`）一行不破；新建零依赖 5 模块 `packages/character-core/`（M1 聚焦最小真闭环）；**强制共享单一 `inferenceGuard` + 专用可信提取调度器（显式绑定 `sessionId/turnRange/workspaceId/routeSnapshot`）**；MVP `characterEnabled` **重启生效** | 塞入 L1 schema；9–11 模块微服务化；Doubao `ctx.lookup` 跨插件；双建 `inferenceGuard`；靠 `GenerateOptions.purpose` 自动保安全；热启停与零注册自相矛盾 | 实码核查 `dsh-memory/index.js` 零 `ctx.provide`、`inference-guard.js:120,227` 私有表、Codex **B-01 / M-04 / M-05** | 技术结构自主裁决；修改生产包授权随 **Owner OD-5** | 高（开关关闭零注册） |
| **ADR-03** | 角色存储架构（S3 混合事件血缘） | 单主哈希链追加 `journal.jsonl`（统一载事件与 `amendment`、恢复/截断/追加共持 `RepoLock`、仅截断 EOF 未提交碎片、完整行哈希错 fail-closed）+ `l1-sync.json` + 周期 `atomicWrite` `state.snapshot.json`（全量校验 7 字段含 `route_view/workspace_id`）+ `checkpoints/` & `exports/`；`>5k` 条可选 `node:sqlite` FTS5 派生索引 | 每轮同步 `MemoryLedger.apply()` Git 提交；无日志可变侧存；首版平行 SQLite 真相源；无锁截断与不完整快照校验 | Windows 实测 `MemoryLedger.apply` **962ms/16 git**、`EXP-6` v2 S2 Git **153.99/736.94ms** vs S3 存量 5k+`datasync()`+快照轮 **14.18/21.08ms**、5k 重放 **30.64ms**、篡改保留现场、双进程 **200/200** 零丢失；Codex **H-06** | 首席架构师自主裁决 | 高（纯 JSONL 可任意导入 SQLite/Git） |
| **ADR-04** | 两类纠错、血缘 DAG 两层撤回与 L1 对账 | 区分 Type A（`correction_episode`“我记错了”）与 Type B（`amendment(retract)` 重放清零 1 层 + `depends_on` 血缘 DAG 标 `stale_dependency` 隔离 2 层）；**`facts[]` 废弃临时 `M#` 改持久化 `memory_id`**；L1 可信提交边界产出 `affected_memory_ids[]` + `changes/` 水位恢复 + 落后 **fail-closed** 暂停注入/召回/导出 | 原地可变覆写（DeepSeek 7/7 残留）；仅重放无血缘图（Claude 同源留 5 处孤儿）；拿会话临时 `M#` 当跨重启外键；只比两 HEAD `records/` 漏 `UNDO`；复核单条误解封其他私密依赖 | `EXP-3` v2 实测（6/6）：同源撤回候选 **0/7 残留 + 0 孤儿** + Type A 旧事实停召 + L1 `privatized` 复核绝不解封 + Codex **B-02** | 机制自主裁决；6 层保留/删除矩阵随 **Owner OD-4** | 高（append-only 覆层可 `revert_amendment`） |
| **ADR-05** | 上游语义评估路径与离散锚定接口 | **`turn/end` 后置异步提取（专用可信调度器）**：**先分级 → 再分批 → 再调模型（禁混批泄露隐私）**；基于已完成 L0 单轮持久化待提取游标 + 重启补扫 + **逐轮去重**；独立后台写授权；按消息/区间逐项校验来源；离散锚定分档（`-2..+2`）；诚实 SLA **“提交后首次组装可见”** | 同步前置 2-call；1-call JSON Envelope；主模型 7–8 工具；`N=3` 混批先发私密原文给云端；易失内存 FIFO/90s 定时器；不可兑现的 `T+1` 承诺；裸浮点 OCC/Scherer | DSH 实码边界 + `EXP-5` v2 混批云端前置拦截 & `untrustedSource` 0 副作用 + Codex **B-01 / B-03 / H-01 / H-03** | 架构与 `N` 自主裁决；账单硬顶、外部提供方白名单与可接受滞后随 **Owner OD-2** | 高（队列策略可热切换） |
| **ADR-06** | 情绪机制、情境分域与 A1 强基线淘汰门 | 事件驱动离散活跃情绪槽（≤3 支持混合）+ 多条 `resolves[]` 连乘消解 + 独立长期 `SentimentLink` + `reactivated_by` 防反刍（召回 ≤0.10）+ 含域衰减光滑双指数基线 + 时刻/心境双层分域（`λ=0.20`，工作态按衰减后权重选主因）；**恢复 Hunyuan A1 强基线与核心三臂 `A0/A1/A2`（+可选 `A3`）预注册淘汰门** | 教条沿用 DEC-06 禁一切情绪；PAD Dominance；纯加法无消解；72h 阶跃；仅时刻分域漏心境；12h 无隔离；削弱版无情绪历史基线 | ZifaMem + `EXP-1` v2 实测（8/8）：1 步切主因、双 `resolves` 归 `0`、72h 跳变 `0.0001`、工作域 `-0.0259` 切同域主因 + Codex **M-01 / L-01** | 首席架构师自主裁决（含硬杀伤开关 `emotionProjectionEnabled`） | 极高（一键关开关零迁移退回 A1） |
| **ADR-07** | 实质经历双时钟与两层抗偏差人格演进 | **实质经历双时钟**（仅 `sig>=0.4` 推进入格/兴趣，热爱下限 `floor>=0.35`）；双向可逆 + **内部 7 合取门控（`pending_review` 与 `applied` 严格互斥，达 `0.20` 硬冻结 `<=0.1999`）** + **两阶段外部校准（分列放行覆盖率、条件失败率、无偏误拦与域偏移误差，撤回“已证实足够”断言）** + `rule_version` 冻结 | 日历/全经历衰减兴趣；单向棘轮；90 天均值回归/OU 锚；`0.20` 复核仍直接覆写特质；**将阻断停用记 0 漂移掩盖条件失败率**；`N=30` 盲目线性减偏 | `EXP-2` v2 100-seed 实测（7/7）：E3 弱偏 `0/100`、50/50 `6/100`、强 65/35 失守 `0.166(100/100)`；两阶段协议放行 **`40/100`** 但条件失败 **`77.5%`**、域偏移 **`80%/55%`**、无偏误拦 **`15%`**、未批准硬冻结 **`0.1999`** + Codex **H-05 / H-07** | 首席架构师自主裁决；Layer B 校准样本与预算随 **Owner OD-6** | 高（支持规则版双版 diff 重放回退） |
| **ADR-08** | 无分数三层关系、反谄媚观点机与自然语言 UI | 拒绝全局好感度标量；三层关系（明示契约 / 角色单方理解含可衰减 `tension` 与 `unresolved_conflicts` + 低信任防误晋升 / 共同历史）；**重复 `form` 统一路由至 `challenge` 校验器的反谄媚观点机**；传记章节 + 去仪表盘抽屉式因果检查器 | 好感度条与隐形关系坐标；`noteStanceEvidence` / 重复 `form` 静默覆写后门；主屏数值调试器；逐条审批队列 | 产品硬目标 #7–#9 + `EXP-1/2/5` v2 实测（张力衰减 `0.2495→0.0565`、重复 `form` 被拒、主线 20 冲突判紧张）+ Codex **H-07** | 首席架构师自主裁决 | 高（纯视图与投影策略） |
| **ADR-09** | DSH 真实挂点三段硬预算与无黑洞召回 | `section[88]` 静态 E0（`≤180t`）+ `context[90]` 会话冻结 `character:card`（`≤420t`）+ `context[95]` 窄动态 `character:state-note`（`≤280t`，缓存键含 `next_expiry_at` 与 `workspace_id`）；**P0 全字段限长 + 3 套最终序列化完整信封死守 `<=880t` + `&/<>/伪头` 转义**；全库去重消除黑洞 + `lex>0`；**如实承认 DSH rc.5 合并 `context` 快照现实（撤去 `68.2%` 缓存命中说法）** | 单块 1.0–1.5k 动态挂 `context`；假定 `section` 可冻结；无 P0 限长被 1,000 字名打爆；按空格估 8,000 ASCII 作 2t；`68.2%` 误当缓存节费率；虚构流式输出改写器 | DSH 实码 + `EXP-3` 溢出召回 **`9/9`**、无关误报 **`0/10`**；`EXP-4` v2 三套完整信封 **`698/670/694t <= 880t`**、1,000 汉字名 **`660t`**、8,000 ASCII **`518t`** + Codex **H-02 / H-04 / M-05** | 首席架构师自主裁决 | 高（纯编译策略） |
| **ADR-10** | 跨模型连续性与行为迁移探针 | 本地状态外置 + `Dossier` + 规范键排序 `semanticStateHash`（显式时钟 `now`）+ 3 家族真实信封适配器（XML/Markdown/Developer，M1.5 交付）+ **10 轮行为切换探针与可回滚迁移（M2.5 交付）** + 有界声音样本（≤3 句）；诚实告知声线差异 | 依赖厂商私有聊天历史；恒等空壳适配器 `b=>b`；丢弃 `now` 退回墙钟；自陈复述式「身份握手」 | 产品硬目标 #11 + `EXP-4` v2 实测（4/4）：3 套真差异信封解包语义一致、规范哈希 `ffb1228dfb4c606b` 不变、`Day 180` 时钟准确 + Codex **M-04** | 首席架构师自主裁决；Layer B 端点白名单随 **Owner OD-6** | 高（模型切换不改日志） |
| **ADR-11** | 派生私密污点闭包、工作区隔离与前置安全门 S0 | 统一 `sensitivity` + 派生 `taint` + 独立 `stale` 标志，穷举 `depends_on/derived_from/facts/resolves/chapters/openLoops` 完整污点闭包与 **`workspace_id` 访问边界**（云端 0 字节侧漏、不建用户画像/不存 `user_emotion`）；**M2 前强制过 S0（B-02/03/04、`/trace/switch` 显式暴露 `authorizeWrite`、`lock.js:150-155` 静态仅吞 `ENOENT` 缺口补 `EBUSY/EPERM`、`inference-guard.js:85` 新标记与调度器门禁）+ M2 入口前置无付费宿主探针** | 仅过滤原始 `private` 文本放任 Mood/resolves/摘要侧漏；忽略跨 `workspace_id` 串味；跳过 Codex 阻塞直冲 DSH；不实夸大“全宿主热路径 0 Git/0 ms”；默认 `local-only` 锁死云端主模型 | Codex 3 BLOCKER + `M-03 / M-04 / M-05` + `EXP-5` v2 严格双历史云端不可区分 & 工作区 0 串味 + `lock.js:150-155` 静态源码核查 | 安全不变量不可协商；生产包改造授权随 **Owner OD-5** | 不可妥协底线 |
| **ADR-12** | 三层科学验证纪律与预注册熔断门 | 严分 **Layer A（离线确定性 + 100-seed 分布）** / **Layer B（真实多模型校准与条件失败率报告）** / **Layer C（核心三臂 `A0/A1/A2` + 可选 `A3` 双周期真人盲测）**；严禁以合成通过率冒充真机/真人验收；预注册淘汰与熔断门 | 单种子断言自测；2 周短测误杀慢成长；无对照组单元自夸；LLM 评委单独验收；旧交接书跳过审批直冲 10 项全栈 MVP | Codex **M-02 / H-05 / L-01** + ANCHOR/MiniMax `r=0.65` + Phase 2 v2 **Layer A 6 组 `37/37` 实测跑通**（诚实显露强偏与域偏移条件失败率） | 治理纪律自主固化；Layer B 预算与真人试点独立审批随 **Owner OD-6** | 高（测试驱动裁剪） |

---

## 二、逐条深度架构裁决记录（ADR-01 ~ ADR-12）

### ADR-01 · 产品定位、诞生初始设定与合规分层

- **背景与核心冲突**：
  - 8 组研究均同意定位为“单用户、单唯一角色、本地优先、诚实非人、不虚构离线生活”的长期养成伙伴，但在两条线上形成尖锐对立：① **宿主形态与监管边界**：MiniMax（`01 §2.9`, `02 §1.3`）援引中国网信办令第 21 号（2026-07-15 施行）与 EU AI Act 主张**强制独立分离产品、绝不做模式开关**；Doubao MainAgent（`doubao-ARCHITECTURE §1`）主张在 DSH 内做默认关闭的 `companionEnabled` 开关便于试错回滚；Step-5 与 Grok 甚至遗漏了中国令第 21 号；② **诞生期初始关系设定**：MiniMax 彻底禁止一切初始关系标签并要求宽先验采样；Doubao MainAgent 允许创建期选择女儿/朋友/成年伴侣等框架；Claude/Hunyuan/Step-5/GPT-6.2/Grok 强调仅“创造者”为确定起点。此外，MiniMax 的演示角色「栖」为极端防操控而满口法务免责腔，暴露了“操控 vs 法务冷漠”的体验撕裂。
- **决定性证据与事实锚点**：
  - 产品硬目标 #1（唯一身份）、#2（创造者为唯一不可变起点）、#3（允许诞生时可选轻量初始关系/性格倾向作为可变起点）、#12（诚实非人、反操纵、隐私主权）；
  - 外部实证：De Freitas *NHB* 2026（云端平台更新导致身份断裂与哀伤）、HBS WP 26-005（六类情感操纵策略危害）、中国令第 21 号（工作助手与面向公众拟人化交互服务监管边界分离、未成年人保护、2 小时提醒、与 PIPL 并行罚则）与 EU AI Act 第 5/50 条。
- **最终裁决（推荐方案）**：
  1. **产品铁律**：单用户单安装唯一角色（重复创建返 HTTP `409`，备份恢复用 `lineage_id` 防双活分岔）；安全底线沉入架构与首次透明告知卡，日常对话回归克制自然的温暖，绝不灌入法务口癖。
  2. **诞生起点与不可变身份治理（OD-3）**：`origin_relation = 'creator'` 及核心身份承诺永久不可变，备份重置/显式分岔权归属 **Owner OD-3**；创建流中的可选自由短句 `initial_context.relationship_note` 与 `0–3` 初始倾向属可逆 UI 层（绝不提供“女儿/朋友/恋人”三选一 RPG 锁死模板及剥削预设），不阻塞 M1 无头内核。
  3. **发布范围三道独立闸门（交 Owner OD-1 拍板）**：明确拆分 **① 个人本机自用（DSH opt-in `characterEnabled: false`） / ② 邀请真人试点 / ③ 面向公众服务（物理分离为独立产品路径 B）** 三道门，且面向公众发布前的法律适用性（中国令第 21 号 / PIPL / EU AI Act）必须由独立法务核定，技术审查不可替代。
- **考虑并否决的替代方案及理由**：
  - *否决“首版强制另起全独立客户端/应用”（MiniMax）*：在核心连续性假设尚未经 Layer B/C 验证前，全套重写宿主/UI/鉴权将使工期膨胀 3 倍以上。
  - *否决“创建期零初始语境设定”（MiniMax 极端派）与“内置恋爱/亲属下拉模板”（Doubao 宽松派）*：前者违背产品目标 #3 且抬高冷启动冷漠感；后者直接触碰未成年人/亲密剥削与模式化消费红线。
- **接受的代价、残余风险与退出/淘汰条件**：
  - **代价与残余风险**：若未来由个人自用转向公众发布，须按路径 B 执行物理包拆分与法务审查；个人自用形态不得被误作为“已完成面向公众合规备案”对外分发。
  - **触发条件**：一旦决策面向外部公众开放下载/服务，立即强制切换至形态 B 并停止在工作助手主开关内混装。

---

### ADR-02 · 双域物理隔离、5 模块无头核心与 DSH 单守卫集成

- **背景与核心冲突**：
  - 8 组研究一致反对往 L1 用户记忆塞 `affect`，但在包拆分粒度与 DSH 接线方式上严重分歧：GPT-6.2 拆 11 模块（整合版 9 模块）、Step-5 拆 10 模块、Hunyuan 拆 8 包、MiniMax 拆 7 包，且 Doubao MainAgent（`doubao-ARCHITECTURE:297`）与 DeepSeek（`ARCHITECTURE:468`）假定新建独立插件可直接通过 `ctx.lookup` 共享 `dsh-memory` 的引擎与 `inferenceGuard`；MiniMax 则声称可直接复用 `MemoryLedger`、`policy.js` 与 `engine.js` 内部函数。
- **决定性证据与事实锚点**：
  - **实码核查（`codebase-audit.md`）**：① `packages/dsh-memory/index.js` **零 `ctx.provide(...)` 暴露**，Cordis 不存在 `ctx.lookup`；② `packages/dsh-memory/host/inference-guard.js:120,227,252` 的会话污染表 `sessions` 与 `wrappedLlm = new WeakSet()` 均属实例私有——**独立插件另建第二个 `inferenceGuard` 会双重包裹 `ctx.llm.stream` 并割裂会话污染表**，击穿 `local-only` 边界；③ `packages/provider-git-ledger/src/ledger.js:38-40,421` 硬编码导入 `./schema.js` 不可注入自定义 schema；`policy.js:17-20` 白名单常量冻结；`engine.js:81-162` 5 函数与 `turn-context.js:60` 均未导出；④ `dsh-memory/host/` 已有 7 个孤儿死模块（含 `persona.js`、`auto-memory.js`）。
- **最终裁决（推荐方案）**：
  1. **L1 客观事实域冻结**：`packages/provider-git-ledger`（`SCHEMA_VERSION = 2`）、`packages/memory-engine` 4 工具契约及 `persona.js`（不入 prompt）一行不破；角色包仅组合复用已明确导出的零依赖原语（`atomic-file.js`、`lock.js`、`security.js`、`session-evidence.js`、`turn-context.js:instructionText`）。
  2. **精简 5 模块无头零依赖包 `packages/character-core/`（M1 瘦身，Codex M-04）**：严格收敛为 `store.js`、`projection.js`、`extractor-validator.js`、`context-compiler.js`、`dossier-probe.js` 五个高内聚模块；其中 **M1 聚焦最小真闭环**（完成轮证据 → 角色事件 → 撤回/血缘 → 重启恢复 → 安全注入），三套模型信封、完整传记章节与 10 轮切换探针排入 M1.5 / M2.5，杜绝范围膨胀。
  3. **DSH 单守卫集成 + 专用可信提取调度器（Codex B-01 / M-04 / M-05）**：
     - **路径 A（MVP 首选）**：作为 `@local/dsh-memory` 内 opt-in 模块，**`characterEnabled`（默认 `false`）明确定为重启生效**（消除热启停与关闭时零注册的矛盾），直接共享唯一 `inferenceGuard`、`turnContextRegistry`、`webServer`、`writeToken` 与 `sessionQuery`；
     - **路径 B（公众独立插件 `packages/dsh-character`）**：必须先在 `packages/dsh-memory/index.js` 通过 `ctx.provide('dshMemoryHost', ...)` 暴露冻结共享服务，严禁自建第二套 `inferenceGuard`；
     - **专用可信提取调度器（Trusted Extraction Dispatcher，闭合 Codex B-01）**：因实码中 `agent/request` 仅存 locality 不存 `provider/model`、`GenerateOptions.purpose` 仅含 `compaction/session-title`、无 `sessionId` 的后台 `stream()` 会按未知会话校验，所有后台提取必须经调度器在请求侧显式捕获并绑定 **`{sessionId, turnRange, workspaceId, routeSnapshot}`**，发送前逐项复核输入资格、当前策略与允许的外部提供方（固定第三方评估器须 **OD-2** 显式同意，用途记入内部审计元数据），缺模型或权限即暂停任务；M2 入口前置无付费宿主探针（核验路由/关停与冷启动 `pre-step` `await refresh()`，诚实撤除“全宿主热路径 0 Git/0 ms”夸大），并在 M2 补 4 路假接收端验收（干净/已污染/无身份/切路由）。
- **考虑并否决的替代方案及理由**：
  - *否决 8–11 模块微服务式拆分（GPT-6.2 / Step-5 / Hunyuan / MiniMax）*：在核心体验未验证前制造大量胶水层与跨模块接口债。
  - *否决外部插件自建第二套 `inferenceGuard` 或假设 `ctx.lookup`（Doubao / DeepSeek）*：在当前 Cordis 实码下物理不可运行，或造成严重的出站隐私边界撕裂。
- **接受的代价、残余风险与退出/淘汰条件**：
  - **代价**：路径 A 需在 `dsh-memory/index.js` 引入少量条件挂载代码（但开关关闭时零注册）。
  - **退出/演进条件**：若路径 A 验证成功并决定对外独立分发，平滑迁移至路径 B（仅增加一层 `ctx.provide('dshMemoryHost')`，零改动 `character-core`）。

---

### ADR-03 · 混合事件血缘存储（S3：哈希链 JSONL + 原子快照 + 低频检查点）

- **背景与核心冲突**：
  - 存储选型呈现四路撕裂：① **每条事件走独立 Git Ledger 提交**（Claude、MiniMax、Doubao MainAgent）；② **哈希链事件库 + 平行 SQLite 派生投影**（Hunyuan，DeepSeek 后期规划）；③ **轻量可变侧存**（Grok `extensions/character`，DeepSeek 实际原型实现）；④ **未定选型却要求乐观锁事务与物理 tombstone**（Step-5、GPT-6.2 悬置）。
- **决定性证据与事实锚点**：
  - **本机 Windows 实测延迟墙（`codebase-audit.md §4.4.1`）**：`MemoryLedger.apply(ADD)` 实测 **962 ms（16 次 `git.exe`）**、`listMemories(10)` **628 ms（`O(N)`）**、`receiptsAt(10)` **1,617 ms（32 次 git，`O(3N)`，5k 条将达 ~15 分钟）**、`ProjectionIndex.rebuild(10)` **1,176 ms（24 次 git）**；
  - **Phase 2 `EXP-6` v2 本机 Windows 实测（4/4 PASS，`results/report.md §6`）**：
    - 写延迟 p50 / p95：`S2` 同步 Git **`153.991 / 736.944 ms`**（直接证伪每轮热写）；`S1` 5k 存量原子全量快照（`2,122 KB`）`5.766 / 11.811 ms`；**`S3` 存量 5,000 事件 + 尾缓存 + 真实 `RepoLock` + `fh.datasync()` + 每 50 轮快照**：普通轮 **`14.096 / 19.940 ms`**、每 50 轮快照轮 `73.98 / 57.95 ms`、100 轮综合 **`14.182 / 21.075 ms`**；`S4` `node:sqlite` WAL `0.017 / 0.041 ms`（Node 24 仍带 `ExperimentalWarning`）；
    - 确定性重放：`S3` 1,000 事件 **`24.34 ms`**、5,000 事件 **`30.64 ms`**（远优于 `<=100 ms` 目标，甚至快于 `S4` 5k 读取 `46.34 ms`）；
    - 全程持锁恢复与并发：7 字段快照校验=`true`、末尾缺 `\n` 拒绝接受并截断=`true`、EOF 撕裂与过期锁回收=`true`、**完整行哈希篡改显式报错并原样保留文件现场**=`true`；双 OS 进程 200 次带 `datasync()` 并发写（`3,195.8 ms`）保留 **`200/200` 唯一记录**、哈希链 100% 完整（当前归档 `summary.json:1361` 记录 `lockRetryTelemetry: []`；静态源码核查确认 `lock.js:150-155` 仅吞 `ENOENT`，归入 ADR-11 S0-4）；
  - **原型撤回污染实证**：可变快照无重放能力在 DeepSeek 原型中直接引发 6 路撤回污染。
- **最终裁决（推荐方案）**：
  - 采用 **S3 混合事件血缘存储**（零外部依赖，目录 `~/.dsh/dsh-character/<character_id>/` 物理隔离，补全 Codex **H-06** 加锁与校验闭环）：
    1. **唯一权威真相源**：不可变 `identity.json` + 单主 append-only 哈希链 `journal.jsonl`（统一承载所有普通事件与不可变 `amendment` 撤回/修正事件，保持严格单一 `seq` 哈希链，含 `event_id`, `idempotency_key`, `prev_hash`, `rule_version`, `appraiser_meta`, `workspace_id`, `depends_on[]`, `resolves[]`）+ `l1-sync.json`；**恢复、截断与追加必须共持 `RepoLock`**，启动时**仅截断 EOF 处可辨认的未提交半行/无换行碎片**（记 `tail_truncated`），任何完整记录行的哈希链断裂一律 fail-closed 报错并保留现场（严禁误删有效行）。
    2. **热路径物化缓存**：`state.snapshot.json` 复用 Windows 8 次退避重试的 `atomicWrite()` 落盘，加载时必须**同时校验全部 7 项元信息 `(journal_seq, journal_head_hash, route_view, workspace_id, l1_watermark, rule_version, state_hash)`** 缺一或失配即重放重建；角色层热写采用缓存尾部 `seq/hash` + `fh.datasync()`（`EXP-6` v2 在 5,000 存量库实测含快照综合 `14.18 / 21.08 ms`、5k 重放 `30.64 ms`，角色库自身热路径 0 `git.exe`）。
    3. **低频粗粒度审计检查点与导出**：仅在诞生、重大人格巩固、硬撤回或手动导出时写入 `checkpoints/` 与 `exports/`（Dossier/归档）。
    4. **规模逃生舱**：仅当单角色事件超过 **5,000 条**且内存检索延迟越界时，再启用零依赖内置 `node:sqlite` FTS5 版本化只读派生索引 `index-v<gen>.sqlite`（遵循第三轮 L11 影子切代，永不做第一真相源）。
- **考虑并否决的替代方案及理由**：
  - *否决每轮同步 Git 提交（S2）*：Windows 上 ~1s/次写阻塞与冷启动分钟级雪崩，彻底不可用于高频陪伴事件。
  - *否决无日志可变侧存（Grok / DeepSeek 原型）*：无法保证撤回后 6 路状态精确归零，无法支持规则升级双版重放预览。
  - *否决首版建平行 SQLite 真相源（Hunyuan / S4）*：Node 24 `node:sqlite` 仍属 Experimental，在 `<5,000` 事件内零收益且增加 WAL 锁与人工可读性/导出维护负担。
- **接受的代价、残余风险与退出/淘汰条件**：
  - **代价与边界**：沿用第三轮 Codex B-02/P-7 诚实边界，默认单机单进程主写者（跨进程借 `RepoLock` 互斥序列化）；超过万条事件后全量冷重放耗时将上升。
  - **升级触发条件**：`EXP-6` v2 已在 5,000 存量事件 + `datasync()` + 快照轮与双进程并发下全部过门（综合 p95 `21.08 ms` / 5k 重放 `30.64 ms` / `200/200`）；后续仅当生产事件超 5,000 条且内存检索延迟 >10 ms 时，启用版本化 `node:sqlite` 派生索引（先须在 S0-4 修补 `lock.js:153` 的 Windows `EBUSY/EPERM` 退避重试）。

---

### ADR-04 · 两类纠错分轨、血缘 DAG 两层撤回语义与双库 L1 对账

- **背景与核心冲突**：
  - 纠错与撤回在八组中存在两重深层张力：① **语义张力**：Claude 主张 `amendments` 覆盖层重放令错误“比特级如从未发生”；DeepSeek 主张追加“我记错了”保留自传连续性并将旧成长标 `contested`；Doubao 主张按外键标 `amended` 单 commit UNDO；② **盲区张力**：几乎所有报告都假定“事件重放 = 彻底干净”，忽视了撤回后下游衍生事件的**语义孤儿污染**，且 8 组均未闭合 L1 用户事实 Git Ledger 与角色库之间的跨库失步。
- **决定性证据与事实锚点**：
  - **原型沙箱实测（`prototype-audit.md §4.4`）**：① DeepSeek 原地可变态撤回导致灾难性 **6 路状态全残留**（`mood/relationship/milestones/traits/opinions/interests/chapters` 无一回滚，`contested` 为零读取死字段）；② Claude 纯函数重放虽让第 1 层数值归零，但撤回 `ep-013`（奶奶住院）后，后续依赖它的 `ep-014/018/030` 仍在第 120 天状态包留下 **7 处语义孤儿引用**；
  - **Phase 2 `EXP-3` v2 实测（6/6 PASS，`results/report.md §3`）**：同源事件清单下高耦合撤回后，DeepSeek 原地快照残留 **`7/7` 状态通道**，Claude 纯重放仍留 **`5` 处语义孤儿**；候选 E2（重放 + 血缘 DAG）实现 **Layer-1 `0/7` 残留 + Layer-2 `0` 处语义孤儿**；L1 稳定 `memory_id` 撤回传递隔离 `ep-d3, ep-d4`（泄露=`false`）；L1 `privatized` 污点即使对下游执行 `acknowledge_recheck` 也**绝不解封**（`true`）；Type A 纠错（`supersedes`）成功令旧误记“豆花是橘猫”停止被召回（`true`）。
- **最终裁决（推荐方案）**：
  1. **两类纠错严格分轨**：
     - **Type A · 真实对话误解澄清（`correction_episode`）**：如把“爱喝茶记成咖啡”，追加澄清事件保留“我曾经记错并改过来”的真实传记连续性，旧理解标 `superseded` 退出当前注入。
     - **Type B · 幻觉 / 注入 / 用户硬撤回（`AmendmentEvent{ op: 'retract' }`）**：不覆写原始日志，触发**两层级联清理**：① **第一层（确定性状态归零）**：纯函数重放令 `mood/relationship/traits/opinions/interests/chapters` 残留误差 = `0.000`；② **第二层（因果血缘 DAG 标脏隔离）**：沿 `depends_on[]` / `derived_from[]` 做 BFS 递归将所有下游衍生事件标记为 `taint: 'stale_dependency'`，自动移出 `character:card` 与 `character:state-note` 注入队列，在抽屉 UI 提示用户复核保留或连带撤回（支持 `revert_amendment` 一键 Undo）。
  2. **双库跨账本增量水位对账（闭合 Codex B-02，L1 Git Ledger ↔ Character Journal）**：
     - **彻底废弃临时 `M#` 句柄作外键**：因 `M#` 含进程内 nonce 且按会话分区不可跨重启复原，角色事件 `facts[]` **一律仅存持久化稳定 `memory_id`**；
     - **可信提交边界通知 + `changes/` 水位恢复**：在 L1 引擎可信提交边界（保持模型侧 `forget` 回执脱敏不泄露私密 ID）向内部同步器产出 `{commit_sha, op, affected_memory_ids[]}`，完整覆盖 `RETRACT / UPDATE / SUPERSEDE / MERGE / UNDO / PRIVATIZE`；重启或跨进程恢复时扫描 `last_l1_head..current_l1_head` 的 **`changes/` 变更记录**（不靠仅比 `records/` 防止漏检 `UNDO`）；
     - **Fail-Closed 保护与多私密依赖防误解封**：一旦检测到 `l1-sync.json` 水位落后或无法核实 L1 状态，**fail-closed 暂停受影响的角色注入、召回与导出**直至对账追平；明确“用户复核放行某一条 `stale_dependency` 事件，绝不可解除另一条仍然有效的 `private` 依赖污点”；M2 强制补外进程撤回与“L1 提交后通知前崩溃”双项验收测试。
  3. **完整 6 层数据保留与删除边界（OD-4）**：诚实区分并交 Owner 确认 6 层语义（停止新注入 / 当前会话已发历史须开干净会话 / 角色 `journal.jsonl` / 检查点 / 导出副本 / 物理擦除，且明示生产 Git `RETRACT` 保留历史）；确定性重放不能清除后续轮次 LLM 已受旧错记影响的隐性语义轨迹，亦绝不静默改写自然语言传记文本。
- **考虑并否决的替代方案及理由**：
  - *否决原地快照覆写（DeepSeek 原型）*：6 路级联污染直接违反产品目标 #10。
  - *否决无血缘图的纯重放（Claude 原型 / GPT-6.2 整合乐观承诺）*：无法阻止下游语义孤儿继续泄露进状态包。
  - *否决自动调用 LLM 静默改写受影响旧摘要*：易引入二次幻觉且违背 L2（LLM 重写退化）与零静默伪造历史红线。
- **接受的代价、残余风险与退出/淘汰条件**：
  - **代价**：强关联核心事件硬撤回后，部分下游经历进入 `stale_dependency` 待复核态，需用户一键确认或连带剔除（L1 遗忘默认联动处置列为 **Owner OD-4**）。
  - **Layer A 实测达标**：`EXP-3` 已达成 `DirectStateResidual = 0/7` 与 `SemanticOrphanLeakRate = 0%`（Layer B 自动清洗受脏自然语言摘要的可行性仍属未解前沿，暂不自动重写）。

---

### ADR-05 · 运行时后置异步结构化提取与离散锚定评价

- **背景与核心冲突**：
  - 上游语义提取路径是八组研究（含 GPT-6.2 整合报告）中**分歧最大且全部未完美闭合**的头号工程瓶颈：
    - **同步前置 2-call**（GPT-6.2 整合 §5.3、Step-5）：先调模型提取/评价、更新状态后再调模型生成回复；
    - **1-call JSON Turn Envelope**（Hunyuan、GPT-6.2 独立）：单次前向同时吐出 `speech` + 多维浮点 JSON；
    - **主模型前台调工具**（DeepSeek 4 角色工具、Doubao 3 角色工具）：与现有 `memory_*` 4 工具混跑；
    - **段落空闲 15m 独立 Appraiser**（Claude）：强依赖宿主空闲事件与固定 15m 分段；
    - **悬空未定义**（Grok）或**隐蔽依赖 LLM 却宣称纯代码**（MiniMax）。
- **决定性证据与事实锚点**：
  - **DSH 实码硬约束（`codebase-audit.md §4.3`）**：① DSH 主对话是实时流式 `ctx.llm.stream()` + `memory_*` 4 工具循环，**没有** `session/end`、`session/idle` 或流式回复改写钩子，可靠边界是 `session/event(turn/end)` 与 `agent/turn-stopping`；② `ctx.llm` 仅有 `stream()`（无 `generate()`），须显式传 `{ provider, model }` 并检查 `finish.kind === 'stop'`，且被 `inference-guard` 包裹；③ `session/disposed` 时调 `ctx.sessions.flush()` 必抛错；
  - **跨模型评价失真分析**：不同模型输出的 7–8 维无锚点连续浮点（OCC/Scherer）在换模型后标度严重漂移，且主模型兼任评估器会让换模型等价于换评估尺。
- **最终裁决（推荐方案）**：
  1. **后置异步结构化提取（`turn/end` 触发，闭合 Codex B-01 / B-03 / H-01 / H-03）**：
     - 主对话链路 **0 额外前置 LLM 调用、0 TTFT 增量、0 JSON 包裹破坏流式、0 新增前台工具**（保持 `memory-engine` 4 工具纯净）；
     - **先分级 → 再分批 → 再调模型（Codex B-03 铁律）**：提取流水线最前端先按 `sensitivity`（`private / local_only / normal`）与 `workspace_id` 分级分桶，**严禁将含 `private` 或 `local_only` 的轮次混入 `N=3` 云端批处理发送给外部模型**，任何混合输出自动继承最严敏感限制；
     - **持久化 L0 游标 + 逐轮去重 + 拆分写授权（Codex H-01）**：废弃把内存 FIFO / 90s 定时器当作不丢承诺的做法；改为基于已完成 L0 单轮证据（`reason.kind === 'completed'`）持久化待提取游标，重启自动补扫 L0；幂等键按**单轮去重**（批处理仅作网络传输合并，重启不破幂等）；**彻底拆分后台角色写授权与活跃轮 L1 写授权**（绝不复用过期 L1 轮次写权）；
     - **逐消息/区间来源核验（Codex H-03）**：按单条消息与允许文本区间分别核验 `(host_source, speaker, session_id, seq, allowed_spans)` 再进提取器（先经强化版 S2 剥离粘贴 `<document>`/代码块/引号；CLI 强人类标记在 M2 入口核实），无法归属的片段不得进入成长，`assistant` 引文专验且不反证用户事实；保守前门控仅反向跳过长度 ≤6 的纯寒暄，绝不用感叹号/词典漏掉平淡重大中文事件；
     - **可信调度与诚实 SLA**：经专用可信提取调度器（ADR-02）绑定 `{sessionId, turnRange, workspaceId, routeSnapshot}` 并逐项复核资格、策略与外部提供方同意后调用 `ctx.llm.stream` + `BlockAssembler`，严格校验 `finish.kind === 'stop'`，遵循 **`chat fail-open / state fail-closed`**；产品 SLA 诚实界定为**“异步提交完成后的首次上下文组装可见”**（撤回无法兑现的 `T+1` 必生效承诺），并在监控中记录实际滞后轮数与积压深度。
  2. **离散锚定分档评价接口（取代裸浮点）**：评估器仅输出带中文语义锚点的离散分档（`valence_tier: -2/-1/0/+1/+2`、`arousal_tier: 0/1/2`、14 类极性锁定标签白名单、`resolves[]`、`depends_on[]`、`quote` 原文锚点）。
  3. **成本治理与权责切分（Owner OD-2）**：Owner 拍板**账单硬顶、允许接收对话原文的外部提供方白名单（固定独立评估器若跨提供方必须显式同意，绝不可从主模型配置推定）及可接受的状态滞后**；工程团队自主决定与调优批处理大小 `N`（默认 `N=3` 或话题切换）。
- **考虑并否决的替代方案及理由**：
  - *否决同步前置 2-call（GPT-6.2 整合 §5.3 / Step-5）*：首字延迟翻倍（+1.5–4s），彻底摧毁实时聊天体感。
  - *否决单调用 JSON Turn Envelope（Hunyuan / GPT-6.2 独立）*：破坏流式渲染、与 `memory_*` 工具循环冲突、中小本地模型 JSON 僵硬高频退化，且状态同样晚一轮生效却白白牺牲主对话体验。
  - *否决主模型轮内增至 7–8 工具（DeepSeek / Doubao）*：动态显隐工具击穿 KV 缓存，常驻注册则付每轮工具税 + 二跳往返重送全上下文（比独立轻量提取更贵）+ 弱模型漏调静默丢史。
- **接受的代价、残余风险与退出/淘汰条件**：
  - **代价与风险**：当轮重大事件的新情绪在**异步提交完成后的首次上下文组装**才进入状态注记（当轮回复依靠主模型自身上下文理解自然回应），极端关停下重启依赖 L0 补扫会有延迟；另增加可计量的异步轻量提取 Token 开销。
  - **验证门**：M3 Layer B 实机对比 `N=1` vs `N=3` 真实 token、漏提率与 DSH `0.2.2-rc.5` 空闲 `ctx.llm.stream` 兼容性。

---

### ADR-06 · 离散情绪槽、显式因果消解、双层情境分域与恢复 A1 强基线淘汰门

- **背景与核心冲突**：
  - 情绪层存在五重分歧：① **第三轮 DEC-06 边界**：是否推翻“禁一切持久情绪”？② **情绪表示与维度**：2D Russell 去 Dominance（Grok）、3D V/A/Agency（GPT-6.2）、2D 连续叠加（Claude）、OCC 8/12 类（DeepSeek/Doubao）、Scherer 7 维 + 独立 `Sentiment`（Hunyuan）；③ **负向衰减方向与防串味**：负更快 `0.6×`（Claude/MiniMax）vs 负更慢 `8h/72h`（Doubao/DeepSeek）；时刻分域漏心境（MiniMax）vs 无分域靠任务检测（Doubao）vs 12h 无隔离（Step-5）；④ **危机消解与基线跳变**：Claude 纯叠加致“奶奶稳定”后主因仍停在“住院”且 72h 基线阶跃；⑤ **对照基线科学性**：Hunyuan 设含情绪标签历史的 A1 强基线 + 预注册淘汰门，GPT-6.2 整合稿却抽掉了情绪历史削弱基线。
- **决定性证据与事实锚点**：
  - 第三轮 `c3-companion-proactivity.mjs` 源码审计（MiniMax 拆穿 C3A 为手写规则单侧指标，Codex M-02 明确其不可代表真 LLM）；ZifaMem（`arXiv:2607.17564`）表明“结构化情绪历史有效，但额外动力学状态机在 5 终点零增益”；
  - 原型沙箱探针实证：Claude 主因滞留（`run-final.txt:9`）、72h 基线阶跃（探针 3e）、省略 `cause_kind` 绕过缺席禁令（探针 3a）；DeepSeek 冲突 `72h` 拖尾与漏调 `decay()`；MiniMax 公式中 `Mood_k` 未分域击穿工作隔离；
  - **Phase 2 `EXP-1` v2 实测（8/8 PASS，`results/report.md §1`，明确仅验证给定 `resolves` 边的确定性投影）**：
    - 奶奶检查稳定消解后主因：Claude E1 滞留旧危机（`奶奶住院`），候选 E2 凭给定 `resolves` 边 **1 步切换至 `奶奶检查情况稳定了`**；多条 `resolves` 连乘衰减（$0.25^1$ vs $0.25^2$）：1 条残余 `0.0938` → 2 条归 **`0`**；
    - 72h 基线阶跃跳变：Claude `0.053` → 候选双指数平滑核 **`0.0001`**；冲突后 30 天关系张力：DeepSeek 冻结 `0.224 → 0.224` → 候选衰减 **`0.2495 → 0.0565`**；
    - 10 条微正闲聊淹没重大悲伤：EMA 反转至 `+0.4399`、Claude 反转至 `+0.466` → 候选保持负向 **`-0.2315`** 与主因；
    - 工作域防串味 + 同域工作事件优先排名：Claude 无分域 `-0.374` → 候选工作域阻尼至 **`-0.0259` 且主因切至同域 `ep-work-bug`**，切回闲聊仍保持连续性 **`-0.2773`（主因 `ep-grief`）**；
    - 悲剧发现（`norm=0`）：DeepSeek 误标 `好奇`，候选硬拦截失配；另 `EXP-5` v2 实测 20 种缺省/伪装 `cause_kind` 缺席负面表达，候选拦截 **`20/20`**。
- **最终裁决（推荐方案）**：
  1. **离散活跃情绪槽 + 显式因果消解 + 独立 `Sentiment`**：
     - 舍弃 PAD Dominance / Agency 轴与可变情绪寄存器，保留最多 **3 个活跃离散情绪槽**（支持自然混合标签合成，强制 14 类白名单标签-效价同号）；
     - 引入显式因果消解边 **`resolves[]`**（支持多条消解边连乘，单条消解使旧关联情绪残余权重立乘 `0.25` 衰减 75%，1 步自然切换主因）；
     - 分离长期情感关联 **`SentimentLink`** 与当下心境，配 `reactivated_by` 防反刍上限（召回加权 `<= 0.10`、7 天冷却）；
     - 采用**含域衰减的光滑双指数连续基线核**消灭 72h 阶跃；
     - 实施**时刻 + 心境双层情境分域阻尼（`λ_domain = 0.20`）**，工作模式下按衰减后有效权重重选主因，叠加 Whole Trait 条件相处模式（工作紧急排障不串味也不冷漠）；
     - 实施**三重缺席中性守卫**（结构字段 + 语义正则 + 无事件纯时间推移不变量，堵死省 `cause_kind` 绕过）。
  2. **严格恢复 Hunyuan A1 强基线与预注册淘汰门（核心三臂 `A0/A1/A2` + M4 第二周期可选 `A3`）**：
     - 内置零迁移杀伤开关 `emotionProjectionEnabled`（默认 `true`）；
     - M4 真人盲测严格对照 **A1（结构化共同经历 + 事件原始情绪标签历史 + 观点 + 成长 + 关系，关递推情绪）** vs **A2（完整情绪投影）**（第二周期可选加 **A3** 对比慢人格），其样本量、随机化单位与非劣界值须先于淘汰裁决在试点方案中预注册（OD-6）；未达标即永久置 `emotionProjectionEnabled = false` 裁剪递推情绪层。
- **考虑并否决的替代方案及理由**：
  - *否决教条照搬 DEC-06 彻底禁止探索情绪连续性*：旧裁决基于助手范围与手写规则，无法证伪虚拟生命核心假设。
  - *否决 PAD 3D / 无消解连续叠加 / 仅时刻分域 / 12h 无隔离*：前者引入无实证的操纵/黑箱维度，后三者均已实证产生主因滞留、72h 阶跃或跨日工作串味。
  - *否决 GPT-6.2 整合版削弱后的无情绪历史基线 B*：规避 ZifaMem 真正命题，易造成伪胜出。
- **接受的代价、残余风险与退出/淘汰条件**：
  - **残余风险**：所有半衰期、衰减乘子（`0.25`、`λ=0.20`）均为 Layer A 工程初值；真模型可能机械报数或 A2 相对 A1 确实无显著增益。
  - **淘汰条件**：M4 盲测不达 ≥+10pp 净胜门即一键关停递推情绪层，零迁移保留经历/情绪历史/成长底座。

---

### ADR-07 · 实质经历双时钟与两层抗偏差人格演进

- **背景与核心冲突**：
  - 人格演化是各组翻车最集中的模块：① **时间时钟悖论**：按日历衰减兴趣造成沉默惩罚（Claude v0 失败），改按全部经历数衰减又导致正常活跃闲聊反伤热爱（Claude v1 90 条闲聊抹平全部兴趣），Doubao 90 天均值回归令久别用户遭遇性格退化；② **演进方向与防漂移**：DeepSeek 单向只升不降无身份锚，Step-5 仅需 ≥2 经历门槛过低，MiniMax 误用 `n=5` 群体秩次相关与无定义 SE 的 RCI；③ **评估器系统性迎合偏差**：Claude `X4.2b` 证明 65/35 偏差可穿透内部预算门控，但其余 7 组中大多数完全未意识到该致命难题。
- **决定性证据与事实锚点**：
  - **Phase 2 `EXP-2` v2 100-Seed 蒙特卡洛与 `EXP-5` v2 长周期实测（`results/report.md §2, §5`，对齐 `05 §5.3` 单规则对象 `RULES_V1`）**：
    1. **内部门控 `E3` 成功区（100 seeds × 365 天 730 轮）**：
       - `50/50` 对称噪声：Claude 失败 **`48/100`**（mean `0.0461`）→ 候选 E3 **`6/100`**（mean `0.0291`）；
       - `65/35` 弱偏差闲聊（原 `X4.2b`）：Claude mean **`0.1513`（`100/100` 失守）** → E3 闲聊 **`0/100`（`0.000`）**、虚高显著性(`sig=0.55`) **`0/100`（mean `0.0006`）**；
       - **真实成长、双向可逆与 H-07 硬冻结**：小满 120 天稀疏成长 E3 完整保留 **`2 项 >= 0.05`（max `0.05`）**（OU 弹性锚误杀为 `0 项`）；双向演化外向度 **`0.414 → 0.564 → 0.414`**；偏移达 `0.20` 复核边界时未批准前硬冻结在 **`0.175 < 0.20`**（强 80/20 下亦被硬冻在 **`max = 0.1999 < 0.20`**），显式 `approve_major_growth` 后升至 `0.20`；重复 `form` 绕过观点门禁被拒=`true`；
       - `EXP-5` v2 300 条高频闲聊 + 80 天静默后：Claude v1 把 `认星星` 抹成 `淡了`，候选完整保留 `兴趣` 且 80 天静默零惩罚。
    2. **⚠️ 诚实内部失效边界（信息论不可辨识极限）**：面对**强系统偏差**（`U(0.2, 0.8), sig=0.6`），候选内部门控 `E3` 全面失守——**强 65/35 mean `0.166`（`100/100` 失守）**、**强 80/20 mean `0.1853`（`100/100` 撞复核冻结线）**。
    3. **⚠️ 两阶段校准诚实条件失败率与域偏移实测（Codex H-05 彻底破除“离线校准一劳永逸”迷思）**：严格按 `05 §5.4` 两阶段协议且**绝不将阻断算作零漂移**：
       - 无偏评估器误拦率（`p=0.50, U(0.2,0.8)`）：Stage-1 `14/100` + Stage-2 `1/100` = **合计 `15%`**；
       - 弱 65/35 闲聊/虚高 sig：放行 **`99/100`**，放行后条件失败 **`0/99`（`0%`）**；
       - **强 65/35（`U(0.2,0.8)`）**：阻断 `60/100`、放行 **`40/100`**（25 直通 + 15 校准），**放行后条件失败高达 `31/40`（`77.5%`，condMean `0.1256` / p90 `0.185`）**（`N=30` 直通门在高方差下漏过未减偏样本）；强 80/20 阻断 `99/100`、放行 `1/100`（条件失败 `1/1 = 100%`）；
       - **域偏移压测（校准 60/40 → 运行 65/35 / 55/45，$\Delta\mu = \pm 0.05$）**：放行 `60/100`，条件失败率分别高达 **`48/60`（`80%`，condMean `0.1272`）** 与 **`33/60`（`55%`，condMean `0.0574`）**——**正式撤回“`N=100` 已验证足够”断言**，证明离线校准必须与 `0.20` 人工复核硬冻结、Layer B 实测重校准及事件溯源重算联合兜底。
    4. 另修补 `Claude character-engine.mjs:36-38` `monthlyCap(0.03) < stepCap(0.04)` 死代码、Codex **H-07** 复核互斥漏洞与 Step-5 规则升级重放突变隐患（R18）。
- **最终裁决（推荐方案）**：
  1. **实质经历双时钟**：日历时钟仅驱动情绪衰减与诞生天数；**仅 `significance >= 0.4`（`significance_tier >= 3`）的实质经历**推进人格证据窗口与主题竞争型兴趣衰减，且已巩固的核心热爱设不可抹平下限 **`floor >= 0.35`**（强制 `origin: innate|shared|self` 溯源防密码记忆），彻底解决“惩罚沉默”与“惩罚活跃聊天”两极缺陷。
  2. **双向可逆 + 两层防偏差门控（闭合 Codex H-05 / H-07）**：
     - **内部 7 合取防线（规格与代码共享唯一版本化规则对象）**：① 仅实质事件准入；② `self_quote_seq` 强制指向 `assistant` 发言；③ 防同一事件重复召回重复计权；④ **非清空双侧窗口**（巩固后仅标已消费、保留反向证据，消除单向布朗棘轮）；⑤ **归一化平均效应量门控（`meanEffect >= 0.25`）**；⑥ 一致速率阶梯 **`stepCap (0.025) <= weeklyCap (0.025) <= monthlyCap (0.030)`** + **一生身份锚 `±0.30`** + **累计偏移 `>= 0.20` 触发重大成长复核且 `pending_review` 与 `applied` 严格互斥**（未获用户批准前特质冻结在边界，实际注入人格 0 变化）；⑦ **“用户显式偏好指令（`interaction_preference`）≠ 自然人格成长”**硬隔离，结合 Whole Trait 条件性相处模式。
     - **外部防线（两阶段分流 + 诚实条件指标）**：每个 `(appraiser_model, prompt_version)` 先跑 **`N=30` 粗粒度拦截闸**分流：**`|\hat{\mu}_k| <= 0.05` 直通**、**`|\hat{\mu}_k| > 0.15` 直接阻断自动评估**、**仅中间档 `0.05 < |\hat{\mu}_k| <= 0.15` 升级至更大校准集（候选初值 `N=100`，按 Layer B 有效样本与人工标注预算核定，见 OD-6）**；所有报告必须分列放行覆盖率、放行后条件失败率与域偏移误差，绝不把阻断算作零漂移；所有事件与快照绑定 `rule_version`，规则升级双版重放展示 diff 并由用户确认（R18）。
- **考虑并否决的替代方案及理由**：
  - *否决单向只升不降（DeepSeek）与 90 天均值回归/OU 弹性锚（Doubao / EXP-2 E2）*：前者导致人格失真冲顶，后者实测扼杀真实稀疏成长并造成久别退化。
  - *否决伪心理测量 RCI（MiniMax）、仅靠内部限幅（Claude 旧版/GPT-6.2）与 `N=30` 盲目线性减偏（EXP-2 `E4a`）*：前者统计范畴错误，中者已被强系统偏差 `100/100` 击穿（`mean 0.166` / `0.1853`），后者因样本标准误过高在强 65/35 与域偏移下仍高达 `68/100` / `71–75/100` 失守。
- **接受的代价、残余风险与退出/淘汰条件**：
  - **残余风险**：真实 LLM 评估器在中文开放对话中的实际偏差分布（弱偏 vs 强偏）必须待 M3 Layer B 实测揭晓；若黄金校准集过窄可能存在过拟合。
  - **退出条件**：若 M4 双周期（6–8 周）盲测显示自动慢人格仅增加机械重复或难以区分的漂移，关闭自动慢人格更新，保留“共同经历 + 条件相处模式 + 独立观点 + 用户可编辑成长版本”。

---

### ADR-08 · 无分数三层关系、反谄媚观点机与去仪表盘自然语言 UI

- **背景与核心冲突**：
  - 关系模型上，Grok 仍保留单标量 `familiarity`，GPT-6.2（及整合稿 §4.4）保留 6 维内部关系数值坐标，DeepSeek 原型出现 `trust=0, tension=1` 仍晋升“长期伙伴”的荒谬逻辑；UI 哲学上，MiniMax 倾向前台暴露 0.61 数值与四层标签、Doubao 检查器放“平静一下/冻结成长”调试钮，而 Step-5 与 DeepSeek 反对心理测量仪表盘、推崇自然语言与传记章节；观点反谄媚上，DeepSeek 主路径 `noteStanceEvidence` 留有零理由覆写还加置信的后门。
- **决定性证据与事实锚点**：
  - 产品硬目标 #7（独立观点）、#8（自然关系演化非模板）、#9（自主维护不做逐条审批队列）；
  - 原型与 Phase 2 实测：`EXP-1` 验证冲突张力 30 天平滑衰减（`0.2495 → 0.0565`，vs DeepSeek 冻结 `0.224`）；`EXP-5` 验证 20 次严重冲突后候选准确判为 `关系紧张，需要认真沟通与修复`（vs DeepSeek 在 `trust=0, tension=1` 仍误判 `长期伙伴`）；原型探针 4d 实证 `noteStanceEvidence` 无理由覆写漏洞；第三轮 R4 揭示 L6 反谄媚在第三轮 0/4 失守；EIBench 证实模型在施压下易弃守边界。
- **最终裁决（推荐方案）**：
  1. **无分数三层关系模型**：彻底废除公开或隐形全局好感度分数；关系由 ① **明示契约与边界**（用户随时可改）、② **角色单方理解备注**（显式纳入可衰减 `tension` 与 `unresolved_conflicts`，严禁冒充用户感受，且低信任/高张力期间禁止误晋升正向框架）、③ **共同历史与事后关系叙事** 构成。
  2. **全入口封闭的反谄媚观点机（闭合 Codex H-07）**：`opinion_event` 记录主张、理由、置信度、来源、反例、预登记时间戳 `preregistered_at`（支持 SRRP 测量）与修订史；**对已有 topic 再次发起 `form` 一律强制路由至同一 `challenge` 修订验证器**，彻底堵死 `form` 静默覆写与无理由覆写后门——无新证据的纯社会施压绝不翻转立场，有新论据与真实轮引文方可按界修订；表达保持温和尊重，不做刻意唱反调。
  3. **去仪表盘自然语言 UI + 传记章节 + 轻量回执**：主聊天流保持 100% 自然沉浸，绝不堆叠数值滑条、调试按钮或逐条审批弹窗；仅在 4 类重要节点（核心经历/观点变更/人格变化或重大复核/新章节）展示极轻的非侵入胶囊回执（`查看 / 撤销`）；侧栏抽屉式“生命档案与因果检查器”以自然语言与动态传记章节呈现成长、心情原因、观点史与撤回预览。
- **考虑并否决的替代方案及理由**：
  - *否决多维公开/半公开关系数值坐标与 `familiarity` 标量（GPT-6.2 / Grok）*：极易退化为隐形刷分好感度且缺乏心理测量效度。
  - *否决逐条人工审批队列（第三轮旧前端 / 提案 B/D）与主屏数值审计流（MiniMax）*：反复打断聊天心流，把伴侣退化为后台工单/数据库控制台。
- **接受的代价、残余风险与退出/淘汰条件**：
  - **残余风险**：真实 LLM 在面对用户情绪化施压时，仍可能表面口头附和导致行为与状态层观点脱节（须在 M3 探针中专门实测拒迎合率）。

---

### ADR-09 · DSH 真实挂点三段硬预算注入（`<= 880 tokens`）与无黑洞召回

- **背景与核心冲突**：
  - 上下文注入是造成 DSH 成本失控与记忆黑洞的直接推手：Claude 将含每轮动态经历的 `1.0–1.5k` 整块放 `systemPrompt.context`（踩中 DSH 追加膨胀陷阱）；DeepSeek 意识到该痛点却误以为 `systemPrompt.section` 支持按会话冻结；MiniMax 在 1,200 字冻结前缀里塞入 8 块含高频变动的五维关系与立场；Claude 原型存在 `sig>=0.7` Top-6 与 `<0.7` 分段导致的第 7+ 核心记忆永久黑洞，DeepSeek 原型 `recall()` 零词法命中仍强返 3 条无关记忆；MiniMax/Doubao/Step-5 三组共同虚构了流式回复拦截改写器。
- **决定性证据与事实锚点**：
  - **DSH 实码核查（`codebase-audit.md §4.3`、`04-TECHNICAL-ARCHITECTURE.md §4`）**：`systemPrompt.section` 是全局静态串，不可按会话动态变化；`systemPrompt.context` 是同步回调（禁磁盘/Git IO），必须设 `interpolate: false`，且每次文本变更都会在会话日志追加持久快照；`dsh-memory` 现有注入在 `order 99/100`；DSH **不存在**任何流式回复实时改写钩子；
  - **Phase 2 `EXP-3` 与 `EXP-4` v2 实测（`results/report.md §3, §4`）**：
    - `EXP-3` 15 核心 + 500 闲聊压力下，第 7–15 条核心溢出召回：Claude **`0/9`（全坠黑洞）** → 候选 **`9/9`**；10 条完全无关查询误报：DeepSeek **`10/10`** → 候选 **`0/10`**；
    - `EXP-4` v2 同量 100 富事件对比：Claude `2247t`、DeepSeek `2219t`；候选在 1,000 事件膨胀下 **全部 3 套最终序列化完整信封（含围栏开销）** 均死守 `<= 880t`：XML **`698t`** / Markdown **`670t`** / Developer-JSON **`694t`**；
    - **Codex H-04 直接对抗反例实测**：8,000 连续 ASCII 字节估算 **`2286t`**（彻底修复按空格估 `2t` 漏洞）；**1,000 汉字角色名**三信封最大 **`660t <= 880t`**；**8,000 连续 ASCII** 三信封最大 **`518t <= 880t`**（P0 均完整）；`sanitizeMemoryText` 对 `&`/`<`/`>`/` ``` `/`---`/`###` 及 `System:/Assistant:/Developer:` 伪角色头 100% 转义中和，动态缓存键 `nextExpiryAt` 生效。
- **最终裁决（推荐方案）**：
  1. **DSH 真实三段编排（闭合 Codex H-02 / H-04 / M-05，总硬顶 `<= 880 tokens`）**：
     - **`systemPrompt.section`（order `88`，`character:contract`，全局静态 `<= 180t`）**：E0 表达契约、诚实非人、反谄媚、六类反操纵与 `<character_*>` 数据围栏声明；
     - **`systemPrompt.context` #1（order `90`，`character:card`，会话冻结 `<= 420t`，`interpolate: false`）**：身份锚、条件相处模式、稳定的核心经历锚、Top-K 观点、核心热爱（≤5）、三层关系摘要、有界声音样本（≤3 句）；按 `(sessionId, workspaceId, cardEpoch)` 冻结，仅在撤回、`private` 升级、L1 失效、切工作区或路由变更时重编；
     - **`systemPrompt.context` #2（order `95`，`character:state-note`，窄动态 `<= 280t`，`interpolate: false`）**：活跃离散情绪槽（≤3）与原因、相关经历（≤3）、最多 1 条诚实 `open_loop`；**缓存键强制纳入 `next_expiry_at` 与 `workspace_id`**（覆盖纯时间衰减档位跳变与 `open_loop` 到期），随 `journal_seq`/`l1_watermark`/命中集/情境域/`next_expiry_at` 变更重编；
     - **诚实反映 DSH rc.5 合并快照现实（Codex H-02）**：`section + card` 仅占静态预算比例（600/880），**绝不将其宣称为真实 KV 缓存命中率或节费率**——因 DSH rc.5 会合并所有 `context` 回调为单一持久 user-role 快照，`state-note` 或 L1 变更仍可能触发合并快照重追，须在 M2 实测追加字节与真实 provider cache 用量；撤回验收拆清“新注入已清”与“带历史完整请求”，涉及敏感撤回提示开启干净会话。
     - **P0 限长 + 最终序列化全信封计数（Codex H-04）**：对所有不可裁 P0 字段设输入长度硬上限（如角色名 ≤32 字、起源/语境 ≤120 字，超限回退固定安全短卡，封死 1,000 汉字名打爆预算漏洞）；离线估算严格按 `ceil(cjkChars * 1.15 + asciiBytes / 3.5) + framingOverhead`（绝不按空格分词，封死 8,000 连续 ASCII 估作 2t 漏洞），且对 **3 套最终序列化完整信封（含 XML/Markdown/Developer 围栏开销）** 逐一死守 `<= 880 tokens`。
  2. **无黑洞且零无关噪声召回 + 4 级硬裁剪 + 防注入转义**：全库检索（含未进核心 Top-K 的第 7+ 高显著经历，按 `workspace_id` 过滤并与冻结卡去重）且硬要求 `lex > 0`；超预算按 `P3 → P2 → P1` 整条裁剪，绝不裁 `P0` 或半句截断；`sanitizeMemoryText` 完整转义 `&`、`<`、`>` 并中和伪角色头（`System:`/`Assistant:`/`Developer:`/`###`），严格区分 Layer A 结构转义与 Layer B 抗指令遵循；每次同步回调出站前复核 `characterEnabled`、`workspace_id`、`inferenceGuard.canInjectForSession`、剔除 `private`/`stale_dependency` 并打标 `markTainted(sessionId, 'character-context')`。
  3. **对输出拦截的诚实架构边界**：明确不虚构流式输出改写中间件，改由“上游零污染状态 + `section[88]` E0 契约 + 事后提取拒记 + 抽屉主权撤回”四道真实防线闭合。
- **考虑并否决的替代方案及理由**：
  - *否决单块 1.0–1.5k 变动上下文挂 `context`（Claude）*：破坏前缀缓存并在长会话中引发严重上下文膨胀。
  - *否决按会话冻结 `systemPrompt.section`（DeepSeek）*：与 DSH 真实静态 `section` 契约不符。
  - *否决分段截断检索（Claude）与无阈值强返（DeepSeek）*：前者永久丢失核心记忆，后者污染当前话题。
- **接受的代价、残余风险与退出/淘汰条件**：
  - **代价与残余风险**：纯词法 `lex > 0` 在中文零字面重叠隐喻回忆上仍有漏召上限（延续第三轮 C1 73.3% 教训，留待 Layer B 实测；若未来经验表明漏召显著影响体验且事件量增长，再按需评估轻量查询扩展或本地小向量）。

---

### ADR-10 · 跨模型身份连续性与行为切换探针

- **背景与核心冲突**：
  - 8 组研究一致认可“状态外置、换模型仅换声带”，但在验证与落地机制上暴露明显差距：Claude 原型的 4 个模型适配器全是恒等函数 `b => b`；DeepSeek 原型 `switchModel(c, m, now)` 丢弃 `now` 返回“第 0 天”且 `stateHash` 删掉 `model` 后自测不变；Step-5 提出让新模型复述角色经历的「身份握手」，却与自身引用的 S29“不可仅靠自陈”自相矛盾；GPT-6.2/Grok 仅声明“允许风格差异”而缺切换验收机制。
- **决定性证据与事实锚点**：
  - 产品硬目标 #11（换模型仍是同一个角色）；原型沙箱审计探针 4a（`switchModel` 墙钟 Bug）与 Claude `X1.2` 空壳自比；外部实证 ANCHOR 2026（问卷自陈与逐轮行为不一致）；
  - **Phase 2 `EXP-4` v2 实测（4/4 PASS，`results/report.md §4`）**：XML / Markdown / Developer-JSON 3 套真实差异信封解包语义一致、规范 `semanticStateHash`（`ffb1228dfb4c606b`）**100% 不变**，`switchModel` 严格输出 `Day 180`（vs DeepSeek 丢弃 `now` 返回墙钟倒退的 `第 -26 天`）。
- **最终裁决（推荐方案）**：
  1. **模型无关权威状态 + 可携带 `Dossier` + 规范排序 `semanticStateHash`**：哈希基于键排序规范序列化计算，严格传入显式 `now`，`model_switch` 事件仅作审计不改动角色日志或语义哈希；
  2. **三家族真实信封适配器**：针对不同模型偏好提供 XML 数据隔离（Claude/DeepSeek）、结构化 Markdown（通用/本地模型）、Developer/System 分区（OpenAI/Gemini）三套真实信封；
  3. **10 轮行为切换探针 + 可回滚迁移仪式**（吸收 DeepSeek，弃用 Step-5 自陈握手）：切换前将同一状态包喂给新模型跑 10 轮行为探针（事实回忆、情绪因果、无理由施压抗迎合、工作不串味），通过后切换，不满意一键无损回滚；
  4. **腔调缓解与诚实预期**：在冻结卡纳入最多 3 句有界声音样本缓解风格跳变，同时诚实告知用户“底层模型声线与措辞节奏可能略有不同，但记忆、经历、观点与分寸完全连续”，绝不虚构 100% 无感同腔。
- **考虑并否决的替代方案及理由**：
  - *否决自陈复述式「身份握手」（Step-5）*：复述 prompt 文字对任意 LLM 近乎零难度，无行为预测效度却徒增延迟。
  - *否决换模型同时切换评估器并直采裸浮点（DeepSeek / Doubao）*：换模型即换打分尺，导致情绪/人格轨道断裂。
- **接受的代价、残余风险与退出/淘汰条件**：
  - **残余风险**：“不同模型在同状态包下是否仍被真人感知为同一个它”属于当前无可靠离线解的前沿问题，须在 M3 Layer B 与 M4 Layer C 真机盲测核验（Layer B 目标模型名单与预算由 **Owner OD-6** 授权）。

---

### ADR-11 · 派生私密污点传播与 DSH 集成前置安全硬门 S0

- **背景与核心冲突**：
  - 第三轮 Codex 终审对生产基线给出了 `CHANGES_REQUIRED`（4 BLOCKER + 7 HIGH），但第四轮各组对待这些遗留债务的态度两极分化：GPT-6.2 独立报告 §2.6 与 Step-5 坚决要求前置修复；Grok 将 S2 写门拖到 M3；Doubao 主张并行不阻塞且漏查 `inference-guard.js:85` 硬编码正则；**最严重的是 GPT-6.2 自己撰写的 `ANTIGRAVITY-HANDOFF.md` 把 `council/` 一笔带过为历史，将全部 Codex BLOCKER 踢出了交接门禁！** 此外，除 Hunyuan 外，其余 7 组（含整合报告）普遍忽略了 `private` 事件通过派生的非私密 `Mood`/原因摘要向云端侧漏隐私的隐蔽通道。
- **决定性证据与事实锚点**：
  - **实码与 Codex M-03 精准核实（`codebase-audit.md §4.4.2`、`04-TECHNICAL-ARCHITECTURE.md §6`、`codex-final-audit.md`）**：
    - `turn-context.js:39-48,141-195` + `slice-1-3-guards.test.mjs:393`：显式旧轮号仍获 `['save']`（**Codex B-03 至今未修**），且漏剥部分粘贴投毒（C2 放行 3/13）；
    - `queries.js:53-64`：`isEffectivelyPrivate` 已扫 `content` 支持的 PII，**真实缺口在于 `row.path` 与大陆手机/身份证以外的广义 PII**；`inference-guard.js:85-106`：`memoryMarker` 仅识别旧记忆标记，**不识别 `<character_card>`/`<character_state_note>`**（**Codex B-04 + M-03**）；
    - `index.js:212-246`：`/trace/switch` 已有 `isTrustedWrite` 围栏但缺 `x-dsh-memory-token`、JSON 类型与严格布尔校验（且 `http-app.js` 须显式暴露 `authorizeWrite`）；`http-app.js:477,593` `/candidate`/`/objections` 跳过 `scanSecrets`（**Codex H-05 + M-03**）；
    - `engine.js:351-362,713-716`：跨进程撤回可见性缺口；`runtime-store.js:168` 与 `settings.js:118` 裸调 `rename` 缺 Windows 重试；**`packages/provider-git-ledger/src/lock.js:150-155` 静态实码在 stale-reclaim `rename` 仅吞 `ENOENT`**，Windows 并发竞争下的 `EBUSY/EPERM/EACCES` 会直接逃逸（注：当前归档 `summary.json:1361` 的 `lockRetryTelemetry` 为 `[]`，且 `exp6` 仅记录 `acquire` 阶段，故不将 v2 归档归因为 `lock.js:153` 复现，但保留静态高危缺陷并要求 S0-4 补齐覆盖 `acquire/heartbeat/reclaim/release` 全生命周期重试与故障注入压测）（**Codex B-02 + M-03**）；
    - `retrieval.js:18-19` 默认上限 8，而生产 `injection.js:19-20,240-243` 传入 `limit=6` 致置顶/核心条目挤占动态召回配额（**Codex L-01**）；
    - `security.js:103-127`：`detectPII` **仅覆盖中国大陆 11 位手机号与 18 位身份证号**；
  - **Phase 2 `EXP-5` v2 实测（8/8 PASS，`results/report.md §5`）**：10 条 `private` 事件（含消解公开担忧的 `resolves` 边、私密章节、私密待聊）+ `local_only` + 传递衍生子事件在云端视图满足**严格双历史比特级不可区分**（最终云端请求体/章节/待聊/情绪/导出 ID/哈希 100% 相等）；混批云端前置拦截=`true`；`pasted_document`/`tool_output` 入库前拦截 0 副作用；`ws-alpha` 与 `ws-beta` 双向 0 字节串味且全局里程碑可见；1,220 轮含中段 20 冲突主线经递归 `Number.isFinite()` 核验非有限数=`0`。
- **最终裁决（推荐方案）**：
  1. **完整派生污点闭包 + `workspace_id` 访问边界（闭合 Codex B-03 / M-05）**：统一 `sensitivity`（`normal/local_only/private`）+ 派生 `taint` + 独立 `stale` 标志，污点传播穷举 `depends_on / derived_from / facts / resolves / chapters.key_episode_ids / openLoops` 完整闭包；云端视图硬剔除 `private` 与 `local_only`，本地视图亦严控 `private` 隔离；角色域显式区分全局身份字段与**默认继承原工作区的经历证据**，冻结卡/召回/导出按目标 `workspace_id` 重验；Schema 严禁出现 `user_emotion` 与用户人格画像字段；维持默认 `active-model` + 全路径 `local-only` 硬守卫。
  2. **强制前置安全硬门 S0 + M2 无付费宿主探针（闭合 Codex M-03 / M-04）**：完整落地 `06-MVP-IMPLEMENTATION-PLAN.md` 的 **S0-1 ~ S0-5**（其中共享守卫、过期轮修复、写门与 `lock.js:153` 退避是 M2 工程准入条件；召回配额、打包与旧 UI 整理可独立排期；修改现有生产包经 **Owner OD-5** 授权），并在 M2 入口前置无付费宿主探针验证路由、关停与冷启动 `pre-step` `refresh()` 真实开销。
  3. **窄口径诚实披露**：文档与 UI 透明告知 `detectPII` 仅覆盖中国大陆手机号/身份证，不伪装通用正则隐私兜底。
- **考虑并否决的替代方案及理由**：
  - *否决“先接入真实 DSH，安全债以后在 M3 再修”（Grok / 旧交接书）*：携带过期轮授权、PII 漏检与 `local-only` 逃逸上线亲密伙伴数据属于不可接受的高危事故源。
  - *否决“默认改为 `local-only`”（第三轮提案 D）*：令主流云端模型开箱全锁死，直接摧毁可用性。
- **接受的代价、残余风险与退出/淘汰条件**：
  - **代价**：进入 M2 前增加 3–4 天 S0 修补工期（且涉及更新既有 `slice-1-3-guards.test.mjs:393` 旧断言，需 **Owner OD-5** 授权）。
  - **零容忍熔断**：任何 `private` 原文或派生字段出现在云端请求或日志中，立即熔断禁用 `characterEnabled`。

---

### ADR-12 · 三层科学验证纪律（Layer A / B / C）与预注册熔断门

- **背景与核心冲突**：
  - 第三轮 Codex M-02 与第四轮原型审计共同揭示了多 Agent 研究的最大方法学通病：**把纯确定性脚本的自测通过（C3A 0 违规、Claude 34/35、DeepSeek 10/10）包装成产品效果或真模型可靠性背书**；同时存在单种子侥幸 PASS（Claude `X4.1`）、2 周短测误杀数月慢成长（Doubao P2）、LLM 评委单源验收（MiniMax 指出 `r=0.65` 局限，ANCHOR 证实评委偏置），以及旧交接书跳过审批直接全栈实施的治理失控。
- **决定性证据与事实锚点**：
  - Codex 终审 M-02；原型沙箱 100-seed 实证（Claude `X4.1` 单种子 PASS 实为 48/100 失败）；ZifaMem / ANCHOR 2026 / MiniMax 双侧指标 `V_reg + V_cont`；
  - **Phase 2 Layer A v2 隔离实验实测（`37/37` 通过，`30.96 s`；仅验证一次性研究原型，不代表架构/生产验收）**：`EXP-1 ~ EXP-6` 实证暴露了 `E3` 强系统偏差 `100/100` 失守、两阶段协议强 65/35 放行后条件失败率 **`77.5%`**、域偏移条件失败率 **`80% / 55%`**、无偏误拦 **`15%`** 等关键工程边界；原型与最新规范间的剩余差距及 Codex 二轮 `PARTIAL` 项已全部转入 M1/M2 正式工程准入清单（见 [07 §5.3–§5.5](./07-EXPERIMENTS-AND-CODEX-REVIEW.md)）。
- **最终裁决（推荐方案）**：
  1. **严格划分三层门禁，严禁越层宣称**：
     - **Layer A（M1 / 本轮离线确定性基准，零费用）**：覆盖数学不变量、100-seed 随机噪声/偏差分布（严禁单种子断言）、两层撤回零污染、无黑洞 `lex>0` 召回、硬预算 `<=880t` 防注入逃逸、S3 存储延迟/崩溃撕裂/双进程并发；
     - **Layer B（M3 真实多模型评测，需 OD-6 授权）**：2–3 个真实异构模型先跑 `N=30` 黄金中性拦截闸分流（分别报告放行覆盖率、条件失败率、有效样本与域偏移残余；拟开连续去偏按实测方差与人工标注预算定样本量，不预设 `N=100` 必然足够）、10 轮跨模型切换探针、`N=1` vs `N=3` 真实成本与 DSH `0.2.2-rc.5` 空闲 `ctx.llm.stream` 核验，含超预算自动停机；
     - **Layer C（M4 真人双周期盲测，独立试点审批）**：采用**核心三臂 `A0 / A1 / A2` + 第二周期可选慢人格臂 `A3`**，拆分 **2–3 周（情绪连续性/工作非劣/防操纵）** 与 **6–8 周（慢成长/传记章节/长期自然度）**，采用双侧指标 `V_reg + V_cont`；数据用途、样本量、随机化单位与非劣界值须在试点前独立审批（OD-6），LLM 评委仅分诊、绝不单独验收。
  2. **预注册淘汰门与 6 条运行期熔断条件**：执行 `06-MVP-IMPLEMENTATION-PLAN.md` M4 量化放行门（A2 净胜 A1 ≥+10pp、工作非劣、依赖 0 升）与 6 条停止条件（无事件漂移、撤回污染、换模型改日志/失忆、出现缺席惩罚/操纵话术、`private` 及其派生泄露云端、连续高比例解析失败）。
- **考虑并否决的替代方案及理由**：
  - *否决单种子脚本测试与无对照组自测*：极易掩盖 48% 失败率或 6 路级联污染。
  - *否决单一 2 周试验一票裁决整个系统（Doubao）*：对数月周期慢成长造成高假阴性误杀。
  - *否决旧交接书“直接实施 10 项全栈 MVP”*：在无前置实验与 Owner 拍板下直接堆砌 9 模块高风险沉没成本。
- **接受的代价、残余风险与退出/淘汰条件**：
  - **代价**：严格分层拉长了“宣称完全成功”的周期（需走完 M1→M4），但使每一个阶段都具备可证伪退出点与零迁移退路。

---

## 三、对 GPT-6.2 初步整合意见 & 旧交接书的显式推翻清单

本表逐项明确我们为何**正式废止** [INTEGRATED-RESEARCH-SYNTHESIS.md](../integration/INTEGRATED-RESEARCH-SYNTHESIS.md) 与 [ANTIGRAVITY-HANDOFF.md](../integration/ANTIGRAVITY-HANDOFF.md) 中的以下 9 项缺陷裁决或约束：

| # | GPT-6.2 整合版 / 旧交接书原裁决（位置） | 推翻理由（实码 / 实验 / 证据） | 本最终方案替代裁决 |
|---|---|---|---|
| **1** | **§5.3 单轮数据流将“模型提候选 → 入账 → 投影 → 编译”放在“Provider 生成回复”之前**（`SYNTHESIS:199-205`） | 在 DSH 真实单主模型流式链路下实为**每轮 2 次串行 LLM 调用**，TTFT 与费用翻倍，且与 GPT-6.2 自身报告 L737 单调用前提自相矛盾，完全回避了 1-call Envelope 伤流式/撞 4 工具的死结。 | **推翻** → 采纳 **ADR-05**：`turn/end` 后置异步 FIFO 提取 + 离散锚定评价 + 可配 `N=1`/`N=3` 批处理，主回复 0 前置延迟。 |
| **2** | **削弱 Hunyuan A1 强基线为仅“结构化共同经历”并删去预注册淘汰量化门槛**（`SYNTHESIS:135,287`、`HANDOFF:118`） | 抽掉 A1 的“情绪标签历史”让情绪投影组打赢弱对照组，直接绕开 ZifaMem 核心命题；模糊措辞“无稳定净收益时简化”缺乏可证伪淘汰纪律。 | **推翻** → 采纳 **ADR-06 / ADR-12**：恢复含原始情绪标签历史的 A1 强基线，预注册 ≥+10pp 盲评净胜门与一键杀伤开关 `emotionProjectionEnabled`。 |
| **3** | **将 `docs/research/council/` 一笔带过为历史，丢弃 Codex 全部 BLOCKER/HIGH 与 `inference-guard` 新标记覆盖**（`HANDOFF:60,167-182`） | 现网 `main` 仍带着过期显式轮授权（B-03）、SPI `path` PII 漏检与 `inference-guard.js:85` 不识新标记（B-04）、`/trace/switch` 缺 token/JSON/布尔校验（H-05）与 `injection.js` 传 `limit=6` 饿死等实码漏洞，带病上线极高危。 | **推翻** → 采纳 **ADR-11 / S0**：S0-1 ~ S0-5（含 `lock.js:153` Windows `EBUSY/EPERM` 重试）列为接入真实 DSH（M2）的强制前置阻塞硬门。 |
| **4** | **忽略 DSH 单守卫约束，默认独立插件可自由共享 `inference-guard` 与 `TurnContext`**（`SYNTHESIS:181`、`HANDOFF:92`） | 实码证实 `dsh-memory/index.js` 零 `ctx.provide` 暴露，双建 `inferenceGuard` 会双重包裹 `ctx.llm` 并割裂会话污染表。 | **推翻** → 采纳 **ADR-02**：强制单守卫路径 A（同包 opt-in）或路径 B（先 `ctx.provide('dshMemoryHost')`），严禁双建守卫。 |
| **5** | **仅禁原始 `private` 出站，遗漏“派生私密污点传播”与 `detectPII` 窄口径声明**（`SYNTHESIS:278`、`HANDOFF:179`） | 私密事件改变的非私密 Mood/原因摘要仍会向云端侧漏隐私主题；`detectPII` 仅覆大陆手机号/身份证，不能伪装通用隐私兜底。 | **补强推翻** → 采纳 **ADR-11**：全链路派生污点继承 + 云端视图输入层硬剔除 + 窄口径透明告知。 |
| **6** | **无来源归属矩阵，偏向自身 9 模块架构与多维关系数值坐标，丢弃条件相处模式、`Sentiment` 分离与 `rule_version` 冻结**（`SYNTHESIS:166,172-182,219-224`） | 9 模块过度拆分且无工程成本对比；隐形关系坐标存在好感度复辟风险；丢失了解决工作串味、防回忆反刍与防规则升级突变（R18）的关键低成本护栏。 | **推翻** → 采纳 **ADR-02 / 06 / 07 / 08**：5 模块极简内核 + 无分数三层关系（含张力与未修复冲突）+ Whole Trait 条件相处模式 + `SentimentLink` + `rule_version` 冻结。 |
| **7** | **轻率承诺“单条错误经历撤回后所有派生状态可精确恢复”，且未定义角色库磁盘存储与跨库对账**（`SYNTHESIS:274`、`HANDOFF:175`） | 忽视第二层语义孤儿污染（Claude 实测留 7 处）与 LLM 历史因果痕迹；未解 L1 遗忘后角色库同步失效与 Windows Git 962ms 写延迟墙。 | **修正推翻** → 采纳 **ADR-03 / 04**：S3 混合存储（单主 `journal.jsonl` + `l1-sync.json` + 快照）+ 两层撤回（重放 + `depends_on` 血缘 DAG 标脏）+ L1 增量水位对账 + 诚实边界声明。 |
| **8** | **仅校验“来自真实用户轮”且停留在口头承认评估器迎合偏差，缺输入剥离与跨模型标度校准方案**（`SYNTHESIS:48,154,309`） | 真实用户轮中的粘贴 `<document>`/日志可借壳注入角色库；异构 LLM 裸浮点 appraisal 换模型即飘；`EXP-2` v2 实测强系统偏差下纯内部门控仍 `100/100` 失守（两阶段协议强 65/35 放行后条件失败仍 `77.5%`、域偏移 `80%/55%`）。 | **补强推翻** → 采纳 **ADR-05 / 07**：先分级再分批 + 按消息/区间 S2 来源核验 + 离散锚定分档评价 + 内部效应量/非清空双侧窗 + 两阶段外部校准（分列放行覆盖率、条件失败率与域偏移误差）。 |
| **9** | **旧交接书越权跳过审批门，压入 9 模块 / 10 项全栈 MVP / 13 项强门并指令“不要只交计划直接实施”**（`HANDOFF:17,135-182`） | 既自违 L202 防膨胀警告，又违背重大产品/隐私/成本决策必须由项目 Owner 拍板的治理铁律。 | **全面废止旧交接书** → 采纳 **ADR-12 / `06-MVP-IMPLEMENTATION-PLAN.md`**：先完成 M0 Owner 最小拍板门，再按 `S0 || M1 → M2 → M3 → M4` 渐进可回滚交付。 |

---

> **Phase 2 Layer A（v2）实测数据溯源索引**（原始产出：[experiments/results/report.md](./experiments/results/report.md) · [summary.json](./experiments/results/summary.json)，`37/37 PASS` / `30.96 s`）：
> - `EXP-1`（8/8：双指数核 72h 跳变 `0.0001`、多 `resolves` 连乘归 `0`、工作域 `-0.0259` 切同域主因 `ep-work-bug`、张力衰减 `0.2495→0.0565`）→ 实证锚定 **ADR-06 / ADR-08**
> - `EXP-2`（7/7：100-seed 弱偏 `0/100`、50/50 `6/100`、强 65/35 内部失守 `0.166`；两阶段协议强 65/35 放行 `40/100` 条件失败 `77.5%`、域偏移 `80%/55%`、无偏误拦 `15%`、`0.20` 复核未批硬冻结 `0.175`/`0.1999`、重复 `form` 被拒）→ 实证修正 **ADR-07 / ADR-08 / ADR-12**
> - `EXP-3`（6/6：同源撤回 `0/7` 状态残留 + `0` 孤儿、Type A 旧事实停召、L1 稳定 `memory_id` 传递隔离、`privatized` 复核绝不解封、核心溢出 `9/9`、无关误报 `0/10`）→ 实证锚定 **ADR-04 / ADR-09**
> - `EXP-4`（4/4：3 套最终完整信封 `698/670/694t <= 880t`、1,000 汉字名 `660t`、8,000 ASCII `518t`、`&/<>/伪头` 100% 转义、解包一致与 `Day 180` 时钟准确）→ 实证锚定 **ADR-09 / ADR-10**
> - `EXP-5`（8/8：1,220 轮含中段冲突主线零非有限数、保兴趣、20/20 拦缺席变体、严格双历史云端不可区分、混批拦截、`untrustedSource` 0 副作用、`workspace_id` 双向 0 字节串味）→ 实证锚定 **ADR-05 / ADR-07 / ADR-08 / ADR-11**
> - `EXP-6`（4/4：5k 存量 + `RepoLock` + `fh.datasync()` + 快照轮综合 `14.18/21.08ms`、普通轮 `14.10/19.94ms`、快照轮 `73.98/57.95ms`、1k/5k 重放 `24.34/30.64ms`、加锁恢复与完整行篡改保留现场、双进程 `200/200` 零丢失 + 锁遥测捕获 `EBUSY`/`EPERM`）→ 实证锚定 **ADR-03** 并补强 **ADR-11（S0-4）**
