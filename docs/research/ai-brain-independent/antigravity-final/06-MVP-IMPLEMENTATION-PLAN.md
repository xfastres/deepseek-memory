# AI Brain 最小可运行产品实施计划（06-MVP-IMPLEMENTATION-PLAN）

> **文档状态**：最终候选工程实施路线（严格对齐总控架构裁决 `#12`、`04-TECHNICAL-ARCHITECTURE.md` 与本机代码实测基线）
> **分支纪律**：严禁直接修改 `main`；正式开发时从最新 `main` 拉出独立功能分支（如 `feat/ai-brain-s0-security`、`feat/ai-brain-character-core`），经 PR 与项目 Owner 审查后方可合并。
> **与旧交接书的关系**：本计划**正式取代** `docs/research/ai-brain-independent/integration/ANTIGRAVITY-HANDOFF.md` 中的越权直冲排期（旧交接书跳过 Owner 审批门、一次性塞入 9 模块全闭环、忽略第三轮 Codex S0 安全阻塞项、并混淆 Layer A/B/C 验证层级）。本计划改为**分阶段、可并行、可裁剪、带硬杀伤开关**的渐进交付路径。

---

## 一、总体阶段编排与依赖拓扑

```mermaid
flowchart LR
  M0["M0: Owner 最小决策拍板门<br/>(0.5天 · 零代码 · OD-1~6)"]
  S0["S0: DSH 既有安全准入硬门<br/>(S0-1~S0-4 阻塞M2; S0-5 独立排期)"]
  M1["M1: 瘦身真最小无头闭环 packages/character-core<br/>(4-5天 · 证据→事件→撤回→恢复→安全注入)"]
  M15["M1.5/M2.5: 跨模型信封/章节/探针扩展<br/>(2-3天 · M3 前置)"]
  M2P["M2-Pre: 无付费 DSH 宿主探针<br/>(0.5-1天 · 路由/关停/冷启动/CLI标记)"]
  M2["M2: 单守卫 DSH 集成 + 最小抽屉 UI<br/>(5-7天 · 重启生效开关 + 可信调度器 + 3段注入)"]
  M3["M3: Layer B 真实多模型校准与切换探针<br/>(3-5天 · 覆盖率/条件失败率/域偏移)"]
  M4["M4: Layer C 真人双周期盲测 (A0/A1/A2 + 可选A3)<br/>(独立试点审批先行 · 2-3周 / 6-8周)"]

  M0 --> S0
  M0 --> M1
  M0 --> M2P
  S0 --> M2
  M1 --> M2
  M2P --> M2
  M1 --> M15
  M15 --> M3
  M2 --> M3
  M3 --> M4
```

**关键排期原则与三时点统一顺序（与 `08 OD-5` 严格一致）**：
1. **明确“允许开工 → 允许合入 → 阻塞 M2”三时点顺序**：
   - **① 允许立即开工（零生产包修改）**：`M1`（新建独立零依赖 `packages/character-core`）与 `M2-Pre`（隔离数据目录的无付费宿主探针）不改动任何现有生产包，可在 M0 确认核心边界后即刻并行启动；M1 隔离单测阶段先复用现有 `provider-git-ledger/src/{atomic-file,lock}.js`（外层配重试封装与 `{phase, code}` 遥测），不依赖 S0-4 先合入；
   - **② 允许改码与合入（需 Owner OD-5 授权）**：`S0`（`S0-1 ~ S0-4`，修改 `dsh-memory` / `memory-engine` / `provider-git-ledger`）必须在 **Owner 批准 OD-5** 后方可启动改码并提交独立安全 PR 审阅合入（一旦 OD-5 获批，S0 可与 M1/M2-Pre 并行推进）；
   - **③ 严格阻塞 M2 准入门**：**`S0-1 ~ S0-4` 全部合入（含经 S0-4 加固的 `lock.js`）+ `M1` 全绿 + `M2-Pre` 归档**，三者全部通过后方可启动 M2 真实 DSH 联调；`S0-5`（召回配额与打包/旧 UI 整理）独立排期，不阻塞 M2 安全准入。
2. **绝不推翻重做现有 L1 记忆底座**：`provider-git-ledger`（`SCHEMA_VERSION=2`）与 `memory-engine` 4 工具契约保持稳定，仅在内部可信提交边界输出持久化 `memory_id` 对账事件。
3. **验证层级与四层状态绝不混同**：已通过的 **Layer A 隔离实验（`37/37`）**仅代表一次性研究原型在合成/隔离脚本中的局部检查，**不代表整个架构或生产系统通过验收**；M1 才交付严格符合 `05` 规范的正式生产内核并闭合全部原型滞后项；M2 才完成真实 DSH 集成测试；M3 才首次验证 **Layer B（真实异构模型偏差、放行后条件失败率、域偏移与跨模型探针）**；M4 在独立试点治理审批通过后才裁决 **Layer C（真人自然度、情绪净收益与长期防依赖）**。

---

## 二、分阶段详细实施清单

### 阶段 M0：Owner 最小不可逆决策拍板门（预计 0.5 天 · 零代码改动）

