# AI Brain · M2.1 真实 DSH 宿主集成与安全闭环报告

- 日期：2026-12-09
- 分支：`feat/ai-brain-m2-host-integration`
- 基线：`origin/main` `54c42ee5030f828f3a5cae4316d613d594446997`（已包含 PR #13 S0-1～S0-4 合并提交 `6a25e7451c325ab2195d51a9f79dc0209766bdf4` 与 PR #12 V1 S3 独立角色内核合并提交 `54c42ee5030f828f3a5cae4316d613d594446997`）
- 生产开关状态：**保持关闭**（`dsh-character-host` 未写入默认 `cordis.patch.yml`，生产 M2 未开启，S0-5 未实施，提取白名单为空，真实云端模型调用保持关闭）

---

## 1. 实际完成内容

本阶段完成了独立 S3 `CharacterCore` 到真实 DeepSeek Harness `0.2.2-rc.5` 的最小安全宿主适配闭环，并在真实宿主实测中发现并修复了 3 个真实集成/安全缺陷：

1. **最小 DSH Host Adapter 与 Cordis DI 隔离接入**
   - 新增 `packages/dsh-memory/host/character-host-adapter.js` 与 Cordis 兄弟插件入口 `packages/dsh-memory/character-host.js`（显式声明 `inject = ['dshMemorySecurity', 'systemPrompt']`）。
   - `packages/character-core/` 保持零 DSH 依赖；所有 DSH 生命周期、Cordis 服务解析、`sessionQuery`、`systemPrompt.context` 与出站守卫接线全部隔离在 `packages/dsh-memory/` 适配层内。
   - 不向模型暴露任何拥有 S3 Owner 写入权限的工具。

2. **严格用户消息来源验证与 L0 证据可追溯**
   - 新增 `packages/dsh-memory/host/message-provenance.js`，基于现有 `packages/l0-conversation/src/index.js`（`projectTurns`、`completedTurns`、`userFacingTurns`）对每条 L0 事件严格分类。
   - 仅当 `type === 'user/message'`、`surfaceOp === 'append'`、`seq >= inheritedEventCount`、`source.kind === 'user'`、具备非空有效 `source.rpcId`、无 synthetic/plugin/form/非人类标记、非 subagent 会话且通过敏感信息与注入特征校验时，才认定为 `verified_human_interactive`。
   - 明确拒绝 Headless CLI（`source.kind === 'user'` 但无 `rpcId`）、AI 回复、工具输出、系统消息、`runtime-context`、压缩摘要（`compact-checkpoint` / `surfaceOp.replace`）、历史回放（`seq < inheritedEventCount`）、未完成轮次及来源缺失消息。
   - 严禁伪造事件序号与时间戳，保留真实 L0 `session_id`、真实 `event_seq`、`turn_seq = turn.end_seq`、`host_source = 'human_interactive'` 与 `quote_sha256`。

3. **L1 Git Ledger → S3 正式对账同步（含真实 ID 兼容性修复）**
   - **修复缺陷 #1（真实 L1 ID 不兼容）**：`packages/provider-git-ledger/src/schema.js` 生成的持久记忆主键格式为 `M-YYYYMMDD-<8hex>`，而 `packages/character-core/src/rules.js` 原正则 `!/^M(?:\d|[_.-]|$)/i` 误将真实 L1 ID 与临时会话句柄（`M123`、`M-1`、`M#...`）一并拦截。已修正为放行标准持久主键 `/^M-\d{8}-[0-9a-f]{8}$/u`，同时继续拒绝所有临时句柄。
   - 新增只读同步模块 `packages/dsh-memory/host/l1-character-sync.js`，从真实 L1 Git `changes/` 按拓扑时序同步 `ADD`、`UPDATE`、`SUPERSEDE`、`MERGE`、`RETRACT`、`PRIVATIZE`（敏感度升级至 `private`）、`UNDO`（区分回滚失效记录与回滚 `ADD`/`SUPERSEDE`/`MERGE`），并在任何仓库缺失、历史分岔（非祖先关系）、损坏或读取失败时严格降级为 `unverifiable`（fail-closed，绝不将失败当作空账本）。

