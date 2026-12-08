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


## 2026-12-07 第二轮独立静态复审与细节加固

本轮基线：`b51240d93163b36ff47dfb9944df46552ebe51cd`。仍在 Draft PR #13，不合并 main，不更改 PR #12，不扩大 OD-5 授权。

### 实际修补

| 问题 | 修补 |
| --- | --- |
| 读 HEAD 后、获取跨进程写锁前存在竞争窗口 | ledger.apply 新增可选 expectedHead，在锁内比较；engine 传入已校验基线，冲突映射 VISIBILITY_CHANGED |
| 并发读刷新可能与本进程写入交错而覆盖新投影 | 读前和读返回前的 HEAD 刷新通过 engine 既有写队列串行执行，并复验生命周期及 turn |
| 可信提取只检查调度入口、未检查包装后的实际调用 | 在 AsyncLocalStorage 内保留经验证的提取身份和路由；实际 wrapped host call 再次检查身份、路由、allowlist 和污点；缺 endpoint 或路由别名冲突拒绝 |
| Content-Type 前缀匹配可误收 application/json-invalid | 严格匹配 media type（允许参数），补充拒绝用例 |
| 候选/异议密钥检测错误被 runtimeFail 映射为 500 | 复用 EngineError 的 API 映射，保持现有 422 SECRET_DETECTED wire contract |
| runtime snapshot 发布前没有租约复核 | atomicWrite beforePublish 检查锁所有权，保留 busy 错误分类 |
| 三个撤回测试错误读取模型回执中不存在的 memoryId；异议测试把 memory 对象当 ID | 采用可信 UI 写回执和实际 memory.id，验证具体拒绝原因而不是仅验证非 200；独立 ledger 实例测试明确不冒充独立 OS 进程 |

新增测试包含锁内陈旧 HEAD 拒绝、假宿主 transport 下实际路由切换/别名冲突/缺失 endpoint、异步路由变化以及非法 JSON media type。测试代码已提交，尚未运行。

### 仍需关闭的安全验收硬门

1. **P0 — 真正的 DSH 出站边界。** 可信 dispatcher 对被包装的调用实施复核，但不能约束绕过包装的原始网络调用；受信 endpoint 取自真实宿主的路径仍未确定（M2-Pre 的 baseURL 缺口）。不得因假 transport 用例通过就启用生产提取。默认 allowlist 仍为空。嵌套路由字段、实际最终请求和 prepared stream 的完整契约需实机验证。
2. **P0 — 注入路径撤回可见性。** 当前异步模型工具读取具备刷新屏障，但 DSH 同步 prompt context 中的 trustedList/preloadSessionHandles 仍读取内存投影；必须验证 pre-step 刷新与 prompt 编译之间的外进程撤回窗口，并明确最终发送边界的 fail-closed 契约。在闭合前不能宣称所有注入面都具有跨进程撤回保证。
3. **P0 — RepoLock 租约极端竞争。** Windows 文件重试并不等价于证明所有权安全。现有 release 先检查 owner token 再递归删除固定锁目录，若在检查后发生 TTL 到期、抢占与重新获取，存在删除后继持有者目录的竞争窗口。runtime 的 beforePublish 也不是原子 fencing。需要独立复现与租约/发布协议审查；200 次普通并发成功不能替代定向时序故障注入。
4. **P1 — 目标环境完整回归。** 目前仅静态复审及 GitHub 写入；本环境 Node v22.16.0 可用，但 GitHub 直连 DNS 失败，未取得完整 checkout；没有 Windows/DSH 宿主。未运行本分支新增测试，未得到性能或可靠性数据。原 M1 Windows 测试结果不可沿用。
5. **P1 — 验收补证。** 独立 ledger 实例不等于外部 OS 进程，四路 fake transport 不等于四个真实 HTTP 接收端；须补齐真正双进程撤回、并发 runtime.json 读写、完整 POST 矩阵、真实 HTTP 零到达证据。不得将旧可选依赖失败隐藏为成功。

### 结论

本轮形成第二版 S0 实现候选，尚无资格宣告 S0 退出验收。除上述 P0/P1 之外，不继续增加功能。M2、真实模型、生产角色重置、main 合并继续保持原有阻塞与授权边界。

## 2026-12-08 · RepoLock P0 隔离复现与修复候选

