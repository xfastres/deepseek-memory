# AI Brain 第四轮独立研究最终整合交付（Antigravity Final）

> **一句话架构总览**：以 **零依赖无头核心 `packages/character-core`** 物理隔离于既有 L1 用户客观事实域（冻结 `SCHEMA_VERSION=2`），采用 **S3 哈希链日志 + `RepoLock` + 完整校验快照** 替代热路径同步 Git，经 **专用可信提取调度器（先分级 → 再分批 → 再调模型）** 异步提取离散锚定评价，以 **三段全信封 `<= 880t` 硬预算** 注入 DSH，并设 **预注册 A1 强基线情绪淘汰杀伤开关** 与 **三层验证纪律（Layer A / B / C）**。

---

## 一、核心架构选型速查表（ADR-01 ~ ADR-12 · 研究收口定稿 · 附 Codex 二轮审查门禁）

| 架构维度 | 最终定案 | 明确否决的错误方向 | 详文出处 |
|---|---|---|---|
| **域边界与集成** | 域 A（L1 客观事实）冻结不动；域 B 独立为零外部依赖 `packages/character-core`（目录 `~/.dsh/dsh-character/<character_id>/`）；DSH 侧共享单一 `inferenceGuard` + 显式暴露 `authorizeWrite`；MVP 开关 `characterEnabled: false` **重启生效** | 往 `provider-git-ledger` `schema.js` 塞角色字段；复用 `host/persona.js`；双建 `inferenceGuard`；假定热启停与零注册并存 | [02](./02-ARCHITECTURE-DECISIONS.md) · [04](./04-TECHNICAL-ARCHITECTURE.md) |
| **存储与恢复（S3）** | 单主哈希链 `journal.jsonl`（事件 + `amendment`）+ 内存尾缓存 + `fh.datasync()` + 全程持 `RepoLock`（含恢复/截断）+ 7 字段全校验 `atomicWrite` 快照 + `checkpoints/` + `exports/`；>5k 条按需外挂可丢弃 `node:sqlite` FTS5 | 每轮同步 Git（Windows 实测 `154~962 ms`）；重型并行 SQLite 真相源；无锁截断或静默删哈希错完整行 | [04 §5](./04-TECHNICAL-ARCHITECTURE.md) · [05 §2](./05-DATA-MODEL-AND-MECHANISMS.md) |
| **L1 跨库对账** | 角色 `facts[]` 彻底废弃临时 `M#` 句柄，只存持久化 **`memory_id`**；可信提交边界产出 `{commit_sha, op, affected_memory_ids[]}`（覆盖 6 类 op，保持模型 `forget` 回执脱敏）；重启扫 **`changes/`** 恢复；水位落后即 fail-closed 暂停注入/召回/导出 | 存进程临时 `M#` 外键；仅比两 HEAD 间 `records/`（漏 `UNDO`）；多私密依赖下复核单条误解封 | [04 §5.3](./04-TECHNICAL-ARCHITECTURE.md) · [05 §2.4](./05-DATA-MODEL-AND-MECHANISMS.md) |
| **运行态提取与隐私** | **专用可信提取调度器**绑定 `{sessionId, turnRange, workspaceId, routeSnapshot}`，发送前逐项复核资格/策略与 OD-2 提供方白名单（不靠自定义 `purpose`）；**先分级 → 再分批 → 再调模型**；持久化 L0 游标 + 逐轮去重 + 独立后台角色写授权；诚实 SLA“提交后首次组装可见” | 同步前置 2-call；单调用 JSON Envelope；前台增至 7–8 工具；混批先发原文泄露隐私；借旧轮 L1 授权写角色库；依赖内存 FIFO / `turn-stopping` | [04 §3](./04-TECHNICAL-ARCHITECTURE.md) · [05 §6](./05-DATA-MODEL-AND-MECHANISMS.md) |
| **上下文注入与隔离** | 三段挂点 `character:contract[88]` / `character:card[90]` / `character:state-note[95]`（XML 围栏 `<character_card>` / `<character_state_note>`）；P0 输入限长 + **3 套最终序列化完整信封独立 `<= 880t`**；`sanitizeMemoryText` 转义 `&/</>` 与伪角色头；动态缓存键含 `next_expiry_at` 与 **`workspace_id`**；诚实承认 DSH rc.5 合并 `context` 快照现实（不把静态预算占比冒充缓存命中率） | 不限长 P0；按空格分 ASCII 词；`68.2%` 缓存命中误述；无 `workspace_id` 隔离；编造流式输出改写钩子 | [04 §4](./04-TECHNICAL-ARCHITECTURE.md) · [05 §7–8](./05-DATA-MODEL-AND-MECHANISMS.md) |
| **情绪、人格与退场** | 离散情绪槽（≤3）+ 多边 `resolves` 连乘 + 光滑双指数连续基线 + 双层工作分域（`λ=0.20`）+ `emotionProjectionEnabled` 一键淘汰门；实质经历双时钟 + `0.20` 复核 `pending_review` 与 `applied` 严格互斥 + 分层校准**分别报告放行覆盖率/放行后条件失败率/域偏移**（撤回“`N=100` 已足够”） | 仅连续 VA 叠加；OU 弹性锚误杀真实成长；把阻断停用记作 0 漂移；声称离线校准一劳永逸 | [03](./03-PRODUCT-PLAN.md) · [05 §4–5](./05-DATA-MODEL-AND-MECHANISMS.md) |
| **前置安全硬门（S0）** | **S0-1 ~ S0-4 严格阻塞 M2**（`turn-context.js` 活跃轮校验、`queries.js:58` `row.path` 与角色围栏守卫、`http-app.js:789` 暴露 `authorizeWrite` + `/trace/switch`、`engine.js` 跨进程撤回与 `lock.js:153` Windows 重试）；**S0-5**（召回配额与打包）独立排期 | 带 Codex 漏洞直接接入真实 DSH 会话主链 | [04 §6](./04-TECHNICAL-ARCHITECTURE.md) · [06 §2](./06-MVP-IMPLEMENTATION-PLAN.md) |