4. **受现有安全体系约束的预算化角色上下文注入**
   - 复用 `dshMemorySecurity`（Cordis DI 作用域服务，禁止全局暴露、禁止 `ctx.root` 访问、宿主销毁即失效）、`inference-guard.js`、`systemPrompt.context`（`name: 'dsh-character-context'`, `order: 105`, `interpolate: false`）与宿主实时 `AbortSignal` 绑定。
   - `packages/character-core/src/context-compiler.js` 保持严格 880-token 上限，并为已记录事实（`[recorded]`）、主观情绪/观点（`[subjective]`）、投影/推断（`[inferred]`）和未确认假设（`[hypothesis]`）增加显式认识论标注，同时输出精确 `compiled_event_ids`。
   - 新增只读 `CharacterCore.readVisibleDiaries()`，在本地路由（`routeView === 'local'`）且总预算 `<= 1024` token 内附带 `<character_diary_summary>`（严格区分已记录经历、主观情绪、推断兴趣、未确认计划，不透出原始沙盒工具回执哈希），在 `remote` 路由自动隐藏，并在撤回后即时失效。

5. **最终模型出站路由绑定与双适配器传输级拦截（含两处真实 P0/P1 修复）**
   - **修复缺陷 #2（AsyncLocalStorage 在异步生成器中丢失）**：实测确认 Node.js `AsyncLocalStorage.run()` 包裹 `async function*` 构造调用后，外部 `for await` 迭代时 `requestScope.getStore()` 为 `undefined`，导致 `adapterStream` 与 `llm-pi-ai/request-headers` 在真实 `prepared.stream()` 路径下拿不到 `expectedRoute` / `expectedAdapter` / `expectedRegistration`。已在 `packages/dsh-memory/host/inference-guard.js` 引入 `wrapScopedIterable`，确保整条 `stream` → `adapterStream` → `PiAiAdapter.streamWithSnapshot` / `DeepSeekAdapter.request` / `llm-pi-ai/request-headers` 链全程保持绑定上下文。
   - 在 `inference-guard.js` 增加可组合 `registerBeforeSend(verifier)`、单请求共享 L1 围栏防重入机制（`sharedFences`，避免 `dsh-memory` 与 `dsh-character-host` 同进程重复抢占非重入 L1 锁导致死锁）、以及针对真实 DSH `0.2.2-rc.5` 两大适配器（`PiAiAdapter.streamWithSnapshot`、`DeepSeekAdapter.request`）的传输前最终拦截包装与 `llm.registerAdapter` / `llm/adapters-updated` 监听。
   - 未知适配器或无法解析可信 `baseURL` 的适配器在 `LlmRuntime` 登记表上一律 fail-closed 阻断，不凭 provider 名称或调用方自报 `baseURL` 放行；直接绕过 `LlmRuntime` 调用适配器传输方法一律阻断。

6. **撤回与并发竞态闭环（含真实时钟撤回窗口 P0 修复）**
   - 新增 `CharacterStore.acquireReadFence()` 与 `CharacterCore.acquireVisibilityFence()`，在发送前持跨进程 `CharacterRepoLock`（与 L1 锁保持严格单向 `L1 → S3` 锁序）核验编译后的每个 `compiled_event_ids`、日记摘要修订与 L1 水位。
   - **修复缺陷 #3（编译后实时撤回被历史 `compiled.view.now` 过滤的真实 P0）**：在真实 DSH `0.2.2-rc.5` 首次验收中发现，编译视图在 `agent/pre-step` 冻结 `view.now`，而编译后数十毫秒提交的撤回事件带有更新的实时 `occurred_at > view.now`，导致 `project()` 将新撤回误判为“未来事件”从而漏放。已在 `checkCompiled()` 中将评估时刻提升至 `max(baseView.now, now(), max(amendment/correction.occurred_at))`，并在真实 DSH `0.2.2-rc.5` 与单元测试中双重复测证明阻断且 HTTP 接收端收到 **0 请求**。

---

## 2. 架构和数据流

