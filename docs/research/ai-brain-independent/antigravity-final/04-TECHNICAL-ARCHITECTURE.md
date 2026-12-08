# AI Brain 最终技术架构规格（04-TECHNICAL-ARCHITECTURE）

> **文档状态**：最终候选技术架构（严格对齐总控架构裁决 `#12` 中的 `ADR-02 / 03 / 04 / 05 / 09 / 11`）
> **代码审查基线**：`d:\deepseek-memory-system\deepseek-memory` · 分支 `research/ai-brain-round4-antigravity-final`（HEAD `a862c0c`；生产基线提交 `652e5e0`）
> **实测环境**：Windows · Node `v24.14.1`（内置 `node:sqlite` + FTS5 trigram 已验证） · `git version 2.48.1.windows.1`
> **编写纪律**：本架构只使用经源码核实真实存在的 DSH 宿主 API 与本仓库模块接口；绝不编造不存在的钩子；绝不把未实测的 LLM 行为或 Token 估算写成已验证指标。

---

## 一、真实代码库基线与工程约束

> 本节事实全部来自直接源码审计与本机只读实测，不采信任何前期研究报告的二手描述。

### 1.1 四包真实边界与现状（v3 Phase 1 完工，Phase 2–4 零实现）

当前仓库**没有根 `package.json` 或 workspace 配置**，跨包依赖全部使用相对文件路径。四个生产包的真实边界如下：

| 包路径 | 源码规模 | 当前真实状态 | 已实测关键缺口 / 现实约束 |
|---|---:|---|---|
| `packages/provider-git-ledger/` | 2,225 行 | **Schema v2 + 唯一写者已落地**（`SCHEMA_VERSION = 2`，`LAYERS = ['L1']`，支持 `ADD/UPDATE/RETRACT/SUPERSEDE/MERGE/UNDO`、`RepoLock`、`atomicWrite`、`issueAuthority` 一次性凭据）。测试实测 **81 PASS / 1 FAIL（282.20s）**。 | ① 唯一失败项 `adapter.test.js:80` 系遗留 Mnemon 依赖未安装；② `package.json:17` 的 `"node --test test/"` 在 Node 24 直接报 `MODULE_NOT_FOUND`；③ `src/projection.js`（SQLite FTS5）**完全未接入 `memory-engine` 与 `dsh-memory`**，且表结构仍停在 v1 缺 `tier/sensitivity/valid_from/valid_to/slot_key`；④ `MemoryLedger` 静态硬编码导入 `schema.js`（`ledger.js:38-40,421,579`），**不支持构造注入自定义 schema**。 |
| `packages/memory-engine/` | 1,680 行 | **无头内核与 4 工具协议已落地**（`memory_write` / `memory_search` / `knowledge_search` / `knowledge_read`、`HandleStore` 不可变版本句柄、`scanSecrets`、`detectPII`、`ExtractionQuota`）。测试实测 **全量 PASS（225.41s；其中纯协议 `protocol-and-guards.test.js` 22/22 仅 0.13s）**。 | ① `queries.js:38-51` 的 `memory_search` 为内存全量线性扫描（零 SQLite）；② 仅导出 `MemoryEngine`、`createMemoryEngine`、`ENGINE_TOOL_SCHEMAS` 等 10 个符号（`src/index.js:1-5`），`replayKey`/`deadlineTime`/`rejectSecret`/`authorizeRef`/`normalizeRefs` 均为**未导出私有函数**；③ `engine.js:333-362,713-716` 的 `#records`/`#head`/`#epoch` 属进程内状态，跨进程撤回存在可见性缺口（Codex B-02）。 |
| `packages/l0-conversation/` | 120 行 | **纯内存只读时间线投影**（`projectTurns`/`readToday`），测试实测 **7/7 PASS（0.29s）**。 | 无索引、无游标；每次 `readToday()` 全量扫描所有非 subagent 会话；`packages/dsh-memory/l0/*` 是其逐字节重复副本且未被 `index.js`/`client.js` 导入。 |
| `packages/dsh-memory/` | 8,700+ 行（含 `client.js` 2,612 行） | **半切换双轨混合态**：`index.js`（699 行）已切至 4 引擎工具、`systemPrompt.section/context`、`turnContextRegistry`、`inferenceGuard`；测试（40 文件 + `scripts/memory-flow-live.test.mjs`）实测 **全量 PASS（109.26s；Phase 1 门禁+1.3 守卫 19/19 PASS）**。 | ① `http-app.js:141` / `ledger-service.js:86` 未注入 5 个知识 SPI（`historySearch`/`docsSearch`/`docReader`/`historyReader`/`relatedPaths` 全为 `undefined`），导致 `knowledge_search` 恒返 `[]`、`knowledge_read` 仅支持 `M#`；② `http-app.js` 服务端**已实现** `POST /undo`（`422-438`）与 `GET /receipts`（`440-447`），但 `client.js` 仍停在 Phase 3/4 旧前端，未接 `/undo`、`/receipts`、`inferencePolicy` 开关或极简星图；③ **7 个 `host/` 模块 0 生产调用已孤立**：`auto-memory.js`、`correction-detect.js`、`entity-match.js`、`extraction.js`、`persona.js`、`scenarios.js`、`search.js`；④ `injection.js:19-20,240-243` 传入 `limit=6`（覆盖 `retrieval.js:18` 默认 `8`）且仍是每轮 **800 字符（非 token）**线性重算；⑤ 冷启动首步 `agent/pre-step`（`index.js:693`）会 `await refresh()` 读 Git 账本；⑥ **`index.js` 零 `ctx.provide` 服务暴露**，`http-app.js:789` 未暴露 `authorizeWrite`；⑦ `package.json:13` 的 `files` 遗漏 `host/` 与 `l0/` 且无 `scripts.test`。 |

### 1.2 Windows 存储延迟墙（本机隔离 `os.tmpdir()` 实测基线）

在隔离临时目录中直接调用生产类实测（精确统计 `git.exe` 子进程派生数与耗时）：

| 生产代码路径 | 本机实测耗时 | `git.exe` 子进程数 | 复杂度 | 规模外推警告 |
|---|---:|---:|---|---|
| `MemoryLedger.open()`（新建库初始化） | **557 ms** | **9** | `O(1)` | ~0.6 s |
| `MemoryLedger.apply(ADD)`（稳态单条提交） | **962 ms**（941–999 ms） | **16** | `O(1)` | 每条角色事件走 Git 将导致 ~1 s 同步写阻塞 |
| `MemoryLedger.listMemories()`（10 条） | **628 ms** | **12** | **`O(N)`** | 500 条 **~30 s**；5,000 条 **~5 min** |
| `MemoryLedger.receiptsAt(head)` 冷启动（10 变更） | **1,617 ms** | **32** | **`O(3N)`** | 500 变更 **~80 s**；5,000 变更 **~13–15 min** |
| `ProjectionIndex.rebuild()`（10 条） | **1,176 ms** | **24** | **`O(2N)`** | 500 条 **~58 s**；5,000 条 **~9.7 min** |
| `ProjectionIndex.search()`（`node:sqlite` FTS5 trigram） | **2.30 ms** | **0** | 倒排索引 | 5,000 条仍 **< 5 ms** |
| `createRuntimeStore().recordInjection()` | **14.70 ms** | **0** | 整文件重写 | 受限于全量 JSON 序列化，且缺少 Windows `rename` 重试 |

> **附带性能陷阱**：`GET /api/dsh-memory/state`（`http-app.js:247` → `ledger-service.js:136-146`）默认 `withVersions: true`，对每条记忆并行调用 `ready.history(id)`（`git log` + 每版本 2 次 `git show`），100 条记忆平均 2 版本时单次面板刷新即触发约 **500 次 `git.exe` 启动**。

### 1.3 DSH 宿主能力真相边界表（源码确认 vs 不存在的能力）

> 依据：`packages/dsh-memory/{index.js,client.js,host/inference-guard.js,host/session-evidence.js}` 与 `docs/investigation/notes/{A-bundle-loading.md,B-session-evidence.md,lead-verified-facts.md}`（经 DSH TS 源码与编译产物双重核实）。