---

## 二、完整交付文档与实验导航索引

> **独立审查补充：** [09-GPT-6.2-INDEPENDENT-REVIEW.md](./09-GPT-6.2-INDEPENDENT-REVIEW.md) 为 GPT-6.2 对本批交付的独立审查，结论为“研究可保留、生产准入不通过”；不覆盖原始报告，也不改变 Codex 第二轮状态。

| 文档 / 目录 | 定位与核心内容 | 适合谁读 |
| [`09-GPT-6.2-INDEPENDENT-REVIEW.md`](./09-GPT-6.2-INDEPENDENT-REVIEW.md) | GPT-6.2 独立审查：隐私/工作区/人格门控/存储/Schema/法规与证据口径问题；列出 P0/P1 和实施准入条件 | Owner / 独立评审者 |
|---|---|---|
| [`01-RESEARCH-SYNTHESIS.md`](./01-RESEARCH-SYNTHESIS.md) | 八组独立研究证据矩阵、共识与根本分歧、对仓库与宿主能力的实码误判核查 | Owner / 架构评审 |
| [`02-ARCHITECTURE-DECISIONS.md`](./02-ARCHITECTURE-DECISIONS.md) | **ADR-01 ~ ADR-12** 完整架构裁决记录、推翻 GPT-6.2 整合稿与旧交接书的 9 项证据清单 | 架构师 / 研发负责人 |
| [`03-PRODUCT-PLAN.md`](./03-PRODUCT-PLAN.md) | 产品理念、诞生到长期成长生命周期、去仪表盘体验、6 层数据保留语义与双层合规边界 | Owner / 产品设计 |
| [`04-TECHNICAL-ARCHITECTURE.md`](./04-TECHNICAL-ARCHITECTURE.md) | 真实代码基线与 DSH 宿主真相表、5 模块边界、可信提取调度器、三段注入与 `workspace_id` 边界、S3 存储与 S0 硬门 | 后端 / 宿主集成工程师 |
| [`05-DATA-MODEL-AND-MECHANISMS.md`](./05-DATA-MODEL-AND-MECHANISMS.md) | 完整数据 Schema（`IdentityRoot` / `JournalEvent` / `l1-sync.json` / `StateSnapshot`）、情绪/人格/观点/血缘与 6 通道污点闭包数学规格 | 核心算法工程师 |
| [`06-MVP-IMPLEMENTATION-PLAN.md`](./06-MVP-IMPLEMENTATION-PLAN.md) | 取代旧交接书的渐进路线（`M0 → S0 / M1 瘦身闭环 / M2-Pre 无付费探针 → M2 → M3 → M4`）、反膨胀清单与定量退出门 | Owner / 工程排期 |
| [`07-EXPERIMENTS-AND-CODEX-REVIEW.md`](./07-EXPERIMENTS-AND-CODEX-REVIEW.md) | 第四轮原型复现批判、Phase 2 v2 六组隔离对照实验完整实测报告，以及 **Codex MCP 独立红队审查与逐条闭环归档** | 评审者 / 质量门禁 |
| [`08-RISKS-AND-OWNER-DECISIONS.md`](./08-RISKS-AND-OWNER-DECISIONS.md) | 五大域分层风险登记簿、9 项诚实未解前沿（U1–U9）、**6 项 Owner 最小拍板决策（OD-1 ~ OD-6）**与熔断回退预案 | **项目 Owner 首读拍板** |
| [`experiments/`](./experiments/README.md) | 零依赖可复现 Layer A 实验代码（`engine-candidate.mjs`、`exp1~6`、`run-all.mjs`）及实测产出 [`results/report.md`](./experiments/results/report.md) / [`results/summary.json`](./experiments/results/summary.json) | 任何需一键复现者 |