```mermaid
flowchart TD
    U["真实 Web 用户输入 (source.kind=user + rpcId)"] --> DSH["DeepSeek Harness 0.2.2-rc.5"]
    DSH -->|"agent/pre-step"| HA["DSH Host Adapter (dsh-character-host)"]
    HA -->|"验证安全边界 (Cordis DI dshMemorySecurity)"| IG["Inference Guard"]
    HA -->|"只读 Git changes/ 增量同步"| L1S["L1 Character Sync (l1-character-sync.js)"]
    L1S -->|"reconcileL1 / unverifiable"| S3["CharacterCore (S3 journal.jsonl)"]
    HA -->|"compile + readVisibleDiaries (预算 <= 1024 tokens)"| S3
    S3 -->|"compiled_event_ids + 认识论标签 XML"| SPC["systemPrompt.context (dsh-character-context, order=105)"]
    SPC -->|"markTainted + AbortSignal 绑定"| DSH
    DSH -->|"prepared.stream -> adapterStream"| BG["最终出站守卫 (beforeSend: L1+S3 Visibility Fence)"]
    BG -->|"编译后撤回 / L1 失效"| BLK["outbound:retracted-before-send (409, 0 HTTP 请求)"]
    BG -->|"路由/适配器/会话一致性重验"| ADP["PiAiAdapter.streamWithSnapshot / DeepSeekAdapter.request / request-headers"]
    ADP -->|"路由漂移 / 未知适配器 / 绕过 / local-only 远端"| RBLK["OutboundBoundaryError (403, 0 HTTP 请求)"]
    ADP -->|"验证通过"| HTTP["隔离 127.0.0.1 HTTP 接收器"]
    DSH -->|"session/event (turn/end: completed)"| L0["L0 SessionQuery + l0-conversation"]
    L0 -->|"message-provenance.js 严格校验"| HA2["Owner Adapter -> CharacterCore.appendOwnerEvent"]
    HA2 --> S3
```

---

## 3. 模块职责

| 模块文件 | 变更类型 | 职责边界 |
|---|---|---|
| [packages/character-core/src/rules.js](../../packages/character-core/src/rules.js) | 修改 | 放行真实 L1 持久主键 `M-YYYYMMDD-<8hex>`，继续拦截临时会话句柄（`M123`、`M-1`、`M#...`） |
| [packages/character-core/src/l1-sync.js](../../packages/character-core/src/l1-sync.js) | 修改 | 导出只读 `activeL1Invalidations(state)` 供宿主准确映射 `UNDO` 目标 |
| [packages/character-core/src/store.js](../../packages/character-core/src/store.js) | 修改 | 新增 `acquireReadFence()` 跨进程只读锁围栏（零 DSH 依赖） |
| [packages/character-core/src/context-compiler.js](../../packages/character-core/src/context-compiler.js) | 修改 | 输出 `compiled_event_ids` 与认识论标注（`[recorded]`/`[subjective]`/`[inferred]`/`[hypothesis]`），保持 880-token 上限 |
| [packages/character-core/src/index.js](../../packages/character-core/src/index.js) | 修改 | 新增 `l1SyncState()`、`readVisibleDiaries()`、`acquireVisibilityFence()`（含实时时钟 `checkCompiled()`）与 `compile()` 元数据 |
| [packages/dsh-memory/host/inference-guard.js](../../packages/dsh-memory/host/inference-guard.js) | 修改 | 修复异步生成器 ALS 传播；新增 `registerBeforeSend()`、`resolveTrustedRoute()`、`sharedFences`、`PiAiAdapter`/`DeepSeekAdapter` 传输级守卫、未知适配器 fail-closed 与 `<character_contract>/<character_diary_summary>` 污点标记 |
| [packages/dsh-memory/index.js](../../packages/dsh-memory/index.js) | 修改 | 在 Cordis DI 服务 `dshMemorySecurity` 上扩展只读宿主能力（`getSettings`、`servicesGuarded`、`getTurnSignalBinding`、`getL1SyncSource`、`emitTrace`），不暴露 L1 写权限；接入 `sharedFences` |
| [packages/dsh-memory/host/message-provenance.js](../../packages/dsh-memory/host/message-provenance.js) | 新增 | 严格消息来源分类器与 L0→S3 轮次证据构建器（复用 `packages/l0-conversation`） |
| [packages/dsh-memory/host/l1-character-sync.js](../../packages/dsh-memory/host/l1-character-sync.js) | 新增 | 只读 L1 Git 账本到 S3 `reconcileL1()` 全操作映射器（含 `PRIVATIZE`、`UNDO`、分岔/损坏 fail-closed） |
| [packages/dsh-memory/host/character-host-adapter.js](../../packages/dsh-memory/host/character-host-adapter.js) | 新增 | M2.1 DSH Host Adapter（管理 `CharacterCore` 生命周期、L0 记录、L1 同步、预算注入与发送前撤回阻断） |
| [packages/dsh-memory/character-host.js](../../packages/dsh-memory/character-host.js) | 新增 | Cordis 兄弟插件入口（`inject: ['dshMemorySecurity', 'systemPrompt']`，未加入默认 `cordis.patch.yml`） |
| [packages/dsh-memory/package.json](../../packages/dsh-memory/package.json) | 修改 | 新增 `"./character-host"` 导出入口 |
| [packages/dsh-memory/test/character-host-adapter.test.mjs](../../packages/dsh-memory/test/character-host-adapter.test.mjs) | 新增 | 7 组完整单元/隔离宿主/真实 HTTP/真实 OS 子进程集成与竞态测试 |
| [scripts/ai-brain-m2-1-host-acceptance.mjs](../../scripts/ai-brain-m2-1-host-acceptance.mjs) & [scripts/lib/ai-brain-m2-1-observer.mjs](../../scripts/lib/ai-brain-m2-1-observer.mjs) | 新增 | 真实 DSH `0.2.2-rc.5` 三阶段隔离验收脚本（Web + 冷重启 + Headless CLI） |