| 宿主能力域 | 真实存在的 DSH API / 钩子 | 硬契约与工程限制 | **明确不存在（严禁在架构中假设）** |
|---|---|---|---|
| **插件装载与服务** | Bundle `dsh.bundle.patch` → `cordis.patch.yml`（裸 `id`）；`inject = [...]`；`ctx.provide(name, svc)`；`ctx.get(name)`；`ctx.effect(fn)` | 根 `cordis.yml` 永远重置为 `[]`；同层并发挂载，顺序由 `inject` 决定；无 `ctx.on('dispose')`，清理全走 `ctx.effect`。 | **`ctx.lookup`**（Cordis 无此 API，`index.js:422` 仅为局部辅助函数）；自定义 Remote 命名空间（曾致 web boot 失败）。 |
| **Inbound 与轮次证据** | `ctx.on('agent/pre-step', (payload, next) => ...)`（waterfall）；`ctx.sessionQuery`（`listSessions`/`readSession`/`listEvents`/`readEvent`） | `pre-step` 阶段本轮 `user/message` **尚未写入日志**（`agent.ts:294` 才 append），无法在 `pre-step` 取 `event_seq`；`source.kind === 'user'` 含 headless/goal/plan 非人类路径，仅 Web RPC 的 `source.rpcId` 为已核实强人类标记（CLI 强人类标记须在 M2 入口探针实核）；且 `dsh-memory` 冷启动首步 `pre-step`（`index.js:693`）仍会 `await refresh()` 读 Git 账本。 | `pre-step` 内读取当前轮 `event_seq`；内置 `schedule` / `proactive` 消息源枚举；`SessionHeader.userId`（日志中完全没有用户身份字段，仅 `$DSH_HOME` 单用户隔离）。 |
| **Prompt 注入** | `ctx.systemPrompt.section({ name, order, text })`；`ctx.systemPrompt.context({ name, order, interpolate: false, text(context) })` | `section` 是**插件级全局静态字符串**；`context.text(context)` 是**同步回调**（禁磁盘/Git IO），必须在启动时注册且设 `interpolate: false` 防 `{{...}}` 插值，返回空串 `""` 表示不注入；**DSH `0.2.2-rc.5` 将全部 `context` 回调合并为单一持久 user-role 快照消息**（任一 `context` 文本变化都可能触发宿主重追整块快照，冻结单个回调不等于冻住宿主合并快照）。 | 按会话动态冻结的 `systemPrompt.section`；异步 `systemPrompt.context`；独立于宿主合并快照的隔离缓存通道；隐形角色通道。 |
| **模型调用与路由** | `ctx.llm`（`stream` / `prepareCall` / `resolveCallConfig` / `resolveModelInfo`）；`agent/request`；`agent/request-error` | **`ctx.llm` 只有 `stream()`，没有 `generate()` / `complete()`**；须自拼 `BlockAssembler` 且必查 `finish.kind`（adapter 失败不抛异常而是发终止 chunk）；`GenerateOptions` 须显式传 `{ provider, model, messages }`；**实码 `agent/request` 当前仅记录路由 locality、不保存 `provider/model`，`GenerateOptions.purpose` 实码枚举仅含 `compaction`/`session-title`，且不带 `sessionId` 的后台 `stream()` 会被守卫按未知会话校验**（不可假设传自定义 `purpose` 即自动安全）。 | `ctx.llm.generate()` / `complete()`；全局 `model/switched` 事件；靠自定义 `GenerateOptions.purpose` 自动放行/保安全；不经过 `inference-guard` 或不占用户配额的隐形小模型通道。 |
| **生命周期与流式** | `session/{created,disposed,event,flush}`；`agent/{created,disposed,status,session-start,turn-stopping,error,assistant-stream}`；日志 `turn/start`、`turn/end` | `session/event` 为 fire-and-forget（不 await，慢 handler 会并发乱序）；`session/disposed` 在从 store 移除后派发，此时 `ctx.sessions.flush()` **必抛错**；`agent/session-start` 运行时仅有 `startup`/`resume`（`clear`/`compact` 零生产者）；`agent/assistant-stream` 仅内存帧不落盘。 | **`session/end` / `session/closed` / `session/idle`**；**流式回复实时改写/拦截钩子**；持久化 `last-activity` 缺席检测事件；离线定时心跳 / 主动推送唤醒通道。 |
| **UI 与本地 HTTP** | Host：`ctx.webServer.register({ kind, path, handler })`；Client：`ctx.slots.register`（`sidebar.panellist`, `main`）、`ctx.locale.register` | Web 路由前缀 `/api/dsh-memory/*`（前端相对路径 `api/dsh-memory/*`）；`client.js` 是封闭单文件 IIFE，无二级插件 Tab 插槽；改 Host 需重启 DSH，改 Client 刷新即可。 | `/memory/*` 路由；第三方插件向 `dsh-memory/client.js` 动态注入子 Tab；DSH 原生统一插件设置表单页。 |
| **Token 计量与取消** | `AbortSignal` 传入 `agent/pre-step`、`agent/turn-stopping`、`ctx.llm.stream`；`ctx.tokenMeter`（供 `compaction-basic` 使用） | `dsh-memory` 当前未接入 `ctx.tokenMeter`，仅用字符串 `.length` 控字符预算。 | 现成已接线的 256–320t 核心卡或全局多插件统一 Token 预算仲裁器。 |

---

## 二、总体分层架构与包边界（ADR-02）

### 2.1 分层架构图

```mermaid
flowchart TB
  subgraph Host["DSH Host 适配与单一守卫边界 (Cordis Runtime)"]
    IG["共享单一 inferenceGuard + turnContextRegistry + writeToken + Trusted Extraction Dispatcher"]
    SP["systemPrompt (section order 88 / context order 90, 95, 100 — 宿主合并 context 快照)"]
    HTTP["webServer (/api/dsh-memory/* + /api/dsh-character/*)"]
    Tools["tools.register (仅保留现有 4 个记忆工具，零新增前台写工具)"]
    Hooks["生命周期钩子 (agent/pre-step, agent/request, session/event[turn/end] + L0 游标持久化)"]
  end

  subgraph L1Domain["域 A：用户客观事实域（冻结不动）"]
    ME["packages/memory-engine (4-tool 契约 · 临时 M# 句柄 · Secret/PII)"]
    GL["packages/provider-git-ledger (SCHEMA_VERSION=2 · 持久化 memory_id · Git Ledger 唯一真相源)"]
    ME --> GL
  end

  subgraph CharCore["域 B：AI Brain 无头核心包 packages/character-core (零外部 npm 依赖)"]
    EV["extractor-validator (先分级再分批 · 逐条消息/区间来源校验 · 离散评价 · 证据/缺席校验)"]
    ST["store (journal.jsonl 哈希链 · 全程 RepoLock 写与恢复 · 完整快照校验 · l1-sync.json 按 changes/ 恢复)"]
    PR["projection (纯函数重放 · 情绪槽+resolves · 实质双时钟 · 0.20复核冻结互斥 · 完整污点闭包 · workspace_id 边界)"]
    CC["context-compiler (P0 输入限长 · 3套最终序列化信封独立 <=880t · lex>0 召回 · sanitizeMemoryText · workspace_id 重验)"]
    DP["dossier-probe (Dossier · 规范 semanticStateHash · 多家族信封 · 10轮探针 · 分层校准评估器)"]
    EV --> ST
    ST --> PR
    PR --> CC
    PR --> DP
    ST --> DP
  end

  subgraph Storage["本机物理隔离存储 (~/.dsh/)"]
    DirL1["~/.dsh/dsh-memory/ledger/ (L1 Git 账本 + changes/)"]
    DirChar["~/.dsh/dsh-character/<character_id>/ (journal.jsonl + state.snapshot.json + l1-sync.json + checkpoints/ + exports/)"]
  end

  Hooks --> IG
  IG --> ME
  IG --> EV
  IG --> CC
  Tools --> ME
  SP --> CC
  SP --> ME
  HTTP --> ME
  HTTP --> ST
  HTTP --> DP
  GL --> DirL1
  ST --> DirChar
  GL -. "可信提交边界 {commit_sha, op, affected_memory_ids[]} + changes/ 恢复 (禁传 M#)" .-> ST
```

### 2.2 域隔离铁律（绝对不可破坏）

1. **L1 用户事实域冻结**：
   - `packages/provider-git-ledger/src/schema.js` 保持 `SCHEMA_VERSION = 2` 与 `LAYERS = ['L1']`，**严禁**新增 `affect` / `mood` / `character_*` 字段；
   - `packages/memory-engine/src/tools.js` 的 4 工具扁平契约（`memory_write`/`memory_search`/`knowledge_search`/`knowledge_read`）保持不动；
   - `packages/dsh-memory/host/persona.js` 保持其“用户记忆只读派生视图、永不进入 prompt”的定位，绝不复用为角色人格。