---

## 三、一键复现命令与 Phase 2 v2 实测摘要

```powershell
# 在仓库根目录执行（Windows PowerShell 5.1 / Node >= 22.5；实测 Node v24.14.1）
node docs/research/ai-brain-independent/antigravity-final/experiments/run-all.mjs
```

- **实测结果**：**`37/37` Layer A 检查项全通过**（耗时 `30.96s`；`EXP-1~5` 二次重跑 **100% 字节一致**；`os.tmpdir()` 零残留）。
- **关键量化实证（详见 [`experiments/results/report.md`](./experiments/results/report.md) 与 [`07`](./07-EXPERIMENTS-AND-CODEX-REVIEW.md)）**：
  - **EXP-1（8/8）**：给定 `resolves` 边 1 步切换主因，多边连乘衰减（`0.0938 → 0`）；光滑双指数基线 72h 跳变 `0.0001`（vs Claude `0.053`）；工作域压制跨日串味至 `-0.0259` 并按衰减权重切换至同域工作主因 `ep-work-bug`。
  - **EXP-2（7/7 · 重大诚实统计发现）**：内部门控 E3 压弱 65/35 至 `0/100`、保真小满成长 `2 项>=0.05`（OU 锚误杀 `0 项`），`0.20` 未批准偏移硬冻结在 `0.175`（强 80/20 `max=0.1999`）；但诚实拆报 `05 §5.4` 两阶段校准后证实：**无偏误拦 `15%`**、**强 65/35 放行 `40/100` 中条件失败率高达 `77.5% (31/40)`**、**域偏移（$\Delta\mu=\pm 0.05$）放行后条件失败率达 `80% / 55%`**——彻底破除离线校准一劳永逸幻觉。
  - **EXP-3（6/6）**：同源事件撤回实现 Layer-1 `0/7` + Layer-2 `0` 孤儿；`L1 privatized` 即使经 `acknowledge_recheck` 亦绝不解封；Type A 纠错令旧误记停止召回；溢出核心召回 `9/9`、无关查询误报 `0/10`。
  - **EXP-4（4/4）**：1,000 事件膨胀下 **3 套最终序列化完整信封** 均 `<= 880t`（XML **`698t`** / Markdown **`670t`** / Developer-JSON **`694t`**）；直面 Codex 反例：**1,000 汉字名**三信封最大 **`660t`**、**8,000 连续 ASCII** 字节估算 `2,286t` 且三信封最大 **`518t`**；`&/</>/伪角色头` 100% 转义隔离。
  - **EXP-5（8/8）**：1,220 轮主线（含中段冲突）递归 `Number.isFinite()` 零异常；300 轮闲聊 + 80 天静默保留核心兴趣；20/20 拦截缺席抱怨；10 条 `private`（含 `resolves` 公开情绪/章节/待聊）+ `local_only` 云端视图 **100% 双历史比特级不可区分**、混批前置拦截=`true`；`untrustedSource` 0 副作用；`ws-alpha`/`ws-beta` 双向 0 字节隔离。
  - **EXP-6（4/4）**：5k 存量库 + 尾缓存 + `RepoLock` + `fh.datasync()` + 每 50 轮快照写：普通轮 **`14.10 / 19.94 ms`**、快照轮 `73.98 / 57.95 ms`、含快照综合 **`14.18 / 21.08 ms`**（对比 S2 同步 Git **`153.99 / 736.94 ms`**）；1k/5k 重放 **`24.34 / 30.64 ms`**；全程持锁恢复 + 7 字段校验 + **完整行哈希篡改抛错保留现场**；双 OS 进程 200 次带 `datasync()` 并发写 **`200/200` 零丢失**（当前归档 `summary.json:1361` 记录 `lockRetryTelemetry: []`；`lock.js:150-155` 仅吞 `ENOENT` 的静态源码缺陷保留在 S0-4）。