---

## 4. 真实宿主接入方式

- `dsh-character-host` 采用显式 Cordis 依赖注入：
  ```js
  export const name = 'dsh-character-host';
  export const inject = ['dshMemorySecurity', 'systemPrompt'];
  ```
- 默认 `packages/dsh-memory/cordis.patch.yml` **保持不挂载** `dsh-character-host`，因此默认环境下生产 M2 保持关闭。
- 隔离验收通过 `--patch` 显式挂载 `dsh-memory` 与 `dsh-character-host`，并配合仅回环预加载脚本（禁止非指定 `127.0.0.1:<port>` 套接字、禁止外部子进程、关闭 telemetry、隔离 `DSH_HOME` / `DSH_MEMORY_DATA_DIR` / `DSH_CHARACTER_DATA_DIR`）：
  ```powershell
  $git = (Get-Command git.exe).Source
  node scripts/ai-brain-m2-1-host-acceptance.mjs 'F:\DsspSeekHarness' $git
  ```

---

## 5. 测试环境

| 维度 | 实际情况 | 说明 |
|---|---|---|
| Windows 宿主环境 | Windows x64，Node `v24.16.0`，Git for Windows | 本轮完整回归与真实 DSH 验收执行环境 |
| 真实 DSH 安装 | `F:\DsspSeekHarness`，`DeepSeek Harness.exe` FileVersion `0.2.2-rc.5`（内置 Node `v24.21.0`） | 只读调用，所有测试在全新隔离临时目录运行，未接触真实用户目录、凭据或云端模型 |
| 本机 Linux (WSL2 Ubuntu) & GitHub Actions Linux CI | 本机 WSL2 Ubuntu 未安装 Linux `node`；**GitHub Actions `ubuntu-latest` CI（Node `24.16.0`）已实测全绿（Run `#48223231193`，651/651 PASS，0 fail，0 skipped）** | Linux 全包回归已通过远端 `ubuntu-latest` CI 验证（含 `dsh-mnemon-source-memory-spaces` 与 POSIX `orphan-git-fence`）；**Linux 真实 DSH `0.2.2-rc.5` 宿主**因官方 Linux 包下载仍受 HTTP 403 限制，继续如实标记为**未验收** |
| 真实 provider SDK 依赖 | 本机离线工作树未预装 `dsh-mnemon-source-memory-spaces`；GitHub Actions CI 执行 `npm install --prefix packages/provider-git-ledger --ignore-scripts --no-audit --no-fund` 后已成功安装并通过全部 SDK 挂载测试 | 本机记录为 96/98（1 fail）；CI `ubuntu-latest` 为 98/98、`windows-latest` 为 97/98（0 fail，1 POSIX skip） |

---

## 6. 测试结果（按证据等级分类）

### 6.1 真实 DSH `0.2.2-rc.5` 三阶段隔离验收

- **证据等级**：`[Real DSH 0.2.2-rc.5]` `[Real HTTP receiver (127.0.0.1)]` `[Real OS subprocesses]` `[Loopback-only preload]`
- **原始证据**：[real-dsh-rc5-windows-acceptance.json](evidence/m2-1/real-dsh-rc5-windows-acceptance.json)
- **结果**：**14/14 全部通过（`allPassed: true`，Exit 0）**