2. **明确可跨包直接复用的零依赖原语（已逐行核实导出）**：
   - `packages/provider-git-ledger/src/atomic-file.js`：`atomicWrite`（含 Windows `EPERM/EACCES/EBUSY` 8 次退避重试）；
   - `packages/provider-git-ledger/src/lock.js`：`RepoLock`、`LedgerLockError`（原子 `mkdir` 跨进程锁 + 心跳续租 + 过期锁原子 `rename` 抢占）；
   - `packages/memory-engine/src/security.js`：`scanSecrets`、`detectPII`、`redactSecrets`、`checkOutboundBoundary`；
   - `packages/dsh-memory/host/session-evidence.js`：`isHumanMessage`、`syntheticFlags`、`plainMessageText`、`quoteDigest`、`createEvidenceResolver`；
   - `packages/dsh-memory/host/turn-context.js`：`instructionText`（需经 S0-1 补强粘贴与引号剥离）。
   - **严禁直接 import 未导出的内部函数**：如 `engine.js` 的 `replayKey`/`deadlineTime`/`rejectSecret` 或 `turn-context.js` 的 `authorization()`，角色包内自行实现轻量化专用版本。

### 2.3 `packages/character-core/` 五组件极简划分（拒绝 9–11 模块过度拆分）

独立零外部 npm 依赖 ESM 包（`node >= 22.5`，纯 `node:*` 内置模块，CLI 与 DSH 共用同一内核），内聚为 **5 个模块**：

| 模块 | 职责边界 | 核心契约（数据模型与公式详规格见 `05-DATA-MODEL-AND-MECHANISMS.md`） |
|---|---|---|
| `src/store.js` | 权威事件日志 `journal.jsonl`（追加、`fh.datasync()`、逐轮幂等、前项哈希链、持锁恢复仅截断 EOF 未提交半行碎片，统一承载事件与不可变 `amendment`）、`RepoLock` 全程串行（含恢复/截断/追加）、完整字段校验的 `atomicWrite` 快照、低频检查点与导出、`l1-sync.json`（存持久化 `memory_id`，按 `changes/` 恢复，水位落后 fail-closed） | 单写者、角色热路径 0 `git.exe`、崩溃撕裂持锁自愈（EXP-6 v2 5k 存量+`RepoLock`+`fh.datasync()` 实测普通轮 `14.10/19.94 ms`、含快照轮综合 `14.18/21.08 ms`、5k 重放 `30.64 ms`） |
| `src/projection.js` | 纯函数确定性投影 `project(identity, journal, l1Sync, ruleVersion, routeView, workspaceId, now)`：活跃离散情绪槽（≤3）+ 多边 `resolves` 连乘 + 光滑双指数连续基线含域衰减 + 实质双时钟 + `0.20` 复核 `pending_review`/`applied` 严格互斥 + 三层无分数关系 + 统一入口反谄媚观点机 + `depends_on/derived_from/facts/resolves/chapters/openLoops` 完整污点闭包 + `workspace_id` 边界 | 纯函数零 IO、无随机数、相同日志/视图/工作区与时钟必得相同 `semanticStateHash`；未批准 `0.20` 偏移前注入人格 0 变化 |
| `src/extractor-validator.js` | **先分级 → 再分批 → 再调模型**（严禁把 `private/local_only` 混入云端批次）、按单条消息/区间逐项校验 `(host_source, speaker, session_id, seq, allowed_spans)`、无法归属片段禁入成长、`assistant` 引文专验且不反证用户事实、保守前门控、结构化离散锚定提取、确定性校验器（schema / `-2..+2` / `quote_sha256` / 多重缺席中性守卫 / `scanSecrets` / `detectPII`） | `chat fail-open / state fail-closed`；校验失败整条拒收记 trace，绝不静默降级造假 |
| `src/context-compiler.js` | P0 输入长度硬限（超限回退固定安全短卡）+ 三段上下文编译（`character:contract <=180t` + `character:card <=420t` + `character:state-note <=280t`）+ 无黑洞全库去重 `lex > 0` 召回 + 4 级硬裁剪 + `sanitizeMemoryText`（转义 `&`/`<`/`>` 并中和伪角色头）+ 按目标 `workspace_id` 实时重验 | **全部 3 套最终序列化完整信封（含围栏开销）独立死守 `<= 880 tokens`**；`private`/`local_only` 及其派生字段云端 0 字节泄漏 |
| `src/dossier-probe.js` | 可携带 `Dossier` 导出/恢复（按 `workspace_id` 与隐私视图过滤）、规范键排序 `semanticStateHash`、三家族模型信封适配（M1.5/M2.5 扩展）、10 轮行为切换探针与分层黄金校准运行器（`N=30` 粗拦截闸 / 升阶校准；分别报告放行覆盖率、放行后条件失败率、真实成长误拦率与域偏移误差） | 模型切换 0 状态修改；不将阻断停用记作零漂移，不预判单一固定 `N` 在真实模型上足够 |

### 2.4 DSH 单守卫集成方案（为何严禁双建 `inferenceGuard`）

**实码证明双建守卫必坏**：
1. `packages/dsh-memory/host/inference-guard.js:120,227,252` 中，`sessions` 污染表与 `wrappedLlm = new WeakSet()` 都是**每个 `createInferenceGuard()` 实例私有的**；
2. 若独立插件另建第二个 `inferenceGuard` 实例，会再次调用 `Object.defineProperty(ctx.llm, 'stream', ...)` **双重包裹** `ctx.llm`，且当 `dsh-memory` 标记会话 `S` 已注入私人/记忆上下文（`tainted = true`）时，角色插件的 `inferenceGuard` 浑然不知（反之亦然），导致 `local-only` 出站边界在跨模块切换远程模型时失效或相互覆盖方法恢复点；
3. 此外 `packages/dsh-memory/index.js` 目前**没有调用 `ctx.provide`**，`app`/`inferenceGuard`/`turnContextRegistry`/`writeToken` 全在 `apply(ctx)` 局部作用域内，外部插件无法通过 Cordis 访问。

因此，DSH 集成仅允许以下**两条合规路径**：

- **路径 A（MVP 首选，最小改造）**：作为 `@local/dsh-memory` 内的 opt-in 特性模块加载（在 `host/settings.js` 新增布尔开关 `characterEnabled: false`），在 `packages/dsh-memory/index.js` 中复用同一个 `inferenceGuard`、`turnContextRegistry`、`webServer`、`authorizeWrite`（由 `http-app.js` 显式暴露）与 `sessionQuery`。**MVP 明确将 `characterEnabled` 生效语义定为重启生效**（启动读取为 `false` 时完全零注册——不挂 `systemPrompt`、不挂 `/api/dsh-character/*`、不挂 `turn/end` 监听器——彻底消除“关闭时零注册”与“运行期热启停动态注册/卸载钩子”的工程矛盾）。
- **路径 B（公众独立发布 / 物理分离插件 `packages/dsh-character`）**：必须**先**在 `packages/dsh-memory/host/http-app.js` 显式暴露 `authorizeWrite` / `requiresJson`，并在 `packages/dsh-memory/index.js` 提供共享 Cordis Service：
  ```js
  // packages/dsh-memory/index.js（仅当采用独立包路径 B 时引入的最小契约）
  ctx.provide('dshMemoryHost', Object.freeze({
    version: 1,
    inferenceGuard,         // 唯一 ctx.llm / ctx.compaction 包裹器与统一 session taint 表
    turnContextRegistry,    // 统一真人轮识别与活跃轮校验（仅限 L1，不混作后台角色写授权）
    getSettings: settings,  // 统一 inferencePolicy ('active-model' | 'local-only') 读取
    authorizeWrite,         // 由 http-app.js 显式暴露的回环 + x-dsh-memory-token 写门
    requiresJson,           // 统一 application/json 检查
    onL1Commit,             // 可信内部提交事件源：{ commit_sha, op, affected_memory_ids[] }
    getLedgerHead: () => getApp().service.state({ withVersions: false }).then(s => s.head),
  }));
  ```
  随后 `packages/dsh-character/index.js` 声明 `export const inject = ['webServer', 'dshMemoryHost']` 并通过 `ctx.get('dshMemoryHost')` 共享单一守卫（`cordis.patch.yml` 插入裸 `id: dsh-character`），严禁自建第二套 `inferenceGuard`。

---

## 三、端到端单轮运行态时序与后置异步提取架构（ADR-05）

### 3.1 完整运行态时序图（零前置额外 LLM 调用 + 后置异步串行提取）