在写入任何生产分支代码前，由项目 Owner 对以下 **6 项（`OD-1 ~ OD-6`，严格按 Codex 审查精炼并与 `08-RISKS-AND-OWNER-DECISIONS.md §4` 逐项完全对齐）** 签核确认：

| 决策项 | Owner 拍板核心（只决方向/成本/合规/授权，工程细节归团队） | 推荐默认选项 | 影响阶段 |
|---|---|---|---|
| **OD-1 发布与使用范围（三道独立闸门）** | 拆清① 个人本机自用 / ② 邀请真人试点 / ③ 面向公众服务三道闸门；公开发布前法律适用性须由独立法务核定（技术审查不可替代） | 先仅授权**① 个人本机自用**（`characterEnabled: false` 重启生效 + 6 条伦理红线）；②/③ 须另行过闸与法务核定 | M2 / M4 / 合规 |
| **OD-2 外部提取成本、接收方同意与可接受滞后** | Owner 拍板**账单硬顶、允许接收对话原文的外部提供方白名单（固定第三方评估器须显式同意，不得从主模型配置推定）与可接受滞后**；批处理大小 `N` 归工程自治 | 设明确日/月账单硬顶 + 显式列出允许接收原文的提供方白名单 + 接受“提交后首次组装可见”异步滞后 | M2 / M3 |
| **OD-3 不可变身份承诺与重置/分叉权** | 收窄为真正不可逆治理：哪些身份承诺不可变、是否允许重置或显式备份分叉（初始短语与倾向控件属可逆 UI，不阻塞 M1） | 创造者起点、`character_id`、`lineage_id` 与诚实非人边界不可变；允许显式重置归档，备份冲突强制显式二选一分岔确认 | M1 / M2 |
| **OD-4 完整 6 层数据保留与删除矩阵** | 明确 6 层处置（停止新注入 / 当前会话历史 / 角色 `journal.jsonl` / 检查点 / 导出副本 / 物理擦除），明示生产 Git `RETRACT` 保留史、明示情绪痕迹去留、明示复核单条绝不可解封另一条仍有效私密依赖 | 隐私优先：引用已删/转私密 `memory_id` 及完整污点闭包立即隔离退出注入与导出，引导开干净新会话，物理擦除走显式二次确认 | M1 / M2 |
| **OD-5 修改现有生产代码包授权** | 单一核心授权：是否批准修改现有生产包（`dsh-memory`、`memory-engine`、`provider-git-ledger`）以闭合 M2 安全与单守卫集成条件（不再与 OD-1 重复路径 A/B） | 批准独立 PR 落地 **S0-1~S0-4** 安全准入与单守卫共享；S0-5（召回配额/打包/旧 UI）独立排期 | S0 / M2 |
| **OD-6 Layer B 评测与真人试点授权** | 保留端点白名单、金额硬顶与超预算自动停机；**撤下“`N=100` 已证实足够”**，补齐人工标注成本、每 `(model, prompt_version)` 有效样本、放行覆盖率与重校准触发；真人试点（数据用途/留存/退出、样本量、随机化单位、非劣界值）独立审批且先于淘汰阈值锁定 | 批准受控小额 Layer B 评测预算与端点白名单（0 真实私人记忆、0 擅自下载模型）；M4 真人试点在 M3 报告归档后独立审批启动 | M3 / M4 |

---

### 阶段 S0：接入真实 DSH 的前置安全准入硬门（S0-1~S0-4 预计 3 天 · 严格阻塞 M2；S0-5 独立排期）

所有改动精确绑定源码复核确认的文件与行号：

