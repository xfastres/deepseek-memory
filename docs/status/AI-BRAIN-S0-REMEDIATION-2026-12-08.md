# AI Brain S0 安全修复与合并说明（2026-12-08）

## 本轮针对性修复

1. **Adapter 路由绑定**
   - provider 名称不再作为 local/remote 的本地性证据；只有明确的 endpoint 能决定地址类别。
   - LLM Adapter 注册表不可用时，丢弃调用方 endpoint/locality 提示；带 endpoint 的未绑定请求直接拒绝，其他请求在 local-only 下因 unknown locality 被拒绝。
   - prepareCall 记录 Adapter Map、registration 和 adapter 实例身份；prepared.stream 与 adapterStream 在实际 dispatch 前复核，任何注册表替换、adapter 替换或 endpoint 变化均拒绝。

2. **撤回与 dispatch 的线性化**
   - ledger service 新增 acquireVisibilityFence()：先同步 engine HEAD，再取得与写入共用的 SQLite RepoLock，确认 HEAD 未变化后返回租约。
   - 发送前撤回检查在该租约内读取最新投影。
   - Guard 在 transport 产生第一个结果前持续持有租约；因此另一个进程的 retract/undo 写入不能越过检查与 transport 启动之间的窗口。transport 首个结果到达后释放，避免整个模型响应期间长期锁住 ledger。
   - 检查失败时立即释放租约并拒绝发送。

3. **AbortSignal 绑定**
   - 只有与当前 session/turn 完全匹配、仍处于活动状态的 DSH AbortSignal 才能授权 prompt 注入。
   - 显式 turn 数字或 scope hint 不能单独授权注入。
   - 编译记录同时按 signal 与 session 关联；模型调用丢失/替换 signal 时 fail-closed。

4. **回归覆盖**
   - 新增注册表删除/替换、Adapter 实例替换、缺少 AbortSignal、显式 turn 无 signal、dispatch 首个结果前持续持锁，以及 RepoLock 竞争测试。
   - 新增 Windows/Linux Node 24 CI 矩阵，安装 Provider SDK 测试依赖并执行三个包的完整测试目录。

## 有意保留的阶段边界

- S0-5 不实施。
- 生产 M2、真实模型/API Key、真实用户记忆及外部提取 allowlist 仍关闭。
- Electron 桌面 GUI 与安装包验证单独记录为后续验收；本次 Web profile 的真实 DSH 证据不冒充 GUI 验收。
- Linux 专用 orphan Git child 测试仍按平台条件执行；Windows 由原生锁回归覆盖，但不声称覆盖 Linux /proc 场景。

CI note: Node's test runner is invoked with an explicit Bash glob for the DSH test files.