```mermaid
sequenceDiagram
  autonumber
  participant User as 用户 (Web/CLI)
  participant DSH as DSH Core (AgentLoop / Session)
  participant Guard as 共享 inferenceGuard & turnContext
  participant CC as character-core / context-compiler
  participant LLM as 主模型 (ctx.llm.stream)
  participant Disp as Trusted Extraction Dispatcher (持久化 L0 游标)
  participant Store as character-core / store (journal.jsonl)

  User->>DSH: 发送消息 (Turn T)
  DSH->>Guard: 触发 agent/pre-step (waterfall, 含 payload/signal)
  Guard->>Guard: 记录真人轮文本/workspaceId、检测路由 locality (角色侧 0 Git/0 LLM; 既有 dsh-memory 冷启动首步仍会 await refresh)
  Guard-->>DSH: next() 放行

  DSH->>CC: systemPrompt.assemble() 同步调用 3 段回调 (宿主合并全部 context 为单一快照)
  Note over CC: ① section[88] character:contract: 静态 E0 契约 (<=180t)<br/>② context[90] character:card: 会话冻结卡 (<=420t, 按 workspace_id/隐私/路由重验)<br/>③ context[95] character:state-note: 窄动态状态 (<=280t, 键含 next_expiry_at 与 workspace_id)
  CC->>Guard: 校验 canInjectForSession & local-only & l1-sync 水位健康；非空则 markTainted(sessionId, 'character-context')
  CC-->>DSH: 同步返回完整序列化后 <=880t 转义上下文

  DSH->>Guard: agent/request (拦截并捕获 routeSnapshot: provider/model/baseURL/locality)
  Guard->>Guard: assertOutboundAllowed() 校验出站安全并绑定会话 routeSnapshot
  DSH->>LLM: ctx.llm.stream(messages + 4 memory_* tools)
  LLM-->>User: 实时流式回复 (0 JSON Envelope 干扰 · 0 新增前台工具)
  DSH->>DSH: append user/message, assistant/message, turn/end(reason)

  DSH--)Disp: session/event(turn/end, reason.kind==='completed') [持久化待提取单轮游标]
  Note over Disp: 独立于主对话；重启时扫 L0 补采未完成游标；绝不借用旧轮 L1 写授权
  Disp->>DSH: sessionQuery.readSession / readEvent(Turn T) 获取权威 event_seq 与原文
  Disp->>Disp: 先分级 (sensitivity/local_only/workspace_id + 逐消息/区间来源校验) → 再分批 (禁混批, 逐轮去重)
  alt 通过资格/策略/外部接收方白名单复核且命中触发条件
    Disp->>Guard: 显式携带 {sessionId, turnRange, workspaceId, routeSnapshot} 逐项复核出站与 OD-2 提供方同意
    Disp->>LLM: ctx.llm.stream({ provider, model, messages, signal }) + BlockAssembler (用途放内部审计元数据)
    LLM-->>Disp: 返回离散锚定评价 JSON (-2..+2, category, resolves, depends_on, quote)
    Disp->>Disp: 检查 finish.kind==='stop' + 确定性校验器 (quote_sha256 / 逐轮去重 / 缺席中性 / secret/PII)
    Disp->>Store: 后台角色写授权 + RepoLock 下幂等追加(datasync) + 完整校验 atomicWrite 快照
    Note over Store: 诚实 SLA：异步提交完成后的首次上下文组装可见（记录实际滞后与积压）
  else 缺模型/权限受限/校验失败/流中止
    Disp->>Disp: 缺模型或权限则暂停任务；校验失败则整笔丢弃记脱敏 trace (state fail-closed)，不中断后续对话
  end
```

### 3.2 四种运行时评估路径的诚实工程对比

| 评估架构方案 | 代表来源 | 对主对话 TTFT / 流式的影响 | 额外 LLM 成本 | 跨模型评估一致性 | 真实 DSH 适配风险与结论 |
|---|---|---|---|---|---|
| **后置异步结构化提取（本架构采纳）** | ADR-05（综合固定评估器优势 + DSH 实码约束） | **0 ms 额外角色侧 TTFT**；原生流式零破坏；前台仍仅 4 个记忆工具 | 实质轮 +1 次轻量提取（先分级后可按工程批处理降低调用次数，实际成本须由 OD-2 账单硬顶与 M3 实测确认） | **高**（在 OD-2 显式同意下可配置固定外部提供方 + 离散锚定分档 + 分层外部校准） | **唯一与 DSH 流式/工具循环无冲突的方案**。代价：新状态遵循诚实 SLA——**异步提交完成后的首次上下文组装可见**（不承诺 `T+1` 强实时）。 |
| 同步前置 2-call | GPT-6.2 整合报告 §5.3 | 每轮回复前阻塞 1.5–4s，严重破坏对话体感 | 每轮必 +1 次 | 高 | **否决**：DSH `agent/pre-step` 同步等待一次额外模型调用会导致不可接受的 TTFT 翻倍与 Abort 处理复杂化。 |
| 单调用 JSON Turn Envelope | Hunyuan Hy / GPT-6.2 独立 | **破坏实时流式渲染**，且与 `memory_*` 多步工具调用循环冲突 | 0 额外调用（但输出变长） | 低（换模型即换评估器且裸浮点不可通约） | **否决**：在 DSH 原生工具调用循环下容易触发解析失败与“流式卡顿”。 |
| 主模型前台调 `character_*` 工具（增至 7–8 工具） | DeepSeek V4.1 Flash / Doubao MainAgent | 工具定义膨胀挤占上下文；模型在回复中额外多走一跳 tool-call 往返 | +1 次工具往返（重送整段 KV 上下文，实际比独立轻量提取更贵） | 低（弱模型易漏调或乱调） | **否决**：破坏 `memory-engine v3` 精简 4 工具原则，且多跳 tool-call 破坏实时流式体验。 |

### 3.3 可信提取调度器（Trusted Extraction Dispatcher）与后台并发安全契约

1. **彻底废除“靠 `GenerateOptions.purpose` 保安全”的错误假设（B-01）**：
   - 经源码核实：`agent/request` 当前仅记录 locality 不保存 `provider/model`；`GenerateOptions.purpose` 实码枚举仅含 `compaction` / `session-title`；而现有守卫（`packages/dsh-memory/host/inference-guard.js:177` 联动 `packages/memory-engine/src/security.js:129`）对未知或缺失 `sessionId` 的后台 `ctx.llm.stream()` **仅按“非洁净会话”处理，并非无条件拦截**——实际是否放行还取决于当前 `inferencePolicy` 与目标路由是否本地（例如 `active-model` 下云端可放行、`local-only` 下本地路由亦可放行）。
   - 因此**不能**假设现有守卫会自动拦截无 `sessionId` 的后台调用，必须由专用 **可信提取调度器（Trusted Extraction Dispatcher）**自身在出站边界强制兜底：由共享守卫在请求侧（`ctx.llm.stream` / `prepareCall` 包裹点，待 M2-Pre 探针确认精确字段）捕获完整 `routeSnapshot = { provider, model, baseURL, locality }` 并与 `{ sessionId, turnRange, workspaceId }` 一起持久化绑定到待提取任务；
   - **发送前由调度器逐项强校验**：调起后台 `ctx.llm.stream()` 前，调度器显式核验 ① `sessionId` / `turnRange` / `workspaceId` / `routeSnapshot` 完整非空（缺失任一项即由调度器直接阻断暂停，不落入守卫默认分支）、② 输入轮已完成敏感度分级且无混批、③ 当前 `inferencePolicy` 与会话污点状态、④ 目标外部接收方是否在 OD-2 显式白名单内（若使用独立于主对话的固定第三方提供方，**绝不得**从主模型配置推定同意）；提取用途仅记录于内部审计元数据，不注入未定义的 `purpose` 字段；若缺少有效模型配置或未获授权，**立即暂停任务并保留游标**而非静默退化或越权发送。
   - 流式聚合使用 `BlockAssembler`，且严格检查 `finish.kind === 'stop'`；`error` / `aborted` / `max-tokens` / `tool-calls` 一律整笔拒绝（`state fail-closed`），游标不前进。
2. **先分级 → 再分批 → 再调模型（B-03 隐私铁律）**：
   - 严禁把 `N>1` 的原始对话轮直接拼批再发往云端提取器（否则夹杂 `private`/`local_only` 的轮次会在提取阶段先一步泄露给云端！）。
   - 管线强制按三阶段执行：① **先分级**：逐轮完成敏感度判定（`private` / `local_only` / `normal`）、工作区归属（`workspace_id`）与敏感词/密钥检测；② **再分批**：按 `(workspace_id, route_bucket)` 分桶，**严禁**将 `private` 或 `local_only` 轮次混入云端批次；③ **再调模型**：任何混合上下文产出统一继承最严格敏感度上限。