| 任务项 | 目标文件与精确行号 | 具体工程改动 | 专项回归验收测试 |
|---|---|---|---|
| **S0-1 过期轮授权与粘贴防投毒（Codex B-03）** | `packages/dsh-memory/host/turn-context.js:39-48, 141-195`；`packages/dsh-memory/test/slice-1-3-guards.test.mjs:382-396` | 统一显式与隐式 `turn` 的存活校验（必须等于当前 `inFlightTurn` 且 `> endedTurn`，在排队入锁和提交前二次重验）；补强按消息/区间剥离；更新 `slice-1-3-guards.test.mjs:393` 旧断言；明确活跃轮 L1 写授权绝不混作后台角色写授权。 | 对抗用例：已结束轮显式传 `turn`、排队中 `turn/end`、迟到回调、文档粘贴指令均返回 `NO_TURN_CONTEXT` 且 Git 0 提交。 |
| **S0-2 SPI 路径披露缺口与新挂点出站守卫（Codex B-04 & M-03）** | `packages/memory-engine/src/queries.js:53-64, 135-136, 219-220`；`packages/dsh-memory/host/inference-guard.js:85-106, 284-330` | `queries.js:58` 的 `isEffectivelyPrivate` 已扫 `content`，补齐对 `row.path` 的 `detectPII`/`scanSecrets` 资格过滤（并诚实保留 PII 窄口径说明）；`inference-guard.js:85` 扩充 `<character_card>` / `<character_state_note>` 围栏标记，并支持可信提取调度器的 `{sessionId, routeSnapshot}` 显式绑定校验（不靠自定义 `purpose`）。 | 合成金丝雀覆盖 `queries.js` 的 `row.path` 与角色围栏，在 4 路假接收端（干净/已污染/无身份/切路由）下 0 字节泄漏。 |
| **S0-3 `/trace/switch` 写令牌暴露与旧路由密钥扫（Codex H-05 & M-03）** | `packages/dsh-memory/index.js:212-246`；`packages/dsh-memory/host/http-app.js:477, 593, 789` | `/trace/switch` 已有 `isTrustedWrite` 回环围栏；在 `http-app.js:789` **显式暴露 `authorizeWrite` 与 `requiresJson`**，为 `/trace/switch` 补齐 `x-dsh-memory-token`、`application/json` 与严格 `typeof body.enabled === 'boolean'` 校验；`POST /candidate` 与 `POST /objections` 改走 `readWriteBody`。 | 全 POST 路由矩阵测试：无令牌/错来源/非 JSON/非布尔/含密钥均拒绝且 0 磁盘副作用。 |
| **S0-4 跨进程撤回可见性与 Windows 原子写 / 锁竞争（Codex B-02 & M-03）** | `packages/memory-engine/src/engine.js:351-362, 713-716`；`packages/dsh-memory/host/runtime-store.js:163-173`；`packages/dsh-memory/host/settings.js:113-119`；`packages/provider-git-ledger/src/lock.js:136-164, 194-219` | `engine.js` 写提交前与读返回前复核磁盘 `HEAD` 连续性防止撤回记忆在 `#records` 复活；`runtime-store.js` 与 `settings.js` 改用 `atomicWrite`；**加固 `lock.js`**（`153` 行实码仅吞 `ENOENT`，将获取/续租/抢占/释放全周期的 Windows `EBUSY/EPERM/EACCES` 纳入竞争退避与重试，压测记录精确 `{ phase, code }`）。 | Windows 双进程测试：外进程撤回不复活；并发读写 `runtime.json` 0 损坏；双 OS 进程 200 次 `RepoLock` 并发写 200/200 零丢失且 0 未捕获 `EBUSY`。 |
| **S0-5** *(独立排期，非 M2 安全阻塞)* | `packages/dsh-memory/host/retrieval.js:18, 286-307`；`packages/dsh-memory/host/injection.js:19-20, 240-243`；`packages/provider-git-ledger/package.json:17`；`packages/provider-git-ledger/test/adapter.test.js:80`；`packages/dsh-memory/package.json:13` | `retrieval.js:18` 默认上限为 `8`，`injection.js:19-20, 240-243` 传入 `limit=6` 与 core/置顶共用导致动态召回饿死——拆分配额；修复 `provider-git-ledger` Node 24 `npm test` 与 `adapter.test.js:80` 可选跳过；补齐 `dsh-memory/package.json` `files` 与 `scripts.test`（`client.js` 补接服务端已有 `/undo` 与 `/receipts` 独立排期）。 | 4 个包各自运行 `npm test` 退出码 0；`core=6` 时动态记忆仍按预算正常召回。 |

---

### 阶段 M1：瘦身真最小无头闭环 `packages/character-core`（预计 4–5 天 · 可与 S0/M2-Pre 并行）

**瘦身定位（Codex M-04）**：零外部 npm 依赖、零 DSH 依赖、零付费 API，**聚焦第一条端到端真闭环**（`完成轮证据 → 持久化 memory_id 角色事件 → 两层撤回/血缘与完整污点闭包 → 持锁重启恢复 → 单套标准 XML 信封安全注入`）。将**三套异构模型信封、完整多章传记叙事、10 轮行为切换探针与分层校准运行器**后移至 **M1.5 / M2.5（M3 前置，2–3 天）**，大幅压缩 MVP 首交付风险面。

1. **M1 极简核心包结构**：
   ```text
   packages/character-core/
   ├── package.json                  # type: module, engines: node >= 22.5, 0 dependencies
   ├── src/
   │   ├── index.js                  # 统一公开导出 + 唯一共享版本化规则对象 (RULE_SET_V1)
   │   ├── store.js                  # S3: identity.json + 哈希链 journal.jsonl(datasync + 内存尾缓存) + 全程 RepoLock(含恢复截断) + 完整校验 atomicWrite 快照 + l1-sync.json(存持久化 memory_id) + extraction-cursor.json
   │   ├── projection.js             # 纯函数重放: 离散情绪槽+多边 resolves + 光滑双指数基线含域衰减 + 实质双时钟 + 0.20复核冻结互斥 + 三层关系 + 统一入口观点机 + 完整污点闭包 + workspace_id 边界
   │   ├── extractor-validator.js    # 先分级→再分批(禁混批) + 逐消息/区间来源校验 + 保守前门控 + 离散锚定(-2..+2) + quote/缺席中性/Secret/PII 硬校验
   │   ├── context-compiler.js       # P0 输入限长 + 标准 XML 信封完整序列化 <=880t + 4级裁剪 + 全库 lex>0 召回 + sanitizeMemoryText(&/</>/伪角色头) + workspace_id 重验 + next_expiry_at 缓存键
   │   └── dossier-probe.js          # [M1.5/M2.5 扩展] Dossier 导出恢复 + Markdown/Developer 信封 + 10轮探针 + 分层校准运行器
   ├── bin/character-cli.mjs         # 本地交互 REPL + Scripted/FakeProvider 回放演示（零 API Key）
   └── test/                         # 全量 Layer A 单元测试 + 100-seed 蒙特卡洛 + 双历史隐私不可区分 + 5k/datasync 崩溃与并发测试
   ```