| 验收项 | 实测结果 | 原始关键证据 |
|---|---|---|
| Cordis 未声明依赖插件隔离 | **PASS** | `m2-1-uninjected-probe` 返回 `getHostSecurityContext(ctx) === null` |
| 宿主出站守卫就绪 | **PASS** | `outbound:guard-unavailable === 0`（Boot 1 & Boot 2 均为 0） |
| Boot 1 Web Turn 1 注入与 L0→S3 落账 | **PASS** | 真实 HTTP POST #1 含 `<character_contract>`/`<character_card>`/`<character_state_note>`；S3 写入 `ev-d409fa23decfbc11ff1bed70`（`characterId: ch-0f39a7e31b7a434b`） |
| Boot 1 Web Turn 2 跨轮召回进入真实线缆 | **PASS** | 真实 HTTP POST #2 的最新 `<character_state_note>` 包含 Turn 1 经历 `aurora borealis`（且用户本轮文本不含 `aurora`） |
| **Boot 1 Turn 3 编译后、发送前撤回竞态（用例 C）** | **PASS** | 时序：`pre-send-window-entered (compiledContainsTarget=true)` → `withdrawal-committed-after-compile (ev-2c2153a0...)` → `03:24:12.082Z outbound:retracted-before-send (source=character-core, turn=3, retractedEventIds=[ev-d409fa23decfbc11ff1bed70])` → Turn 3 以 `reason=error` 终止，**127.0.0.1 HTTP 接收端本轮收到 0 请求**（Boot 1 共计精确 3 次 POST 而非 4 次） |
| Boot 1 Turn 4 撤回后暖宿主恢复（用例 A） | **PASS** | 真实 HTTP POST #3 的最新 `<character_state_note>` 不再包含 `aurora borealis`，保留未撤回的 `cedar lantern` |
| Boot 1 `local-only` 远端路由阻断 | **PASS** | `03:24:12.626Z outbound:blocked (code=REMOTE_TAINT_BLOCKED, modelLocality=remote)`，0 非回环连接 |
| Boot 2 真实 DSH 冷重启连续性（用例 D） | **PASS** | 重开后 `characterId` 保持 `ch-0f39a7e31b7a434b`；全新会话 `m2-1-web-boot2` 真实 HTTP POST #1 召回 `cedar lantern` 且不含已撤回 `aurora borealis` |
| Boot 3 真实 DSH Headless CLI 零写入 | **PASS** | 观测到 `sourceKind=user, hasRpcId=false`；`journal.jsonl` 行数前后保持 `5 === 5`（0 新写入），同时 Cordis 明确拒绝在缺少 `webServer`/`dshMemorySecurity` 时激活 |

### 6.2 新增 M2.1 隔离集成、跨进程与并发竞态测试套

- **文件**：[packages/dsh-memory/test/character-host-adapter.test.mjs](../../packages/dsh-memory/test/character-host-adapter.test.mjs)
- **结果**：**7/7 PASS**（已包含在 `dsh-memory` 432/432 TAP 日志中）

| 用例 | 证据等级 | 覆盖范围 | 结果 |
|---|---|---|---|
| 1. 消息来源验证矩阵 | `[Unit]` | Web `rpcId` 放行；Headless 无 `rpcId`、assistant、tool、system、runtime-context、compaction、history replay、subagent、缺源、合成标记、密钥/PII、注入分隔符全部拒绝 | PASS |
| 2. L0 证据可追溯与只读工具面 | `[Isolated test host]` | 精确 `event_seq` / `turn_seq` / `quote_sha256`、未完成轮拒绝、Headless 拒绝、零 S3 写工具暴露 | PASS |
| 3. L1 Git 账本全量同步矩阵 | `[Isolated test host]` `[Real OS subprocess (git)]` | 真实 `MemoryLedger` `M-YYYYMMDD-<8hex>` 的 `ADD`/`UPDATE`/`SUPERSEDE`/`MERGE`/`RETRACT`/`PRIVATIZE`/`UNDO`（恢复与撤回 ADD）及缺库降级 `unverifiable` | PASS |
| 4. Cordis DI 隔离、认识论预算与日记撤回 | `[Isolated test host]` | 声明/未声明/伪造/销毁后边界；880+140 token 预算；`[recorded]`/`[subjective]`/`[inferred]`；日记撤回即时清除 | PASS |
| 5. 双适配器与未知适配器最终出站绑定 | `[Isolated test host]` `[Real HTTP receiver]` | `PiAiAdapter`、`DeepSeekAdapter`（含 `connect()` 篡改 `baseURL` 阻断）、直接调用绕过阻断、`prepareCall` 后路由切换阻断、未知适配器 fail-closed（0 泄漏请求） | PASS |
| 6. 用例 A & 用例 C（S3 实时时钟撤回 + L1 Git 撤回） | `[Isolated test host]` `[Real HTTP receiver]` | 证明精确顺序 `prompt-compilation-completed → withdrawal-committed → final-outbound-guard → outbound:retracted-before-send` 且 HTTP 接收端收到 **0 请求**（S3 与 L1 双路径） | PASS |
| 7. 用例 B & 用例 D（跨进程撤回、并发写、销毁、取消、冷重启与竞态） | `[Isolated test host]` `[Real OS subprocess]` `[Real HTTP receiver]` | 真实 OS 子进程撤回后暖宿主阻断与下轮排除、双 OS 子进程并发写 `CharacterCore`、`session/disposed` 阻断、`AbortSignal` 取消阻断、宿主退出冷重启保留身份与经历、撤回与刷新竞态 | PASS |