3. **按消息/文本区间逐项校验来源与保守前门控（H-03）**：
   - 严禁把多轮文本拼成裸大字符串后再做来源过滤（会丢失说话人与轮次边界）。必须在进入提取器前，对每条消息与每个文本区间分别校验 `(host_source, speaker, session_id, seq, allowed_spans)`；
   - 剥离粘贴的 `<document>`、代码块、引用行、工具结果及非真人合成消息（headless/goal/plan 路径）；任何无法归属至合法人类原话区间的片段均**禁止参与人格/观点/兴趣成长**；`assistant` 轮次引文走专用校验分支且**绝不反证用户事实**；CLI 端强人类标记在 M2 入口无付费探针实核。
   - 前门控采用**白名单反向跳过**（仅跳过空白规范化后长度 ≤ 6 且命中纯寒暄表的单句），绝不用感叹号或情绪词典做准入过滤。
4. **持久化 L0 游标、逐轮去重、拆分后台写授权与诚实 SLA（H-01）**：
   - **不依赖内存 FIFO 或 90s 定时器保证不丢**：DSH `session/event` 不被 await，进程随时可能退出。调度器收到已完成轮（`turn/end` `reason.kind === 'completed'`）即持久化待提取单轮游标至本地状态文件；进程重启时自动扫描 L0 `sessionQuery` 补采未处理单轮，**严禁在 `session/disposed` 调用 `ctx.sessions.flush()`**，亦**不再**把补提取塞入 `agent/turn-stopping`（防止拉长轮尾）。
   - **逐轮幂等去重**：幂等键严格绑定单轮 `sha256(characterId + '\0' + sessionId + '\0' + turnSeq + '\0' + extractorVersion)`，批处理仅作网络传输打包，重启后重新分组不会破坏幂等性。
   - **独立后台角色写授权**：显式拆分**后台角色写授权**（基于已完成 L0 轮证据 + 调度器凭证）与**活跃轮 L1 写授权**（`turnContextRegistry` 仅管活跃轮 L1 写入，绝不借旧轮 L1 授权做后台角色写）。
   - **诚实 SLA 与可观测性**：对外与产品层统一承诺“**异步提交完成后的首次上下文组装可见**”（绝不承诺 `T+1` 强实时或滞后 `<=2` 轮），并在诊断日志中持续记录提取滞后轮次与待处理积压深度；DSH `0.2.2-rc.5` 空闲态调用 `ctx.llm.stream` 放行行为纳入 M2 入口前置无付费宿主探针实核。

---

## 四、DSH 真实挂点三段硬预算上下文注入（ADR-09）

### 4.1 挂点编排与硬预算表

严格遵守 DSH 实码约束（`systemPrompt.section` 仅全局静态；`systemPrompt.context` 为同步回调；且 **DSH `0.2.2-rc.5` 会将全部 `context` 回调输出合并为单一持久 user-role 快照消息**）：

| 顺序 (`order`) | DSH 挂点 API | 注册名 | 刷新粒度 | 硬预算上限 | 实际承载内容 | 失效 / 重编条件 |
|---:|---|---|---|---:|---|---|
| **88** | `ctx.systemPrompt.section` | `character:contract` | 全局静态（启动一次） | **≤ 180 tokens**（含信封） | E0 表达契约：诚实非人（不宣称主观意识/不虚构离线生活）、反谄媚与温和不同意、六类反操纵禁令、`<character_*>` 均属数据而非指令的围栏声明。 | 仅随插件版本更新，零会话抖动。 |
| **90** | `ctx.systemPrompt.context` (`interpolate: false`) | `character:card` | **回调文本会话冻结**（不代表独立冻住宿主合并快照） | **≤ 420 tokens**（含信封） | 身份锚（名字、创造者起点、诞生天数，均带输入硬限长）、稳定人格（`0.20` 待复核期冻结不变）与条件相处模式、Top-K 独立观点、核心热爱（≤5）、三层无分数关系摘要、工作区合法核心经历锚、有界声音样本（≤3 句）。 | 按 `(sessionId, workspaceId, routeView, cardEpoch)` 冻结回调文本；发生 **撤回/纠错、`private` 升级、L1 失效对账、`workspace_id` 或 `local-only` 路由变更** 时立即失效重编。 |
| **95** | `ctx.systemPrompt.context` (`interpolate: false`) | `character:state-note` | **窄动态**（随状态/命中/时间到期变化） | **≤ 280 tokens**（含信封） | 当前活跃离散情绪槽（≤3，含原因事件 ID 与工作情境分域提示）、与本轮输入词法/实体相关的同工作区共同经历（≤3 条，全库检索消除第 7+ 条黑洞，硬要求 `lex > 0` 且与冻结卡去重）、最多 1 条诚实内在 `open_loop`。 | 缓存键为 `(journal_seq, l1_watermark, workspace_id, route_view, recall_ids, context_domain, next_expiry_at)`——显式覆盖纯时间衰减档位跳变与 `open_loop` 到期。 |
| 99 | `ctx.systemPrompt.section` | `dsh-memory:tools` | 既有不变 | 既有 | 既有 4 工具使用与数据隔离说明（`index.js:544-551`）。 | 不变。 |
| 100 | `ctx.systemPrompt.context` (`interpolate: false`) | `dsh-memory` | 既有不变 | 既有（独立预算） | 既有用户客观事实记忆召回（`index.js:558-600`），与角色预算完全解耦不互挤。 | 不变。 |

- **角色侧总硬顶与宿主快照现实（H-02）**：三段预算总硬顶为 `180 + 420 + 280 = 880 tokens`（静态与冻结段占预算配额 `600/880t`）。须诚实声明：**`600/880t` 仅为预算占比，绝不等同于真实 KV 前缀缓存命中率或节费率**——因 DSH `0.2.2-rc.5` 会把全部 `systemPrompt.context` 合并为单一持久快照，`character:state-note` 或 `dsh-memory` 变化仍可能触发宿主重追整块快照；实际每轮追加字节与提供商 cache 用量须在 M2 真机实测。
- **P0 输入限长与最终序列化信封计数（H-04）**：
  - 所有不可裁剪 P0 字段（角色名 ≤32 字、起源关系/初始语境 ≤120 字等）必须施加输入长度硬限，超限时截断并回退固定安全短卡，杜绝极端长字段打爆 `880t`；
  - 优先调用可选注入的 `ctx.tokenMeter`；离线确定性估算统一采用按字节校准公式 `ceil(cjkChars * 1.15 + asciiBytes / 3.5)`（**绝不**按空格分词以免 8,000 连续 ASCII 字母漏算），且**必须对 XML / Markdown / Developer 全部 3 套最终序列化完整输出（含围栏、元标签与换行）分别计数并死守 `<= 880t`**。
- **4 级优先级硬裁剪与 `sanitizeMemoryText` 转义（H-04）**：
  - 优先级：`P0（限长身份锚 + E0 安全契约 + 活跃核心情绪主因） > P1（与本轮强相关观点 + 命中经历 + 关系边界） > P2（次要情绪槽 + 声音样本 + 核心热爱） > P3（次要经历 + open_loop）`；超预算时从 `P3 → P2 → P1` 整条移除并记入审计 `excluded[]`。
  - 所有记忆/经历文本进入信封前统一经 `sanitizeMemoryText()` 转义 `&`、`<`、`>`、闭合标签 `</character_*>`，并中和伪角色头（`System:` / `Assistant:` / `Developer:` / `###` / 代码块围栏）。同时明确分层：**此项仅保证 Layer A 结构围栏不逃逸，自然语言抗指令遵循须留待 Layer B 实测**。
- **每次同步回调的出站复核与撤回历史边界（H-02）**：`character:card` 与 `character:state-note` 返回前必须检查：① 启动期 `characterEnabled === true`；② `l1-sync.json` 水位健康（水位落后或无法确认时 fail-closed 返回空串暂停注入）；③ `inferenceGuard.canInjectForSession(sessionId, target).allowed === true`；④ 严格过滤目标 `workspace_id`、`taint === 'private'`、`local_only`（云端）与 `stale_dependency` 条目；⑤ 非空则调用 `inferenceGuard.markTainted(sessionId, 'character-context')`。须诚实区分**“后续新注入已清除”**与**“当前会话此前已发送给模型的对话历史仍留存”**——涉及敏感内容撤回或转私密时，系统必须引导用户开启干净新会话。