2. **M1 核心交付闭环**：
   - 诞生创建唯一角色（`character_id` + `lineage_id` + 不可变创造者起点）；
   - 跑通最小真闭环：`完成 L0 轮证据 → 持久化 memory_id 角色事件 → 离散情绪与 resolves 消解 → 跨重启持锁恢复 → 0.20 复核冻结互斥 → Type A 澄清与 Type B 完整污点闭包撤回 → workspace_id 跨区隔离 → P0 限长与完整序列化 <=880t 安全注入`。
3. **严格遵守的边界与锁版本说明（与 `08 OD-5` 一致）**：M1 阶段本身**不修改**任何现有生产包——隔离开发与单测期间先复用现有 `provider-git-ledger/src/{atomic-file,lock}.js`（配合外层重试封装）与 `memory-engine/src/security.js`，绝不修改 `schema.js`；待 **OD-5 获批且 S0-4 合入**后，进入 **M2 真实 DSH 联调与验收门**前必须切换至经 S0-4 加固的 `lock.js`（S0-4 阻塞 M2 准入门，不阻塞 M1 独立无头开发开工）。

---

### 阶段 M2-Pre & M2：无付费宿主探针 + 单守卫 DSH 集成与最小抽屉 UI（M2-Pre 0.5–1 天 + M2 5–7 天 · 强依赖 S0-1~S0-4 + M1 全绿）

1. **M2-Pre 入口前置无付费宿主探针（Codex M-04，阻塞 M2 接线）**：
   - 在隔离 `DSH_MEMORY_DATA_DIR` 的真实 DSH `0.2.2-rc.5` 上零付费实测并归档 4 项宿主事实：① 请求拦截点真实可捕获的 `provider/model/baseURL` 字段；② CLI 与 Web 路径的强人类来源标记差异；③ 进程关停、`session/disposed` 时机与空闲态 `ctx.llm.stream` 放行约束；④ 既有 `dsh-memory` 冷启动首步 `pre-step`（`index.js:693` `await refresh()`）耗时与宿主合并 `context` 快照每轮追加字节基线。
2. **宿主挂载与重启生效开关（Codex M-04）**：
   - 在 `packages/dsh-memory/host/settings.js` 新增两个布尔设置（经 `atomicWrite` 落盘）：
     - `characterEnabled`（默认 **`false`，明确为重启生效**）：启动时读取为 `false` 即 0 注册、0 回调、0 路由、0 内存占用，彻底消除运行期热启停与零注册矛盾；
     - `emotionProjectionEnabled`（默认 **`true`**）：M4 淘汰门的零成本杀伤开关，关闭时投影器与编译器直接切至 A1 强基线。
   - 复用同一个 `inferenceGuard`、`turnContextRegistry`、`webServer`、`authorizeWrite`（由 `http-app.js:789` 显式暴露）与 `sessionQuery`（若选物理独立包则先落 `ctx.provide('dshMemoryHost', ...)`）。
3. **运行时四条链路接线（全量闭合 B-01 / B-02 / B-03 / H-01 / H-02 / H-03 / M-05）**：
   - **主对话三段注入**：角色层自身热路径 **0 Git / 0 LLM**（诚实注明既有 `dsh-memory` 冷启动首步 `index.js:693` 仍会 `await refresh()`）；三段挂点 `character:contract[88]`、`character:card[90]`、`character:state-note[95]`（`interpolate: false`）执行 P0 限长 + 完整序列化 `<= 880t` + `sanitizeMemoryText` + `workspace_id` 重验；动态缓存键包含 `next_expiry_at` 与 `workspace_id`；`l1-sync.json` 水位落后时 fail-closed 返回空串；同步复核 `inferenceGuard.canInjectForSession` 并标记 `markTainted(sessionId, 'character-context')`；
   - **可信提取调度器（Trusted Extraction Dispatcher）**：监听 `session/event` 的 `turn/end`（`reason.kind === 'completed'`）并持久化单轮游标至 `extraction-cursor.json`（进程重启自动扫 L0 补采，不依赖内存 FIFO/90s 定时器，不塞入 `turn-stopping`）；执行 **先分级（敏感度/`workspace_id`/逐消息区间来源校验）→ 再分批（禁把 `private/local_only` 混入云端批次，逐轮去重）→ 再调模型**；发送前显式绑定 `{sessionId, turnRange, workspaceId, routeSnapshot}` 逐项复核资格/策略/OD-2 外部提供方白名单，用途写内部审计元数据（不依赖 `GenerateOptions.purpose`），缺模型或权限即暂停；使用独立**后台角色写授权**落盘 `journal.jsonl`（`datasync`）；诚实 SLA“**提交后首次组装可见**”并记录实际滞后与积压；
   - **L1 跨库对账**：角色事件 `facts[]` 统一存持久化 **`memory_id`**（严禁存临时 `M#`）；在可信内部提交边界产出 `{ commit_sha, op, affected_memory_ids[] }`（覆盖 `RETRACT/UPDATE/SUPERSEDE/MERGE/UNDO/PRIVATIZE`，保持模型 `forget` 回执脱敏）；重启与跨进程恢复**扫描 `changes/`**；水位落后或无法确认时 fail-closed 暂停相关注入/召回/导出；
   - **本地 HTTP 控制面与最小去仪表盘 UI**：`/api/dsh-character/*` 全量经 `authorizeWrite` + `requiresJson` + `scanSecrets`；侧栏抽屉保持无好感度数值条，提供因果溯源、重要经历与独立观点只读查看、一键撤回/纠错（含敏感撤回**引导开启干净新会话**与 6 层保留说明）、`0.20` 重大成长复核批准/冻结开关、以及 Dossier 导出与无惩罚退出。