### 6.3 全仓库回归测试（Windows x64 / Node `v24.16.0`）

| 测试套 | 命令 | 证据等级 | 实测结果 | 原始 TAP 日志 |
|---|---|---|---|---|
| `character-core` | `(cd packages/character-core && node --test --test-reporter=tap)` | `[Unit]` `[Real OS subprocess]` `[Real HTTP receiver]` | **56/56 PASS**（0 fail, 0 skipped, 15.6s） | [tap-character-core.txt](evidence/m2-1/tap-character-core.txt) |
| `l0-conversation` | `node --test --test-reporter=tap packages/l0-conversation/test/*.test.js` | `[Unit]` | **7/7 PASS**（0 fail, 0 skipped, 0.2s） | [tap-l0-conversation.txt](evidence/m2-1/tap-l0-conversation.txt) |
| `memory-engine` | `node --test --test-reporter=tap packages/memory-engine/test/*.test.js` | `[Unit]` `[Real OS subprocess (git)]` | **58/58 PASS**（0 fail, 0 skipped, 371.9s） | [tap-memory-engine.txt](evidence/m2-1/tap-memory-engine.txt) |
| `provider-git-ledger` | `node --test --test-reporter=tap packages/provider-git-ledger/test/*.test.js` | `[Unit]` `[Real OS subprocess (git)]` | **96/98 PASS，1 FAIL，1 SKIPPED**（445.7s） | [tap-provider-git-ledger.txt](evidence/m2-1/tap-provider-git-ledger.txt) |
| `dsh-memory` | `node --test --test-reporter=tap packages/dsh-memory/test/*.test.mjs` | `[Unit]` `[Isolated test host]` `[Real HTTP receiver]` `[Real OS subprocess]` | **432/432 PASS**（0 fail, 0 skipped, 214.9s） | [tap-dsh-memory.txt](evidence/m2-1/tap-dsh-memory.txt) |

**未通过/跳过用例完整说明（绝不掩盖）：**
1. `packages/provider-git-ledger/test/adapter.test.js:80`（本机离线工作树 **FAIL**）：`Cannot find package 'dsh-mnemon-source-memory-spaces'`（`ERR_MODULE_NOT_FOUND`）。工作树未预装该外部 provider SDK 依赖；在下方 GitHub Actions CI（执行 `npm install --prefix packages/provider-git-ledger --ignore-scripts --no-audit --no-fund`）中已安装并通过。
2. `packages/provider-git-ledger/test/orphan-git-fence.test.js`（Windows 平台 **SKIPPED**）：`an unresolved fence blocks takeover while a real Git child outlives its owner # SKIP`，按原代码为 POSIX 专测，在下方 `ubuntu-latest` CI 中已完整运行并通过。

### 6.4 GitHub Actions 双平台 CI 回归（Run `#48223231193`，Node `24.16.0`）

- **链接**：https://github.com/xfastres/deepseek-memory/actions/runs/48223231193
- **证据等级**：`[GitHub Actions CI]` `[Real OS subprocess]` `[Real HTTP receiver]` `[Isolated test host]` `[Unit]`（不含真实 DSH 安装包）