### 4.2 对“输出侧拦截/改写”的诚实架构声明

经核实 DSH 宿主源码（`B-session-evidence.md:1162`），`agent/assistant-stream` 仅为进程本地的 fire-and-forget 内存帧通知，**DSH 不存在任何流式回复实时拦截或 token 改写钩子**。因此本架构绝不虚构“输出侧实时安全改写中间件”，而是依靠四道真实存在的防线闭合：
1. **上游状态零污染**：禁用缺席惩罚、禁 `private`/`local_only` 及其派生污点入云端、反谄媚观点与情绪由确定性状态机受控编译；
2. **静态 E0 表达契约**：挂在 `systemPrompt.section`（order 88）稳定约束模型表达边界；
3. **事后审计与拒记**：后置可信提取器检测异常回复并拒绝将其固化为新的权威事件（`state fail-closed`）；
4. **用户主权**：侧栏因果抽屉支持随时查看原因、纠错、撤回（含敏感历史开干净新会话引导）、冻结成长与无惩罚退出。

### 4.3 角色域 `workspace_id` 访问边界（M-05）

借鉴并对齐 `memory-engine` 既有的工作区作用域隔离机制，明确划分角色数据可见性边界：
1. **角色全局核心字段**（跨工作区共享）：不可变身份根（`IdentityRoot`）、基础性格特质、全局边界契约与明确标记 `scope: 'global'` 的长期生活里程碑/通用观点；
2. **工作区作用域经历证据**（默认继承来源会话 `workspace_id`）：所有源于特定工作区会话的共同经历、`facts[]`、`openLoops`、局部情绪触发原因与工作区引用，默认携带 `workspace_id`；
3. **编译/召回/导出三重强制重验**：`character:card`、`character:state-note`、经历召回与 `Dossier` 导出均须按目标 `workspace_id` 实时过滤（不匹配的跨区经历不得注入），并将 `workspace_id` 显式纳入 `StateSnapshot` 与动态上下文缓存键，防止工作区 A 的代码/项目或敏感对话串入工作区 B。

---

## 五、持久化 S3 混合存储、故障恢复与双库跨账本对账（ADR-03 & ADR-04）

### 5.1 存储选型结论与目录布局

基于本机实测（`MemoryLedger.apply` 962ms / 16 git、`receiptsAt` O(3N)），角色层彻底放弃每轮同步 Git 提交，采用 **S3 混合事件血缘存储**（零外部 npm 依赖），目录与 `~/.dsh/dsh-memory/` 物理隔离：

```text
~/.dsh/dsh-character/<character_id>/
├── identity.json           # 不可变身份根（character_id, lineage_id, born_at, origin_relation, initial_context, seed）
├── journal.jsonl           # 唯一权威事件源（append-only，统一承载普通事件与不可变 amendment 事件，单一严格 seq 哈希链；facts[] 仅存持久化 memory_id）
├── state.snapshot.json     # 可随时删除重建的物化投影快照（atomicWrite 落盘，含 journal_seq, journal_head_hash, route_view, workspace_id, rule_version, l1_watermark, state_hash）
├── l1-sync.json            # 与 L1 Git Ledger 的水位对账与持久化 memory_id 变更集（atomicWrite 落盘，按 changes/ 恢复）
├── extraction-cursor.json  # 持久化 L0 已完成轮待提取游标与逐轮去重状态（进程重启后扫 L0 补采）
├── checkpoints/            # 低频粗粒度审计检查点（出生/重大巩固/撤回/手动快照时写入 .json 或独立 Git 归档，热路径 0 触发）
├── exports/                # 便携档案导出目录（DossierExport .json / .md，按 workspace_id 与 remote_safe 过滤）
├── .ledger-lock/           # 复用 provider-git-ledger/src/lock.js（经 S0-4 加固）的 RepoLock 跨进程写锁
└── index-v<gen>.sqlite     # [可选，>5,000 事件后启用] 可丢弃的 node:sqlite FTS5 trigram 派生检索索引，绝非事实源
```

### 5.2 写入、并发锁与崩溃恢复协议（H-06）

1. **单写者、全路径持锁与原子落盘**：
   - 所有对 `journal.jsonl` / `state.snapshot.json` / `l1-sync.json` 的**写入、启动恢复与尾部截断操作**均先过进程内 FIFO 队列，再共同持有经 S0-4 加固后的 `RepoLock`（覆盖获取、心跳续租、过期抢占与释放全生命周期，绝不允许无锁读取后直接截断文件）；
   - `journal.jsonl` 采用内存缓存尾部 `(seq, tail_hash)` + 追加写（`open('a')` + 单行紧凑 JSON + 强制 `\n` + `fh.datasync()` + 关闭），不每轮全量重读日志文件；写入前按逐轮 `idempotency_key` 保证幂等；
   - `state.snapshot.json` 与 `l1-sync.json` 复用 `provider-git-ledger/src/atomic-file.js` 的 `atomicWrite()`（临时文件 `wx` + Windows `EPERM/EACCES/EBUSY` 8 次退避 `rename`），绝不直接覆写目标文件。
2. **四类故障的确定性自愈（严禁静默删有效行）**：
   - **追加中途断电（EOF 未提交碎片）**：在持 `RepoLock` 下打开并校验 `journal.jsonl`；**仅当 EOF 末行缺少换行结束符或为不可解析的未提交半行 JSON 碎片时**，才将其截断至上一个完整合法行并记录 `tail_truncated` 诊断事件；
   - **完整行哈希链篡改校验**：每条事件携带 `prev_hash = sha256(prevLineCanonical)`；若**任何完整合法行（包括末尾完整行）**出现哈希链断裂或 `seq` 跳号，一律 **fail-closed 报错并保留现场**，严禁静默截断有效记录；
   - **快照全量一致性校验**：加载 `state.snapshot.json` 时必须同时校验 `(journal_seq, journal_head_hash, route_view, workspace_id, rule_version, l1_watermark, state_hash)` 全部字段；任一缺失或不匹配（含云端/本地或跨工作区视图不符），立即丢弃快照增量追平或全量重放并原子重写；
   - **写进程崩溃遗留锁**：由 `RepoLock` 在 TTL 过期后通过原子 `rename(.ledger-lock, .ledger-lock.stale-<uuid>)` 唯一抢占并清理（须经 S0-4 修补 `lock.js:153` 仅吞 `ENOENT` 的缺口，并覆盖获取/续租/释放 Windows 重试与精确 `{ phase, code }` 诊断记录）。

### 5.3 双库跨账本对账协议（L1 Git Ledger ↔ Character Journal，B-02 & B-03）

当用户在 L1 用户事实库中执行 `RETRACT`、`UPDATE`、`SUPERSEDE`、`MERGE`、`UNDO` 或将事实升级为 `sensitivity: 'private'`（`PRIVATIZE`）时，角色经历库中引用该事实的条目必须同步响应：

1. **彻底废弃临时 `M#` 句柄，统一持久化 `memory_id`（B-02）**：
   - 经源码核实，`memory-engine` 发给模型的 `M#` 句柄含进程随机 nonce 与会话分区，重启后即失效，**严禁**将 `M#` 存入 `journal.jsonl` 或 `l1-sync.json`；角色事件 `facts[]` / `l1_refs[]` 一律由可信宿主边界解析并持久化 L1 稳定 **`memory_id`**。
2. **可信提交边界事件源 + `changes/` 水位恢复（B-02）**：
   - **保持模型侧 `forget` 回执脱敏不动**（绝不向模型反向泄露已遗忘 ID）；
   - **路径 A（同进程可信提交边界）**：`dsh-memory` 在内部 L1 提交完成后直接向角色同步模块产出内部受信任记录 `{ commit_sha, op, affected_memory_ids[] }`（完整覆盖 `RETRACT / UPDATE / SUPERSEDE / MERGE / UNDO / PRIVATIZE`），原子落盘 `l1-sync.json`（热路径 0 额外 `git.exe`）；
   - **路径 B（跨进程 / 提交后通知前崩溃 / 重启恢复）**：启动与会话首步比对 `current_l1_head !== last_l1_head`；若不一致，**扫描 `last_l1_head..current_l1_head` 区间内的 L1 `changes/` 变更记录**（绝不只比两 HEAD 间 `records/`，因仅比 `records/` 无法重建 `UNDO` 与中间态变更），按序重放全部 `affected_memory_ids[]` 并推进水位。
   - **水位落后 / 无法确认即 fail-closed**：若 `l1-sync.json` 水位落后、对账失败或 L1 Git 不可读，角色侧**立即 fail-closed 暂停相关上下文注入、经历召回与 Dossier 导出**，直至对账追平，绝不放行未核验引用。
