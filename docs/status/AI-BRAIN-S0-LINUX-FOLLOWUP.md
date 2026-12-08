# S0 跟进 · 账本释放恢复、进程间撤回与出站入口

基线 Draft PR #13：`46cb304bf221e78604fae559bf4b5c66166aa5b9`。OD-5 S0-1～S0-4，未实施 S0-5，未合并 main，未接通真实模型、外部服务或生产 M2。环境 Linux x86-64 / Node v24.22.3 / Git 2.56.1。

## 实现与证据

1. **锁释放可恢复。** 门闩遇到暂时无法移除 owner 目录时，原锁会保留所有权；账本之前丢弃了这一代 release 函数，后续在同一实例中错误地重复申请。在串行队列内保留并优先重试原释放，对其他进程仍排他。复验注入 Windows 风格 `EBUSY`，证明失败期间不执行后续写入，解除后同一键回放既有 Git 回执且不重复写记录。定向 **0/1 → 1/1**。这是 Linux 注入故障，不等于 Windows 文件共享实测。
2. **完成的进程间撤回。** 使用真实 OS 子进程通过正式 MemoryLedger 提交撤回，返回独立 PID 和实际 Git commit；父进程确认原有记忆可读，子进程退出后搜索为空、原句柄返回 `STALE_REF`。定向 **1/1**。不覆盖 Prompt 已编译或已交给最终 HTTP transport 时的撤回。
3. **角色提取入口。** 可信提取必须绑定当前已包裹的 LLM 服务和可注销的会话监听；已结束会话、旧 prepared 流及格式不合规的调用拒绝。继续使用空的真实路线 allowlist，不从不可信对象猜 baseURL。四条新增合成宿主测试通过；详见 [守卫生命周期记录](AI-BRAIN-S0-EXTRACTION-LIFECYCLE.md)。

## 实跑结果

| 命令（仓库根） | 实际结果 |
| --- | --- |
| `node --test --test-reporter=tap packages/provider-git-ledger/test/*.test.js` | **93/94**，单项缺真实 `dsh-mnemon-source-memory-spaces` SDK，退出 1 |
| `node --test --test-reporter=tap packages/memory-engine/test/*.test.js` | **58/58**，退出 0 |
| `node --test --test-reporter=tap packages/dsh-memory/test/*.test.mjs` | **419/419**，退出 0；本地插件测试与宿主夹具，不是实装 DSH |

日志：[`s0-release-red.tap`](evidence/s0-linux-followup/s0-release-red.tap)、[`s0-release-green.tap`](evidence/s0-linux-followup/s0-release-green.tap)、[`s0-process-retraction.tap`](evidence/s0-linux-followup/s0-process-retraction.tap)、[账本全包](evidence/s0-linux-followup/s0-ledger-final.tap)、[引擎全包](evidence/s0-linux-followup/s0-engine-final.tap)、[DSH 插件全包](evidence/s0-linux-followup/s0-dsh-final.tap)。TAP 已移除执行机绝对目录。

**未验收**：真实 Windows、Git 父进程退出而子进程仍运行、实装 DSH 的可信 `baseURL`、最终 HTTP 路由绑定及交互来源、Prompt 编译完成后到实际发送前的跨进程撤回。已经传出的请求不可收回。真实角色提取保持默认拒绝；S0 和生产 M2 不放行。