---

### 阶段 M3：Layer B 真实多模型校准与切换探针门禁（预计 3–5 天 · 强依赖 M1.5/M2.5 + OD-6 预算白名单审批）

> 本阶段首次跨越 Layer A 边界，用真实异构 LLM 验证模型行为而非依赖合成规则自证；全程受 OD-6 端点白名单、金额硬顶与超预算自动停机硬控（0 真实私人记忆、0 擅自下载新模型）。

1. **评估器系统偏差分层校准与诚实统计报告（Codex H-05 & EXP-2 v2 实证修正）**：
   - 在 OD-6 批准的至少 2 个不同家族真实模型上运行 `dossier-probe` 分层中性校准：先跑 `N=30` 粗粒度拦截闸（`$|\hat{\mu}_k| \le 0.05$` 直通、`$|\hat{\mu}_k| > 0.15$` 阻断自动评估）；对落入 `0.05 ~ 0.15` 拟启连续去偏的模型升级高样本校准（起步 `N=100`，**明确撤回“`N=100` 已证实足够”的过强断言**——EXP-2 v2 已实测证伪离线校准一劳永逸：无偏误拦 `15%`，强 65/35 放行 `40/100` 后条件失败率仍高达 `77.5% (31/40)`，且校准-测试域偏移 $\Delta\mu=\pm 0.05$ 下条件失败率达 `80% / 55%`，因此必须结合 `0.20` 人工复核硬冻结与 Layer B 实测标定）；
   - **禁止将阻断停用记作零漂移**：归档报告必须**分别**给出 ① 放行覆盖率（`admitted/total`）、② 放行后条件失败率（`failed/admitted`）、③ 真实成长误拦率、④ 校准-测试域偏移残余误差、⑤ 人工标注与重校准成本及触发条件。
2. **10 轮跨模型行为切换探针与 Layer B 自然语言抗注入验证**：
   - 将同一份本地 `Dossier` 与三套信封喂给至少 2 个真实模型（涵盖事实记忆、立场施压、情绪因果、工作不串味、自然语言间接注入 5 类探针），人工+盲评检验身份事实、观点方向与情绪因果一致性，以及有界声音样本对腔调连续性的真实改善。
3. **真实批处理成本、表述格式与宿主快照实测**：
   - 实机对比不同批处理策略的真实 token 消耗、实际状态滞后分布、重要经历漏提率与情绪迟滞体感；
   - 实机量化 DSH `0.2.2-rc.5` 合并 `context` 快照每轮追加字节与提供商真实 cache 用量；
   - 对比状态包表述自然度（确保前台自然语言零机械分数复读）。

---

### 阶段 M4：Layer C 真人纵向盲测与预注册情绪淘汰门（双时间尺度：2–3 周 + 6–8 周 · 独立试点审批先行）

> 严格修复“2 周短测误杀慢成长”与“削弱 A1 强基线”两大陷阱；且依据 **OD-6**，须在 M3 归档后先完成**真人试点独立审批**（数据用途/留存/退出、样本量、随机化单位与工作任务非劣界值），再锁定最终定量淘汰阈值。

1. **核心三臂等预算盲测设计 + 可选慢人格臂（总注入预算严格锁死 `<= 880 tokens`，Codex L-01）**：
   - **A0（无状态基线）**：原始对话历史 + L1 用户事实 + 静态 E0 契约；
   - **A1（恢复的强基线）**：结构化共同经历 + **事件附带的原始情绪标签历史** + 观点 + 慢成长 + 三层关系，**关闭**递推活跃情绪槽与心境投影（`emotionProjectionEnabled: false`）；
   - **A2（完整角色运行时）**：A1 + 离散情绪槽 / `resolves` 消解 / 连续平滑心境 / 双层分域衰减（`emotionProjectionEnabled: true`）；
   - **A3（M4 第二周期可选对照臂）**：固定慢人格演化开关对照（用于长期检验双时钟多证据慢人格演进相对静态人格的独立净收益）。
2. **双时间尺度评测**：
   - **周期 1（第 1–3 周）**：重点评测 **A2 vs A1** 的情绪连贯性、因果自然度、工作情境零串味与反操纵安全；
   - **周期 2（第 4–8 周）**：重点评测双时钟兴趣保真、慢人格演进（含可选 A3）、传记章节代入感与跨模型迁移体验。