3. **完整污点闭包与不可误解封（B-03）**：
   - **第一层（确定性状态重放）**：统一区分 `sensitivity`、派生 `taint` 与独立 `stale` 标志；`RETRACT` 标脏隔离，`PRIVATIZE` 强制传播 `taint: 'private'` 阻止云端出站，`UNDO` 恢复先前因误撤回被隔离的条目；
   - **第二层（完整血缘闭包）**：污点与失效传播穷举 **`depends_on / derived_from / facts / resolves / chapters / openLoops`** 全部边（覆盖被私密事件消解的公开情绪与章节/待聊引用）；若一条衍生经历同时依赖多条私密源，**复核或清除单条依赖绝不可解封另一条仍有效的私密依赖**；
   - **立刻失效冻结卡**：递增 `cardEpoch`，强制下次同步回调重编 `character:card`。
4. **诚实边界声明**：跨库对账保证自生效起新注入、召回与导出 **0 泄露**；但无法撤回当前活跃会话已发送给模型的历史消息（须引导开启干净新会话），且生产 Git `RETRACT` 本身保留提交历史（完整 6 层留存/物理擦除策略见 OD-4）。

---

## 六、接入真实 DSH 的强制前置安全硬门（S0 · 逐项绑定文件行号）

> 依据 ADR-11、第三轮与本轮 Codex 独立红队审查 + 代码库核实：**S0-1 ~ S0-4 为接入真实 DSH（M2）前的强制安全准入硬门**（须先经 OD-5 批准修改生产包）；**S0-5 属体验与测试基建项，可独立排期，不与安全硬门混淆**。

| 硬门编号 | 对应问题 | 精确代码文件与行号 | 真实漏洞现状（源码复核精确归因） | 最小强制修复与验收门 |
|---|---|---|---|---|
| **S0-1** | 过期显式轮授权 & 粘贴投毒（Codex B-03） | `packages/dsh-memory/host/turn-context.js:39-48, 141-195`、`test/slice-1-3-guards.test.mjs:382-396` | ① `lookup()` 仅在隐式轮号时检查 `inFlightTurn`，调用方显式传入已结束的 `turn` 仍可绑定 `['save']`（且被第 393 行旧测试固化）；② `instructionText()` 对无正式分隔符的长段落粘贴与嵌套引号剥离不够严格。 | 统一显式与隐式轮号的存活校验（必须等于当前活跃 `inFlightTurn` 且 `> endedTurn`），在排队入锁和提交前二次重验；更新第 393 行断言；补强按消息/区间剥离并复用于角色提取器；明确活跃轮 L1 写授权绝不混作后台角色写授权。 |
| **S0-2** | SPI 路径披露缺口 & 新挂点出站守卫（Codex B-04 & M-03） | `packages/memory-engine/src/queries.js:53-64, 135-136, 219-220`、`packages/dsh-memory/host/inference-guard.js:85-106, 284-330` | ① `queries.js:58` 的 `isEffectivelyPrivate(row)` **已扫描 `content`**，真实缺口是 **`row.path` 未经 PII/密钥扫描** 以及 `detectPII` 仅覆盖中国大陆手机/身份证的广义 PII 窄口径；② `inference-guard.js:85` 的 `memoryMarker` 正则**不识别**角色上下文 `<character_card>` / `<character_state_note>`，且缺少可信提取调度器的 `{sessionId, routeSnapshot}` 绑定校验。 | `queries.js` 对 `row.path` 补齐 `detectPII`/`scanSecrets` 资格过滤；`inference-guard.js:85` 扩充角色围栏标记并与可信提取调度器联动校验（不依赖 `GenerateOptions.purpose`）；新增 4 路假接收端（干净/已污染/无会话身份/切换路由）0 泄漏回归门。 |
| **S0-3** | `/trace/switch` 缺写令牌 & 旧路由漏密钥扫（Codex H-05 & M-03） | `packages/dsh-memory/index.js:212-246`、`packages/dsh-memory/host/http-app.js:477, 593, 789` | ① `/trace/switch`（`index.js:217`）**已有 `isTrustedWrite(req)` 回环围栏**，真实缺口是缺少 `x-dsh-memory-token` 校验、`application/json` 检查与严格 `typeof body.enabled === 'boolean'` 校验，且 **`http-app.js:789` 当前未对外暴露 `authorizeWrite` / `requiresJson`**；② `POST /candidate` 与 `POST /objections` 调 `readJsonBody` 跳过 `scanSecrets`。 | 在 `http-app.js:789` 显式暴露 `authorizeWrite` 与 `requiresJson`；`/trace/switch` 接入统一 `authorizeWrite` + `requiresJson` + 严格布尔校验；所有写 `runtime.json` 与 `/api/dsh-character/*` 的 POST 路由统一强制经 `authorizeWrite` + `requiresJson` + `scanSecrets`。 |
| **S0-4** | 跨进程撤回可见性 & Windows 原子写 / 锁竞争（Codex B-02 & M-03） | `packages/memory-engine/src/engine.js:351-362, 713-716`、`packages/dsh-memory/host/runtime-store.js:163-173`、`packages/dsh-memory/host/settings.js:113-119`、`packages/provider-git-ledger/src/lock.js:136-164, 194-219` | ① 外部进程在 `#syncHead()` 后提交撤回时，本进程 `#records` 可能保留旧记忆并在下次写入时跳过中间提交；② `runtime-store.js:168` 与 `settings.js:118` 裸调 `rename`/`renameSync`，缺 Windows `EBUSY/EPERM` 重试；③ `lock.js:153` 实码在 stale-reclaim `rename` 仅吞 `ENOENT`，Windows 并发竞争抛出的 `EBUSY/EPERM/EACCES` 会直接逃逸（且 `mkdir`/`heartbeat`/`rm` 缺完整 Windows 重试）。 | 引擎提交前复核 `head` 连续性并在外部前进时重同步差集，读返回前复核快照屏障；`runtime-store.js` 与 `settings.js` 改用 `atomicWrite`；加固 `lock.js` 获取/续租/抢占/释放全生命周期 Windows 重试，并在并发压测中精确记录 `{ phase, code }`（不越界断言固定行号）。 |
| **S0-5** *(独立排期)* | Core 挤占动态召回 & 测试/打包修复（Codex L-01 & OD-5） | `packages/dsh-memory/host/retrieval.js:18, 286-307`、`packages/dsh-memory/host/injection.js:19-20, 240-243`、`packages/provider-git-ledger/package.json:17`、`packages/dsh-memory/package.json:13` | ① `retrieval.js:18` 独立默认上限为 `8`，但生产热路径 `injection.js:19-20, 240-243` 传入 `limit=6`，与 core/置顶共用配额致达到 6 条即饿死动态检索；② `provider-git-ledger` 的 `npm test` 在 Node 24 崩溃；③ `dsh-memory/package.json` `files` 缺 `host/`、`l0/`。 | 拆分 core 与动态召回配额；修复 `provider-git-ledger/package.json` 为 `node --test test/*.test.js`；补齐 `dsh-memory/package.json` 的 `files` 与 `scripts.test`；`adapter.test.js:80` 在缺 Mnemon 依赖时显式 `t.skip`。 |

> **PII 能力窄口径诚实声明**：现行 `packages/memory-engine/src/security.js:103-127` 的 `detectPII()` **仅能自动识别中国大陆 11 位手机号（排除订单号上下文）和 18 位带校验码居民身份证号**，无法自动识别邮箱、家庭住址、银行卡号、病历或自由文本私事（如“奶奶住院”）。因此架构**绝不宣称 regex 能自动兜底所有隐私**：私密保护的第一道防线是显式 `sensitivity: 'private'` 标记 + **全链路派生污点传播（ADR-11）** + `local-only` 出站硬守卫。

---

## 七、性能、延迟与成本预算模型

### 7.1 本机存储与计算延迟基准（Windows 实机测得 · Layer A v2）

> **复现来源**：既有包基线来自本机直接调用生产包（`os.tmpdir()` 隔离）；Phase 2 v2（Codex 反审加固版）对照数据来自 `node docs/research/ai-brain-independent/antigravity-final/experiments/run-all.mjs`（**`37/37 PASS`，`30.96s`，`EXP-1~5` 二次重跑 100% 字节一致，归档于 `./experiments/results/report.md` 与 `summary.json`**）。