基线 PR #13 `64f26af5629066ba9963d1f34418df3159464db7`。本轮容器实际为 Linux x86_64 / Node 22.16.0 / Git 2.47.3；GitHub 直连 DNS 失败，未检出完整仓库。通过 GitHub API 获取 lock.js、atomic-file.js 和既有 stress worker，复制到隔离目录，分别核对 Git blob：
- 基线 lock.js: `2a5a30740e4b4e6e5d6ec00579b1c02794ff009d`
- atomic-file.js: `eab574a669d5e8c574264ef5e4492280ff006d2b`
- 既有 worker: `3d08d18513be14279260de2e7dffeac16e0d3353`
- 修复 lock.js: `00bca4a8aa2a18f933474ed1ed565f17995314aa`
- 新增 test/lock-lease-race.test.js: `0d3ceb30286c6d415b4884a8838209019616c709`

实际执行 `node --test test/lock-lease-race.test.js`，对同一测试分别使用基线与候选锁（真实临时文件系统、真实退出的子进程、两个真实 OS 写进程；注入时钟/文件操作屏障控制竞争时序）：

| 用例 | 基线 | 候选 |
| --- | --- | --- |
| 活 PID 超期仍不可抢占并可续约释放 | FAIL | PASS |
| release 检查后暂停，不得删除后继锁 | FAIL | PASS |
| 延迟的死进程回收者不得跨越新持有者 | FAIL | PASS |
| 缺失或异机 owner 不可仅按 TTL 回收 | FAIL | PASS |
| 重复释放不得移除后继锁 | PASS | PASS |
| 两个 OS 子进程各写 100 次，计数与唯一写入数 200 | FAIL | PASS |
| 合计 | 1/6，退出 1 | 6/6，退出 0 |

基线还观测到写 owner.json 的 ENOENT（普通竞争窗口）。候选使用 `node:sqlite` 的 BEGIN IMMEDIATE 本地排他写门闩，持有至 release 完成；owner.json 仍作为诊断/恢复记录。未知/异机 owner 和未能证实退出的 PID 一律拒绝自动回收。新增 `.ledger-lock.sqlite` 是锁文件，不存储角色、记忆或其他业务数据，复用既有 *.sqlite gitignore；首次账本初始化排除该文件。适配原 hardening 测试的死进程夹具、缺失 owner 预期与持久门闩文件预期。适配后的全量 hardening / ledger / engine / DSH 测试尚未运行。

**新约束与限制：** 单机本地文件系统，所有 writer 必须使用同一加固协议；禁止混用旧版 writer、NFS 或运行时删除门闩文件。未知 owner 需要停机后离线恢复；PID 复用或权限不明宁可拒绝。宿主进程退出后仍存活的外部 Git 子进程、Windows/Electron SQLite 锁语义、实际文件系统 sharing violation 与正式 S3 兼容性尚需验证。本轮没有启动 Windows/DSH、没有真实模型/网络调用、没有完成跨进程 Prompt 撤回/真实出站守卫 P0，没有 M2 生产准入。仅为 S0 安全修复候选，不标记 P0 或 S0 已验收；不实施 S0-5，不修改 main 或 PR #12，不扩大授权。

### S3 存储层隔离兼容性实跑

独立临时目录（无主仓库工作树、无实际 DSH 数据），组合以下原版文件，未合并 PR：
- PR #12 `6e9696cf1d4132a7dc452ea4c2f1d5127825e74d` 的 character-core/src/store.js：`19b82176241bea97333fdf82f6998e46a44c4e03`；rules.js：`84b709cc81170bfb1c4c4c48fff524994d5a3464`。
- PR #13 `4be5326bb43fc74ccff5268cd20ffab037301950` 的 lock.js：`00bca4a8aa2a18f933474ed1ed565f17995314aa`；atomic-file.js：`eab574a669d5e8c574264ef5e4492280ff006d2b`。
- 独立探针 [store-check.test.mjs](evidence/store-check.test.mjs)：`cf5f8802d0610499530d14e8d1e47f413bf99cb8`。

复验：在新临时目录根创建 type=module 的 package.json，保持上述两个 packages/.../src 目录层级与四个精确文件，将探针复制到该临时根，再运行 `node --test store-check.test.mjs`。