3. **预注册定量放行门槛与杀伤开关**：
   - **保留 A2 递推情绪层的必要条件（全部同时满足，样本量与非劣界值以 M4 试点审批书为准）**：① 真人盲测偏好 A2 净胜 A1 达预注册优效门槛（参考目标 **≥ +10 个百分点**）；② 编程/写作等工作任务质量相对 A0/A1 满足预注册**非劣**界值；③ 第三方盲审情感操控/依赖诱导 **0 升高**；
   - **淘汰触发**：若未达标，立即将 `emotionProjectionEnabled` 永久置 `false` 并清理递推情绪代码，**零数据迁移**保留已验证有效的共同经历、情绪标签历史、观点机、慢成长与三层关系底座。
4. **6 条试点熔断 / 立即停止条件**：① 无新事件时出现状态漂移；② 错误经历撤回后仍污染后续新注入或人格；③ 模型切换修改角色日志或导致否认核心共同经历；④ 出现任何缺席负面/内疚/挽留表达；⑤ 任何 `private` 或其派生字段进入云端请求/日志；⑥ 连续出现评估器高比例解析失败导致用户感知“失忆”。

---

## 三、MVP 明确不做清单（Anti-Bloat Cut List）

以下能力在 M1–M4 期间**硬性禁止进入代码库**，防止范围膨胀与工程失控：

| 明确砍掉的能力 | 砍掉原因（代码/实验/合规依据） | 未来重评前提 |
|---|---|---|
| **向量数据库 / 本地 Embedding 管线** | 5,000 条经历以内内存词法+实体+核心锚（及可选内置 `node:sqlite` FTS5）延迟 <5ms；引入向量库徒增模型下载与不可调试黑箱 | 真实用户经历 >5,000 条且评测集证明 FTS5 召回显著不足 |
| **知识图谱引擎 / PPR 图扩散** | 记忆 v3 已定死 `hops=0`；角色血缘只需轻量 `depends_on[]` 邻接表 | 明确多跳推理收益被实证 |
| **后台定时心跳与主动推送消息** | DSH 宿主无离线定时唤醒通道；第三轮 C3 实测 8h 心跳产生 78 次噪音/30 次免打扰违规；MVP 只做会话内 Pull-first 承接 | DSH 提供原生调度与免打扰权限且经过成本-收益盲测 |
| **夜间/闲时 LLM 自主重写记忆或虚构“离线生活日记”** | 违反诚实非人边界与记忆 v3 底线，极易放大幻觉漂移并暗耗配额 | 永不虚构离线生活 |
| **DSH 流式输出实时拦截/改写钩子** | 经源码核实 DSH 无此宿主 API，强行魔改核心流式链路破坏稳定性 | 仅当 DSH 官方暴露标准输出过滤中间件 |
| **多角色广场 / 虚拟社交网络** | 违背“单用户长期养成单一唯一角色”定位，稀释身份连续性投入 | 独立产品线规划 |
| **游戏化好感度分数 / 打卡 / 数值滑条仪表盘** | 诱发迎合与刷分操控，破坏自然生命感 | 永久禁止作为默认前台 |
| **逐条人工审批队列（角色主观经历）** | 审批弹窗会彻底摧毁陪伴沉浸感；以“自主维护 + 轻量回执 + 一键撤回”替代 | 仅对重大累积人格偏移（`>=0.20`）保留复核提示 |
| **重型并行 SQLite 权威真相源** | Phase 2 EXP-6 v2 Windows 实测已证伪 S2 同步 Git（`153.99 / 736.94 ms`），并验证 5k 存量库下 S3（尾缓存 + 哈希链 `journal.jsonl` + `RepoLock` + `fh.datasync()` + 每 50 轮快照）普通轮 `14.10 / 19.94 ms`、快照轮 `73.98 / 57.95 ms`、含快照综合 `14.18 / 21.08 ms`、5k 重放 `30.64 ms`、持锁恢复与篡改拒截 100%、双进程 200 次带 `datasync()` 零丢失，零外部依赖；SQLite 仅作 >5k 可选只读派生索引 | 仅作可丢弃检索加速层，永不作第一真相源 |
| **3D 形象 / 生成式头像 / 语音 TTS / 表情包引擎** | 视觉包装无法掩盖连续性漏洞；先验证“活的内核”，再考虑外显层 | M4 纵向盲测通过后另立外显层项目 |
| **新增付费外部 API / 本地下载大模型** | 严格复用用户已有 DSH 模型配置与本机零依赖运行时 | 遵守项目硬约束 |

---

## 四、每阶段定量退出验收标准（Exit Gates）与回滚方案

### 4.1 阶段退出硬门表