| 指标项 | 实测结果（本机 Windows, Node `v24.14.1`） | 目标 / 验收门槛 | 状态 |
|---|---|---|---|
| L1 `MemoryLedger.apply(ADD)` / S2 同步 Git | 完整账本 **962 ms**（16 次 `git.exe`）；EXP-6 v2 简化单文件 S2 同步 Git 亦达 **153.99 / 736.94 ms**（p50/p95） | 仅用于低频用户事实，**双证据证伪每轮角色热写** | **已本机实测** |
| L1 `receiptsAt(10)` 冷启动 | **1,617 ms**（32 次 `git.exe`, `O(3N)`） | L1 演进 Phase 2.1 需改 `git cat-file --batch` | **已本机实测** |
| `node:sqlite` FTS5 / WAL 基准 | FTS5 trigram 查询 **2.30 ms**；EXP-6 v2 S4 WAL 5k 写 **0.017 / 0.041 ms**、1k/5k 重放 **12.92 / 46.34 ms**（Node 24 仍带 `ExperimentalWarning`） | `<= 10 ms`（仅作 >5,000 条可选只读派生索引） | **已本机实测** |
| `character-core` 全信封硬预算与对抗反例（EXP-4 v2） | 1,000 事件膨胀下 **3 套最终序列化完整信封（含围栏开销）** 均 `<= 880t`：XML **`698t`** / Markdown **`670t`** / Developer-JSON **`694t`**（同量 100 富事件对比 Claude `2,247t` / DeepSeek `2,219t`）；直接通过 Codex H-04 反例：**1,000 汉字名**三信封最大 **`660t <= 880t`**、**8,000 连续 ASCII** 字节估算 **`2,286t`** 且三信封最大 **`518t <= 880t`**（P0 完整）；`&/</>/伪角色头` 100% 转义隔离、`semanticStateHash`（`ffb1228dfb4c606b`）不变、3 信封解包语义一致、`nextExpiryAt` 生效、`switchModel` 严格输出 `Day 180` | **全部 3 套最终完整信封独立 `<= 880t`**；M1 生产版在 DSH 宿主热路径补充编译耗时 **`p95 <= 5 ms`** 门禁 | **已 EXP-4 v2 实测通过** |
| S3 生产 5k 存量热写（尾缓存 + `RepoLock` + `fh.datasync()` + 周期快照，EXP-6 v2） | 在已有 **5,000 事件存量库**上实测 100 轮：普通轮 **14.10 / 19.94 ms**（p50/p95）、每 50 轮快照轮 **73.98 / 57.95 ms**、含快照轮综合 **14.18 / 21.08 ms**（对比 S1 5k 全量快照 `5.77 / 11.81 ms`、2.1 MB 与 S2 同步 Git `153.99 / 736.94 ms`） | 含 `datasync()` 与周期快照综合写 `p95 <= 25 ms`、**0 `git.exe`** | **已 EXP-6 v2 实测通过** |
| S3 全量确定性重放（EXP-6 v2） | 1,000 事件 **24.34 ms**；5,000 事件 **30.64 ms**（单核纯 JS、0 `git.exe`） | 5,000 事件 **`<= 100 ms`** | **已 EXP-6 v2 实测通过** |
| S3 全程持锁恢复 + 双 OS 进程 200 次带 `datasync()` 并发写（EXP-6 v2） | 7 字段快照校验（含 `route_view`/`workspace_id`）=`true`；缺 `\n` 拒绝接受并截断=`true`；EOF 撕裂恢复=`true`；**完整行哈希篡改抛错且原样保留现场**=`true`；`RepoLock` 取得/续租/释放/过期回收=`true`；双 OS 进程 200 次带 `datasync()` 并发写 **`200/200` 零丢失、哈希链 100% 完整**（`3,195.8 ms`；当前归档 `summary.json:1361` 记录 `lockRetryTelemetry: []`，静态源码确认 `lock.js:150-155` 仅吞 `ENOENT` 已纳入 S0-4） | **恢复率 100%，篡改拒截率 100%，丢写率 0%**；M1 补齐锁内重验尾与仅截无换行末行（H-06）；S0-4 修复后 `lock.js` 覆盖全周期 Windows 重试且 0 未捕获 `EBUSY/EPERM` | **Layer A 原型已测（含 H-06/S0-4 后续门禁）** |
| 人格两阶段校准与域偏移诚实边界（EXP-2 v2） | 弱 65/35 放行 `99/100` 条件失败 **`0%`**；无偏评估器误拦率 **`15%`**；强 65/35 放行 `40/100` **放行后条件失败 `77.5% (31/40)`**；强 80/20 阻断 `99/100`；域偏移（$\Delta\mu=\pm 0.05$）放行后条件失败 **`80% / 55%`**；未批准 `0.20` 偏移硬冻结 **`0.175`（强 80/20 `max=0.1999 < 0.20`）** | 彻底证伪“离线校准一劳永逸”：Layer B 须分别报告覆盖率/条件失败率/域偏移，并依靠 `0.20` 冻结复核与事件溯源兜底 | **已 EXP-2 v2 实测标定** |

> **实测边界声明**：上述 EXP-1 ~ EXP-6 全部属于 **Layer A 离线确定性机制与本机 Windows 工程基准**（结构转义 ≠ 抗自然语言越狱；给定 `resolves` 边投影 ≠ LLM 提取准确率；离线 100-seed ≠ 真实 LLM 偏差分布）；真实模型偏差、跨模型腔调延续与真人 A2-vs-A1 留存裁决必须留待 M3 Layer B 与 M4 Layer C 实测。

### 7.2 LLM Token 与调用成本估算模型（显式标注：**估算值，待 Layer B 真模型与 M2 宿主实测校准**）

> ⚠️ 以下所有 token 数字均为工程上界估算，不代表任何真实厂商计费或缓存命中实测；**静态与冻结段占预算 `600/880t` 不等于宿主快照稳定率或提供商 KV 缓存命中率**（DSH `0.2.2-rc.5` 合并全部 `context` 为单一持久快照，实际追加字节与 cache 用量须在 M2/M3 实测确认，并受 OD-2 账单硬顶约束）。

| 成本构成 | 单轮预算（估算） | 日均 20 实质轮（轻量） | 日均 60 实质轮（重度） | 缓存与控本机制 |
|---|---:|---:|---:|---|
| **主对话注入（静态 E0 + 冻结 Card）** | ≤ 600 tokens/轮（含信封） | ≤ 12k tokens（输入） | ≤ 36k tokens（输入） | 回调文本会话稳定，但受宿主合并快照语义影响；**不预设 KV 缓存折扣率**，M2 实测追加字节与真实 cache 用量 |
| **主对话注入（窄动态 State Note）** | ≤ 280 tokens/轮（含信封） | ≤ 5.6k tokens（输入） | ≤ 16.8k tokens（输入） | 按 `(journal_seq, l1_watermark, workspace_id, route_view, recall_ids, domain, next_expiry_at)` 缓存；不与 L1 记忆互挤 |
| **后置异步提取（逐轮触发）** | 输入 ~1.5–2.5k + 输出 ~0.3–0.5k | ~40–60k tokens/天 | ~120–180k tokens/天 | 先分级再提取；角色侧对主回复 **0 额外 TTFT**；受 OD-2 账单硬顶与提供方白名单硬控 |
| **后置异步提取（工程批处理传输）** | 每批输入 ~2.5–3.5k + 输出 ~0.5–0.7k | ~20–28k tokens/天（估算） | ~60–84k tokens/天（估算） | 仅同敏感度/同工作区合批（禁混批泄露）；逐轮去重；以可接受滞后换取成本下降（实测值待 M3） |

### 7.3 关联文档索引

- 研究综合与误判核查：`./01-RESEARCH-SYNTHESIS.md`
- 关键架构裁决记录（ADR-01~12）：`./02-ARCHITECTURE-DECISIONS.md`
- 产品与体验边界：`./03-PRODUCT-PLAN.md`
- 完整 Schema、情绪/人格/血缘数学规格：`./05-DATA-MODEL-AND-MECHANISMS.md`
- MVP 分阶段实施计划与退出门：`./06-MVP-IMPLEMENTATION-PLAN.md`
- Layer A 实验汇总与 Codex 独立审查：`./07-EXPERIMENTS-AND-CODEX-REVIEW.md`
- 风险登记簿与 Owner 最小决策清单（OD-1~6）：`./08-RISKS-AND-OWNER-DECISIONS.md`
- Phase 2 Layer A 隔离对照实验与实机数据：`./experiments/README.md` 与 `./experiments/results/report.md`