Linux Node v22.16.0 实际最终输出：tests 3，pass 3，fail 0，exit 0。
1. 两个 OS 子进程各追加 100 条合成 journal 记录；冷重开后身份完全相同，连续 seq、200 个唯一 idempotency key 与 event ID 均可读回，哈希链由原 store 解析校验。
2. 子进程实际持锁写半行后退出 23；过期且进程死亡后原 S3 store 恢复正确 EOF，续写的 prev_hash 正确；完整损坏行明确拒绝，原损坏字节保留。
3. 原 S3 store 归档/导入检查分别返回 identical、older-backup，禁止归档目录被初始化为另一活跃角色。

范围限定：直接执行 CharacterStore 底层 I/O，探针以合成记录和空内容校验回调隔离存储机制；不覆盖 CharacterCore 的业务事件合法性、情绪投影、权限、L1 撤回、自主活动、日记、DSH 或真实提供方。PR #12 声明 Node >=24.14.1，本次 Node22 结果只是兼容性辅助证据，不能替代目标运行时完整回归。没有移植旧 SQLite sandbox 或启用 M2。

## 2026-12-08 · 复核与 Linux / Node 24 回归

远端基线：Draft PR #13 `4e9d103daf6f7f1c4abb6dcf22d2d0bfe8a60b72`，通过 GitHub 文件接口按 Git blob SHA 重建相关源码和测试。实测 Linux / Node v24.22.3 / Git 2.56.1。没有调用真实模型或读取真实用户数据。

- **初始化回归**：SQLite 门闩首次事务可产生临时回滚日志。空账本把它误判为未跟踪的业务文件，拒绝初始化。初始化只排除本门闩自己的精确文件名；测试仍拒绝同前缀的其他文件，并验证提交不包含门闩文件。独立测试从 0/1（未修）到 1/1（修后）。
- **守卫可用性**：没有已安装的 LLM 出站包装时，不再把钩子注册当成守卫就绪；检测到包装被替换时也返回未就绪。模拟宿主的就绪断言从 0/1 到 1/1。这不是实际 HTTP transport 的验收，也不为真实提取增加授权。
- 修复跨平台测试 worker 的路径解析和语法错误；现用例要求活进程过期仍保有门闩、等待者在释放后才可写入、过期轮不能重用旧授权。未经确认的文件和操作仍拒绝。

| 实际命令（从仓库根目录） | Linux 实测 |
| --- | --- |
| `node --test --test-reporter=tap packages/provider-git-ledger/test/*.test.js` | 92/93，真实 provider SDK 夹具缺少 `dsh-mnemon-source-memory-spaces`，退出 1 |
| `node --test --test-reporter=tap packages/memory-engine/test/*.test.js` | 58/58，退出 0 |
| `node --test --test-reporter=tap packages/dsh-memory/test/*.test.mjs` | 415/415，退出 0；为本地宿主夹具，不是实装 DSH |

**未验收**：Windows 文件共享及异常退出后仍存活的 Git 子进程、模型出站前的跨进程撤回、实际 DSH 最终 transport 的路由绑定。已出站的内容不能靠本地撤回追回。真实角色提取默认拒绝；S0 未获生产准入，M2 仍阻塞。没有实施 S0-5、修改 main 或合并候选分支。

### 两条候选锁兼容性：底层通过，完整重开不通过

仅在隔离副本里，把 PR #12 原始角色包（`6e9696cf1d4132a7dc452ea4c2f1d5127825e74d`）配上 PR #13 的 `lock.js` 和 `atomic-file.js`。原包 35/35；两条 helper 替换后的全量结果为 **33/35，退出 1**，尽管匹配短 TTL 的 3 条底层存储用例全过。

- `provider.test.js`：角色进程在日志落盘、提取游标未更新时退出；新的进程重开超时。
- `store.test.js`：持锁进程写入半行后退出；新的进程重开超时。

加固锁保守要求记录的租约到期且同主机 PID 已确认退出。现有两个角色夹具的等候预算未覆盖旧持有者的 lease；这不证明日志丢失，但说明目前不能直接统一两套锁的恢复路径。不得通过无条件提前抢占来使测试通过。尚需针对角色持锁路径与可孳生 Git 子进程的账本路径分别确认恢复约束；两条候选未合并。
