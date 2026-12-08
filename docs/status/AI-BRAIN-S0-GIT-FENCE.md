# Linux S0：Git 写子进程生命周期与锁

基线 Draft PR #13 `7b67f895a1fe154e7997b3c2c0f5ef822e5a429c`。Linux x86-64 / Node v24.22.3 / Git 2.56.1。仅 S0-1～S0-4，未改变 S3 角色权威存储、S0-5、真实模型许可或生产 M2。

## 变更与故障处理

Git 提交、初始化、恢复与共享工作树同步在各自原有的同一 RepoLock 内进行。调用这些子进程前，将运行标志写入该锁的 owner 记录；子进程生命周期已结束后才清掉标记。若 host 在此区间停止，不能把父 PID 消失或租期结束当作 Git 子进程也退出的证据。新 writer 拒绝自动回收这种未结清的锁。当子进程已成功启动、终止请求本身发生错误时，实际 `close` 之前也不会报告 Git 已收尾。

这是保守隔离策略。未结清标记不会因为时间或已知父 PID 消失而自动清除；弃置进程后需要离线确认所有 writer 和 Git 子进程都已结束并核查仓库一致性，再使用受控恢复。正常子进程结束（成功或已知失败）可继续释放。未验证主机掉电、手工 Git 写入、混用旧 writer、Windows 进程与文件共享行为。不把该标记误称为跨主机锁或任意子孙进程的隔离沙盒。

## 实际证据

- 定向 **0/3 → 3/3**。故障夹具创建一个阻塞在只读输入上的真实 Git 子进程；父进程退出后用 Linux 进程状态证实 Git 还活着，再证明候选锁拒绝接手。该子进程不写业务数据。另独立确认实际 Git `update-ref` 和共享工作树同步都在标记下执行，已结清时标记消失。
- provider-git-ledger 全包 **96/97**；唯一未过是真实 provider SDK 未安装，退出 1。memory-engine **58/58**，DSH 插件 **419/419**（宿主夹具，不是实装 DSH）。

```sh
node --test --test-reporter=tap packages/provider-git-ledger/test/orphan-git-fence.test.js
node --test --test-reporter=tap packages/provider-git-ledger/test/*.test.js
node --test --test-reporter=tap packages/memory-engine/test/*.test.js
node --test --test-reporter=tap packages/dsh-memory/test/*.test.mjs
```

[定向 RED](evidence/s0-git-fence/orphan-fence-red.tap) · [定向 GREEN](evidence/s0-git-fence/orphan-fence-green.tap) · [账本回归](evidence/s0-git-fence/v1-s0-ledger.tap) · [记忆引擎](evidence/s0-git-fence/v1-s0-engine.tap) · [DSH 插件](evidence/s0-git-fence/v1-s0-dsh.tap)。删除执行机绝对目录与行尾空格，未改测试断言或结果。

S0 生产准入仍打开：实装 DSH 最终出站绑定，以及 Prompt 编译之后至发送之前的跨进程撤回，仍未完成端到端验收。
