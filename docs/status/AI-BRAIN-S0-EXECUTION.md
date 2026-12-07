# AI Brain S0-1～S0-4 安全准入实施记录

**状态：已提交独立实现候选，待目标 Windows/DSH 环境复验；不能标记 S0 验收通过。**
**授权：Owner 已明确批准在 `dsh-memory`、`memory-engine`、`provider-git-ledger` 三个现有生产包独立实施 S0-1～S0-4；S0-5 暂缓；不合并 main；不扩大真实模型和隐私授权。**
**基线：main `a862c0c9c2745dd1cff8048331dcda5bb9afa0e1`。  
**独立 Draft PR：[PR #13](https://github.com/xfastres/deepseek-memory/pull/13)。**

## 变更边界

- 独立分支：`feat/ai-brain-s0-security`，从上述 main SHA 创建。
- 只修改三个已授权生产包及其测试。
- 未修改 `packages/l0-conversation`、`packages/provider-git-ledger/src/schema.js`、L1 Schema v2 契约。
- 未实施 S0-5：召回配额、打包 files/scripts、可选依赖基线整理及旧 UI。
- 未调用真实模型、未添加 API Key、未产生付费请求、未读取真实用户数据。
- 未合并 main，未修改 PR #12 的角色内核代码。

## S0-1：过期轮授权与粘贴防投毒

涉及：
- `packages/dsh-memory/host/turn-context.js`
- `packages/memory-engine/src/engine.js`
- 对应的 DSH / memory-engine 测试

实现：
- 显式与隐式 turn 均必须等于当前 `inFlightTurn` 且大于 `endedTurn`。
- turn 结束或新 turn 开始时，撤销旧 turn AbortSignal。
- `bindTurnContext` 在 service open、异步 evidence resolution 后及返回前复核 turn 存活。
- engine 在写入队列执行及提交前通过 `isActive` / AbortSignal 再次复核；迟到写入返回 `NO_TURN_CONTEXT`。
- 活跃轮 L1 写入上下文明确固定 `writeOrigin: 'user-explicit'`，不借用后台提取授权。
- 保留既有按文档标签、代码围栏、引用/分隔区间剥离的 `instructionText` 规则及对抗测试。

新增测试覆盖已结束轮显式 turn、等待 evidence 时 turn/end、排队写入时撤销及新 turn 自动撤销旧 signal。文档粘贴攻击既有测试保留。

## S0-2：SPI 路径披露与可信提取守卫

涉及：
- `packages/memory-engine/src/queries.js`
- `packages/dsh-memory/host/inference-guard.js`
- `packages/dsh-memory/index.js`
- 对应测试

实现：
- SPI 文档 `row.path` 同时经过 PII 与 secret 扫描，命中即不进入召回。
- 记忆围栏新增 `<character_card>`、`<character_state_note>`。
- 新增显式 `{sessionId, routeSnapshot, messages}` 可信提取绑定；验证当前会话干净状态、完整 provider/model/endpoint、精确当前路由与受信路由 allowlist；不依赖自定义 purpose 作为授权条件。
- 请求消息先克隆，再交付调度器；无身份、已污染、路由切换、缺少 endpoint、凭据型 endpoint 均拒绝。
- 当前生产配置未注入任何外部提取路由 allowlist，默认拒绝该能力；M2-Pre 未暴露 baseURL，因此实际 DSH 提取仍 fail-closed。
- 新增 `getHostSecurityContext(ctx)`，提供 apply() 创建的唯一 inferenceGuard 与 turnContextRegistry；插件卸载时清除引用，供后续角色集成复用，不创建第二套守卫。

测试中的 allowlist 与回环路由是合成夹具，不代表真实模型/提供方授权。

## S0-3：HTTP 写授权与密钥扫描

涉及：
- `packages/dsh-memory/index.js`
- `packages/dsh-memory/host/http-app.js`
- HTTP 测试

实现：
- `createMemoryApp` 返回 `authorizeWrite` 与 `requiresJson`。
- `POST /trace/switch` 先拒绝非可信来源，再使用应用统一写令牌、JSON Content-Type 与严格布尔 `enabled` 校验；无效输入不触碰 marker 文件。
- `POST /candidate`、`POST /objections` 改走 `readWriteBody`，在持久化前扫描密钥。
- 未授权请求不会触发 trace 路由的 lazy app 初始化。

测试覆盖跨来源、无令牌、非 JSON、非布尔及候选/异议中的密钥 canary。

## S0-4：跨进程撤回可见性与 Windows 原子写/锁竞争

涉及：
- `packages/memory-engine/src/engine.js`
- `packages/memory-engine/src/queries.js`
- `packages/dsh-memory/host/runtime-store.js`
- `packages/dsh-memory/host/settings.js`
- `packages/provider-git-ledger/src/lock.js`
- 对应测试与双进程 worker

实现：
- memory-engine 每次读操作开始时同步磁盘 HEAD；memory_search 返回前、SPI search/read 等异步边界再次同步；外部提交移动 HEAD 时使旧可见性 epoch 失效并 fail-closed。
- L1 写提交前复核磁盘 HEAD，检测到并发提交则同步并拒绝基于陈旧记录提交。
- `runtime.json` 与 settings 文件统一使用现有 `atomicWrite`。
- `RepoLock` 对 Windows `EBUSY/EPERM/EACCES` 在 acquire mkdir、owner 写入、holder/stat、stale reclaim rename/read/remove、heartbeat publish、release remove 全周期实施有界退避重试；记录 `{phase, code}`；重试耗尽显式失败，不把权限/共享冲突伪装成锁空闲。
- 锁重试策略通过可注入 fsOps 在测试中模拟 Windows 瞬时错误；新增两个真实 OS 子进程、每进程 100 次、总计 200 次锁保护写入的压力测试。

## 新增/调整测试

- DSH：`slice-1-3-guards.test.mjs`、`http-app.test.mjs`、`settings.test.mjs`
- memory-engine：`engine-adversarial.test.js`
- provider-git-ledger：`hardening.test.js`、`lock-stress-child.mjs`

## 复验命令

必须在目标 Windows 11 / Node 24 环境从完整仓库检出本分支后执行：

```powershell
node --test packages/dsh-memory/test/slice-1-3-guards.test.mjs packages/dsh-memory/test/http-app.test.mjs packages/dsh-memory/test/settings.test.mjs packages/dsh-memory/test/runtime-store.test.mjs
node --test packages/memory-engine/test/*.test.js
node --test packages/provider-git-ledger/test/hardening.test.js
node --test packages/provider-git-ledger/test/*.test.js
node --test packages/dsh-memory/test/*.test.mjs
git diff --check
```

**当前执行环境没有完整仓库检出和 Windows/DSH 运行时，以上命令尚未在本轮执行。** 本文只记录已提交实现和新增测试，不声称这些测试通过。此前 Codex 对 main/PR #12 的 409/54/81/7 回归结果不是本分支结果，不能沿用为本分支验收证据。provider-git-ledger 原有缺可选依赖失败仍属 S0-5 基线问题，本 PR 不掩盖或修复它。

## 尚未关闭的 M2 条件

- 真实 DSH `prepareCall` / `llm/stream` 缺少受信 `baseURL`，完整路由三元组绑定仍阻塞。
- 当前 DSH 安装包没有可验证的 TUI profile，TUI 人类来源仍阻塞。
- 真实生产 L1 `changes/` 回执接线、M1 多 ID/UNDO 水位闭包及完整 DSH 集成仍未完成。
- OD-2 / OD-3 / OD-6 未获批准的部分保持关闭；不启用真实提供方或真实模型。
- S0-5 明确不在本 PR 范围。

**结论：S0-1～S0-4 已形成实现与测试候选，须由目标 Windows 环境复跑和独立安全审查后，才能判定 S0 准入完成；M2 仍然阻塞。**