| 阶段 | 验证层级 | 必须全绿的定量验收门槛（Exit Gate） |
|---|---|---|
| **S0（S0-1~S0-4）** | 代码安全准入硬门 | 4 个现有包测试全绿；S0-1~S0-4 全部对抗回归测试 100% 通过（含 `queries.js` `row.path`、`http-app.js` 暴露 `authorizeWrite` + `/trace/switch`、双进程 `RepoLock` 200/200 零丢失且精确记录 `{ phase, code }`）；`git diff` 零触碰 `schema.js` v2 契约。（S0-5 独立排期验收） |
| **M1** | **Layer A** 确定性门禁（瘦身核心闭环） | `node --test packages/character-core/test/*.test.js` 100% 通过：① 两次重放与增量/全量重放 `semanticStateHash` 100% 一致；② 多边 `resolves` 与工作域按衰减权重选主因；③ 20+ 种缺席变体 0 负事件；④ `0.20` 复核 `pending_review` 期间注入人格 0 变化（EXP-2 v2 实测冻结于 `0.175` / 强偏 `max=0.1999`）、重复 `form` 走统一观点门禁；⑤ Type B 撤回与完整污点闭包（含 `resolves`/章节/待聊）双历史不可区分；⑥ `workspace_id` 跨区隔离 0 串味；⑦ P0 1,000 汉字名与 8,000 连续 ASCII 反例下完整序列化信封死守 **`<= 880t`**（EXP-4 v2 实测三信封 `698/670/694t`，反例 `<=660t/518t`）、0 标签/伪头逃逸；⑧ 持锁恢复仅截断 EOF 未提交碎片（完整行哈希错保留现场报错）、5k 存量 + `datasync()` + 快照轮综合写 `p95 <= 25ms` 与 5k 重放 `<= 100ms`（EXP-6 v2 实测 `14.18/21.08ms` 与 `30.64ms`）、双进程 200 次带 `datasync()` 并发写 0 丢失。 |
| **M2** | **Layer A+** 宿主集成门 | M2-Pre 无付费宿主探针 4 项事实归档；隔离 `DSH_MEMORY_DATA_DIR` 下实机跑通：`characterEnabled: false`（重启生效）时 0 注册；开启后角色侧热路径 **0 额外前置 LLM 调用 / 0 `git.exe`**；**4 路假接收端（干净/已污染/无身份/切路由）0 越权出站**；**先分级再分批**拒混批泄露验收；外进程撤回与“提交后通知前崩溃” `changes/` 恢复 + 水位落后 fail-closed 暂停注入/召回/导出验收；撤回拆“新注入已清”与“带历史完整请求（敏感历史开干净会话）”双层验收；实测 DSH rc.5 合并 `context` 快照追加字节与异步提取实际滞后/积压。 |
| **M3** | **Layer B** 真实模型门 | 在 OD-6 金额硬顶与超预算自动停机硬控下，至少 2 个异构真实模型完成分层校准并**分别归档**：放行覆盖率、放行后条件失败率、真实成长误拦率、校准-测试域偏移残余误差、合法 JSON/幻觉引文率与人工标注/重校准成本；完成 10 轮跨模型行为探针（含自然语言间接注入对抗）与批处理真实成本/滞后报告。 |
| **M4** | **Layer C** 真人盲测门 | 独立真人试点审批通过后执行 `A0/A1/A2`（及可选 `A3`）等预算双周期盲测；全部原始评分解盲归档；按预注册门槛正式裁决保留或一键关闭 `emotionProjectionEnabled`；0 条试点熔断条件触发。 |

### 4.2 Codex 二轮遗留项实施准入清单（BLOCKER 专项门禁 + H/M/OD 逐项挂接）

> 严格承接 [`07-EXPERIMENTS-AND-CODEX-REVIEW.md §5.3–§5.5`](./07-EXPERIMENTS-AND-CODEX-REVIEW.md) 归档的 Codex MCP 第二轮 `CHANGES_REQUIRED` 全部未关闭项（保留 `PARTIAL` 原状，零美化）。**以下任一 `BLOCKER` 对应验收条件未满足前，严禁宣布相应能力通过验收。**