---

## 四、四层状态边界声明与 Codex MCP 独立红队审查最终归档

> **核心纪律声明**：**`37/37` Layer A 实验通过仅代表一次性研究原型在离线隔离脚本中的局部检查项通过，绝不代表整个架构或生产系统已经通过验收。** 研究阶段在此正式收口，所有未关闭的 `BLOCKER` 与 `PARTIAL` 项均原样保留并转化为 M0/S0/M1/M2/M3 的硬工程准入门禁。

1. **必须严格区分的四个现实层级（绝不混同或越界外推）**：
   - **① 已通过的 Layer A 隔离实验（`37/37 PASS`）**：纯 Node.js 离线确定性脚本与 Windows 临时目录基准，验证一次性研究原型的部分数学不变量、100-seed 统计抗偏与失效区、撤回/污点样例、预算估算与本机存储延迟基线（归档于 `experiments/results/`）。
   - **② 尚未完全符合最新规范的一次性研究原型（已冻结封存，不作生产代码）**：`experiments/engine-candidate.mjs` 与 `exp1~6` 在第二轮 Codex 审查中暴露出多项与 `05` 最新规范未完全对齐的滞后与实现缺口（包括 `B-02` 小写操作/单 ID/无水位、`B-03` 缺分级归 `normal` 与缺章节/待聊边、`H-02` 94h→95h 缓存键错误、`H-03` 控制事件先改状态后校验、`H-04` 同估算器自测、`H-06` 截断带换行坏 JSON 与锁内未复验尾、`H-07` 长期豁免与缺引文哈希核验、`M-01` 180 天硬截断、`M-02` 缺候选 100 事件同行数据、`M-05` 字段名与默认工作区过滤缺陷）。经 Owner 裁定不再继续修补一次性原型，上述缺口全部并入 M1 正式包准入验收条件。
   - **③ 尚未实现的生产能力（仓库 `packages/` 零改动）**：`git diff --name-only main` 为空——`packages/character-core` 正式包、`dsh-memory` 单守卫接线与 Trusted Extraction Dispatcher、L1 `changes/` 跨库对账流水线、以及 `S0-1 ~ S0-4` 生产包安全修补均尚未实施；未读取真实私人记忆，未调用付费 API，未下载大模型。
   - **④ 必须在 M1 / M2 / M3 / M4 阶段完成的真实集成与外推测试**：
     - **M1 生产内核门**：严格按 `05` 规范重写的 `packages/character-core` 正式单测（完整覆盖上述所有原型滞后项）；
     - **M2 真实 DSH 宿主集成门**：四路假接收端出站测试（`B-01`）、真实 `changes/` 回执多 ID / `UNDO` / 水位落后三处同步关闭测试（`B-02`）、真实序列化出站请求与完整 `Dossier` 双历史比对（`B-03`）、游标落盘/重启双时序崩溃恢复（`H-01`）及 M2-Pre 无付费宿主探针；
     - **M3 Layer B / M4 Layer C**：真实异构 LLM 偏差/条件失败率/域偏移/自然语言抗越狱实测，以及真人双周期盲测裁决 `A2 vs A1`。