| 测试套 | `ubuntu-latest`（Linux CI，1m8s） | `windows-latest`（Windows CI，10m32s） |
|---|---|---|
| `packages/l0-conversation` | **7/7 PASS**（0 fail, 0 skipped） | **7/7 PASS**（0 fail, 0 skipped） |
| `packages/dsh-memory`（含 M2.1 7 组集成/竞态测试） | **432/432 PASS**（0 fail, 0 skipped） | **432/432 PASS**（0 fail, 0 skipped） |
| `packages/memory-engine` | **58/58 PASS**（0 fail, 0 skipped） | **58/58 PASS**（0 fail, 0 skipped） |
| `packages/provider-git-ledger`（含真实 provider SDK） | **98/98 PASS**（0 fail, 0 skipped） | **97/98 PASS**（0 fail, 1 POSIX skip） |
| `packages/character-core` | **56/56 PASS**（0 fail, 0 skipped） | **56/56 PASS**（0 fail, 0 skipped） |
| `git diff --check origin/main...HEAD` | **PASS** | **PASS** |
| **合计** | **651/651 PASS（0 fail, 0 skipped）** | **650/651 PASS（0 fail, 1 skipped）** |

---

## 7. 尚未解决的问题

1. **Linux 真实 DSH `0.2.2-rc.5` 宿主未验收**：Linux 5 包全回归已由 GitHub Actions `ubuntu-latest` CI（651/651 PASS）验证，但固定官方 Linux `@deepseek-ai/dsh@0.2.2-rc.5` 发行包此前实测返回 HTTP 403，本轮真实 DSH `0.2.2-rc.5` 宿主验收仅在 Windows 实装环境（`F:\DsspSeekHarness`）完成，Linux 真实 DSH 宿主保持标记**未验收**。
2. **本机离线工作树未预装 `dsh-mnemon-source-memory-spaces`**：CI 中安装并验证通过（Linux 98/98、Windows 97/98），但未执行 `npm install` 的离线本地检出仍会报该 1 条 SDK 用例失败。
3. **交互 TUI 来源标记缺失**：真实 DSH `0.2.2-rc.5` 帮助文档虽提及 `tui`，但 `--profile tui` 不存在（`profile "tui" does not exist`），当前仅验证了真实 Web RPC（带 `rpcId`）与 Headless CLI（无 `rpcId`）。
4. **当前经验提取路径为确定性 Owner 直录**：M2.1 只完成真实 L0 核验用户原话的确定性 `episode` 入账与已有情绪/日记投影接入，未开启异步 LLM 提取流水线（提取白名单为空，保持关闭至 M2.2 另行评估）。
5. **生产 M2、S0-5 与真实云端模型调用仍保持关闭**。

---

## 8. 安全限制

- 提取白名单（`getTrustedExtractionRoutes`）保持空数组 `[]`。
- 生产默认配置 `packages/dsh-memory/cordis.patch.yml` 不挂载 `dsh-character-host`，生产 M2 保持关闭。
- 未实施 S0-5，未启用真实云端模型，所有端到端模型请求仅发送到本轮隔离 `127.0.0.1` HTTP 接收器。
- 未读取任何真实用户会话、记忆、`.env` 或凭据；测试与验收全部使用临时目录中的合成数据。
- 未知适配器、直接绕过 `LlmRuntime` 调用适配器、`prepareCall` 后路由/适配器/注册表变更、编译后撤回（S3 或 L1）、L1 同步降级 `unverifiable` 及未声明 `dshMemorySecurity` 依赖的插件均坚持 fail-closed。

---

## 9. 下一阶段入口（M2.2 准入条件）

进入 M2.2 前的最小必做门槛：
1. 若官方恢复 Linux 固定版本 DSH `0.2.2-rc.5`（或目标固定版本）获取途径，在隔离网络命名空间内复跑 `scripts/ai-brain-m2-1-host-acceptance.mjs` 完成 Linux 真实宿主双平台对账；或由 Owner 明确批准以当前「Windows 真实 DSH RC.5 验收 + Linux `ubuntu-latest` CI 651/651 全绿」作为 M2.1 合并门槛。
2. 评审合并当前 M2.1 Draft PR（[#14](https://github.com/xfastres/deepseek-memory/pull/14)）后，再设计 M2.2 的可控受限异步提取与用户可见的 S3 状态/撤回控制面（仍须维持 S0 路由绑定、空提取白名单显式审批与零泄漏门槛）。