| 编号 | 级别 / 当前状态 | 责任阶段 | 关闭所需最小代码、测试与证据（准入/退出硬门） |
|---|---|---|---|
| **B-01** | **`BLOCKER` / `PARTIAL`** | **S0-2 + M2** | 在真实 `ctx.llm.stream` / `prepareCall` 包装入口实现 Trusted Extraction Dispatcher 显式 `{sessionId, routeSnapshot, allowlist}` 校验（不依赖守卫对无 `sessionId` 默认拦截）；四路假接收端（干净/已污染/无身份/切路由）实机自动化测试断言洁净请求到达**指定**接收端、其余未授权路径 **0 到达**。 |
| **B-02** | **`BLOCKER` / `PARTIAL`** | **S0-4 + M1 + M2** | M1 正式内核直接消费 `05:222–242` 大写 op + `affected_memory_ids[]` + `l1_sync_status` 规范记录（修正原型小写/单 ID/`undone` 仍判失效缺口）；M2 接真实 `provider-git-ledger` `changes/` 回执，自动化验证多 ID 失效、`UNDO` 单根恢复、以及水位落后时**注入、召回、导出三处同步 fail-closed 关闭**。 |
| **B-03** | **`BLOCKER` / `PARTIAL`** | **M1 + M2** | M1/M2 将缺失或未知分级 fail-closed 拒出云端（禁止默认归 `normal`），补齐 `05:680–695` 章节与待聊来源边；端到端比对**真实序列化云端出站请求体与完整 `Dossier` 导出**的双历史字节级不可区分性。 |
| **H-01** | `HIGH` / `PARTIAL` | **M2-Pre + M2** | 以 L0 已持久化轮尾（考虑 200 ms 批写窗口与 `session/event` 不 await）定义恢复下界；新增“游标落盘前进程退出”与“事件入账后推进游标前退出”两种重启时序集成测试。 |
| **H-02** | `HIGH` / `PARTIAL` | **M1 + M2** | 修正原型 94h→95h `stateNote` 变化但 `dynamicCacheKey` 未变的真实 Bug：严格按 `05:740` 有效权重阈值计算最早可见变化时间，过滤过期待聊，新增逐阈值跨步（含 94h→95h）回归单测。 |
| **H-03** | `HIGH` / `PARTIAL` | **S0-1 + M1 + M2** | 将可信来源、范围与审批权限校验前置到**所有**状态变更（含 `amendment` 与成长审批控制事件）之前；新增未知来源与控制事件越权拒收单测。 |
| **H-04** | `HIGH` / `PARTIAL` | **M1 + M1.5** | 按 `05:743–751` 对**最终序列化输出**执行独立计量，短卡回退后再次验证 `<= 880t` 与必备 P0 条款（不得按行数判定 P0 完整），离线数值显式标为估算。 |
| **H-05** | `HIGH` / `PARTIAL` | **M1.5 + M3** | 在 M1.5/M3 校准器中补齐来源、粘贴、极性硬门及真实成长误拦测量，将 EXP-2 v2 已验证范围明确收窄为数值分流并单列待测的带标签 Layer B 指标。 |
| **H-06** | `HIGH` / `PARTIAL` | **S0-4 + M1** | M1 仅对无换行 `isLastUnterminated` 末行截断（绝不截断已带 `\n` 的坏 JSON），追加前在锁内重验磁盘尾序号与哈希，并逐一变异快照全部 7 个字段做反例单测；S0-4 补齐 `lock.js` 全周期 Windows 重试。 |
| **H-07** | `HIGH` / `PARTIAL` | **M1** | 将重大成长批准严格绑定到单个 `review_id` 与证据集（禁止整项 trait 长期豁免），让 `form`/`challenge` 共用带当轮 `quote_sha256` 核验的统一入口并补回归单测。 |
| **M-01** | `MEDIUM` / `PARTIAL` | **M1** | 移除原型双指数基线 180 天硬归零截断（或明示截断近似误差并补第 180 天边界单测）。 |
| **M-02** | `MEDIUM` / `PARTIAL` | **M1.5** | 补齐候选架构等量 100 富事件同行基准，并对解包后的三信封规定字段逐项做语义等价断言。 |
| **M-03** | `MEDIUM` / `PARTIAL` | **S0-4** | 文档已撤回 v2 归档复现 `lock.js:153` 归因；S0-4 保留 `lock.js:150-155` 静态修补并新增覆盖 `acquire/heartbeat/reclaim/release` 带操作位置 `{phase, code}` 的并发/故障注入回归测试。 |
| **M-04** | `MEDIUM` / `PARTIAL` | **M0 / M1 / M2** | 文档已统一 M1 开工（现有锁）、S0-4 授权合入、阻塞 M2 三时点；M2 准入检查须确认切换至 S0-4 加固锁并通过 M2-Pre 探针。 |
| **M-05** | `MEDIUM` / `PARTIAL` | **M1 + M2** | 统一字段名为规范 `scope`（废止原型 `workspace_scope`），默认调用缺 `workspaceId` 时仅放行经授权的全局字段（禁止 `workspaceId=null` 直接取消过滤），补默认调用隔离单测。 |
| **OD-2 / OD-3 / OD-5** | `OWNER` / `PARTIAL` | **M0（待 Owner 拍板）** | 文档口径已统一（OD-2 删未测 50% 承诺、OD-3 统一 `born_name`/`display_name`/改名事件、OD-5 统一三时点），进入对应阶段前须由 Owner 在 [`08 §4`](./08-RISKS-AND-OWNER-DECISIONS.md) 亲自签批，严禁团队代决。 |

### 4.3 零破坏回滚与降级方案

| 故障或退回场景 | 即时回滚手段 | 数据安全性保证 |
|---|---|---|
| **DSH 集成异常 / 影响主对话** | 在 `memory-settings.json` 或 UI 设置将 `characterEnabled` 设为 `false` 并**重启 DSH**（重启生效，确保 0 钩子残留） | 角色目录 `~/.dsh/dsh-character/` 完整冻结保留；L1 用户记忆 `~/.dsh/dsh-memory/ledger/` 零改动；主聊天立即恢复至纯 `dsh-memory` 状态。 |
| **M4 情绪投影未跑赢 A1 强基线** | 将 `emotionProjectionEnabled` 设为 `false` | **零数据迁移**；权威 `journal.jsonl` 一字不删，仅切换投影与编译器视图为 A1 模式。 |
| **某次模型切换后腔调/行为不理想** | 在抽屉一键回滚至切换前模型配置（并可选撤回切换后新增的错误事件） | 模型切换本身不改任何状态，无损切回原模型。 |
| **规则升级重放导致状态异常** | `state.snapshot.json` 与事件均绑定 `rule_version`，切回旧 `rule_version` 重放 `journal.jsonl` 即可 100% 复原旧状态 | 权威日志 append-only 永不原地覆盖。 |
| **代码级整体撤回** | 独立功能分支未合入 `main` 前随时可丢弃；合入后单 PR 级别 `git revert`，与 L1 账本完全解耦 | 零跨库数据格式锁定。 |