2. **本地 Codex MCP 独立反方审查最终归档（不美化、保留 `PARTIAL` 原状）**：
   - **第一轮独立审计**（`codex::gpt-6.2-astra` · `read-only` · `reasoningEffort: high`）：裁决 **`CHANGES_REQUIRED`**（3 BLOCKER + 7 HIGH + 5 MEDIUM + 1 LOW + 6 项 OD 精炼）。
   - **第二轮定向复验**（同配置 · `runId: run_cd73c0c511b45f86`）：裁决仍为 **`CHANGES_REQUIRED`**——独立复核归档 `37/37` 并只读重跑 EXP-1（`8/8`）、EXP-2（`7/7`），确认 **`L-01`、`OD-1`、`OD-4`、`OD-6` 为 `CLOSED`**，**`B-01 ~ B-03`（保留 `BLOCKER` 级别）、`H-01 ~ H-07`、`M-01 ~ M-05`、`OD-2 / OD-3 / OD-5` 均为 `PARTIAL`**。
   - **收口处置**：本轮收口已一次性修正 5 处文档口径矛盾，但**严格保留 Codex 二轮全部 `PARTIAL` 判定、审查依据与未闭环原因（绝不将 `PARTIAL` 改为 `CLOSED`）**；`B-01 ~ B-03` 专项闭环门禁与全量后续实施准入清单完整归档于 [`07-EXPERIMENTS-AND-CODEX-REVIEW.md §5.3–§5.5`](./07-EXPERIMENTS-AND-CODEX-REVIEW.md) 与 [`06-MVP-IMPLEMENTATION-PLAN.md §4.2`](./06-MVP-IMPLEMENTATION-PLAN.md)。

---

## 五、项目 Owner 最小决策清单速览（OD-1 ~ OD-6 · 区分已闭环陈述与待拍板项）

> 普通工程选型已由首席架构师自主裁决；以下 **6 项** 涉及范围、成本、合规与生产代码修改授权。其中 **`OD-1`、`OD-4`、`OD-6`** 的决策书在 Codex 二轮复验中已评定 **`CLOSED`**（保留关闭依据，待 Owner 签批）；**`OD-2`、`OD-3`、`OD-5`** 已在本轮统一文档口径，但仍保留 Codex 二轮 **`PARTIAL`** 记录并作为**待 Owner 决策事项**（不代 Owner 拍板），详见 [`08-RISKS-AND-OWNER-DECISIONS.md §4`](./08-RISKS-AND-OWNER-DECISIONS.md)：

| 编号 | 决策事项 | Codex 二轮文档状态 | 核心拍板内容 | 推荐默认（仅供参考，待 Owner 决断） |
|---|---|---|---|---|
| **OD-1** | 发布与使用范围 | **`CLOSED`**（三闸门与法务边界已写清） | 区分 ① 个人本机自用 / ② 邀请真人试点 / ③ 面向公众服务三道独立闸门（公开前须独立法务核定） | 先仅授权 ① 个人本机自用 |
| **OD-2** | 外部提取成本与提供方同意 | **`PARTIAL`**（已移除未测 50% 承诺，待 Owner 拍板） | 设定账单硬顶、允许接收对话原文的外部提供方白名单（固定第三方评估器须显式同意）与“零额外前置模型调用 + 提交后首次组装可见”异步滞后 SLA | 设硬顶 + 明确白名单 + 接受异步滞后 |
| **OD-3** | 不可变身份承诺与重置/分叉权 | **`PARTIAL`**（已统一 `born_name`/`display_name`/改名事件语义，待 Owner 拍板） | 锁定不可变身份承诺（创造者/`character_id`/`lineage_id`/`born_name`/诚实边界）、正式改名留史规则及重置、备份分岔显式二选一规则 | 锁定核心承诺，允许正式改名留史、显式重置与分岔确认 |
| **OD-4** | 6 层数据保留与删除矩阵 | **`CLOSED`**（6 层处置与限制已写清） | 明确停止新注入 / 同会话历史 / 角色日志 / 检查点 / 导出副本 / 物理擦除策略，及 Git `RETRACT` 留史与多私密依赖禁误解封 | 隐私优先隔离 + 引导开干净新会话 |
| **OD-5** | 修改现有生产包授权 | **`PARTIAL`**（已统一 M1 开工/S0 授权合入/阻塞 M2 三时点，待 Owner 拍板） | 是否批准修改现有生产包（`dsh-memory` / `memory-engine` / `provider-git-ledger`）以闭合 M2 安全准入（S0-1~S0-4；S0-5 独立排期） | 批准独立 PR 落地 S0-1~S0-4 |
| **OD-6** | Layer B 评测与真人试点授权 | **`CLOSED`**（已撤 `N=100` 充分性断言并拆独立试点门） | 批准受控小额评测端点白名单、金额硬顶与超预算自动停机（含人工标注/复校准口径）；M4 真人试点在 M3 后独立审批启动 | 先批受控 Layer B 预算，M4 独立审批 |
