# S3 本地活动与日记：隔离运行记录

> [!NOTE]
> **当前仓库状态更新（2026-12-09）：** 下文为 PR #12 合并前的历史隔离运行记录，原文与证据完整保留。PR #12（`54c42ee5`）与 PR #13（`6a25e745`）现已合并进入 `main`，当前 M2.1 只读日记摘要接入与真实宿主状态见 [AI-BRAIN-M2-1-INTEGRATION.md](AI-BRAIN-M2-1-INTEGRATION.md)。

**范围：** Draft PR #12 的正式 S3 存储、Linux 合成数据。没有接入 DSH、调用模型、启动后台服务或修改 SQLite 兼容沙盒。不要把此记录当作生产 M2 或 S0 验收。

## 已运行的路径

`CharacterCore.open(dir, {enableSandboxActivities: true})` 仅打开本机沙盒能力；未显式选择时，该 API 拒绝工作。受信本机调用者选择工作区。一次显式调度 tick 从当前可见的共同经历里选择附带阅读材料：只有 astronomy 和 sqlite 两个随包主题。当前经历的标签和直接关联的兴趣证据决定候选，不从文本生成命令、路径或外部访问。每工作区每 UTC 日最多一个计划；不创建守护进程或外部定时器。

- 计划不等于执行。默认没有权限；Owner 对这个任务明确授权一次，仅允许读取该主题的随包文件。撤销、暂停、取消、重试按状态机检查。恢复/重试都不会补回权限。L1 同步版本或作用域内更正/撤回变更会让旧授权失效，必要时要重新授权。
- 持锁写入并同步开始事件，之后才打开固定只读资源，核对真实字节数和内容摘要，再写入完成回执。回执只记录工具名、字节数、SHA-256、任务/事件 ID 和时间，不保存文件内容。重复运行已完成任务只返回既有回执。
- 文件错误写入失败事件；进程若在读到字节、但还没落完成回执时退出，持久状态为 `indeterminate`（结果不明）。不会声称读完、不会自动再读。明确重试并重新授权可以重做无副作用的只读动作；不声称跨崩溃的物理读取恰好一次。
- UTC 日记只封存日期标记，依据同一份 `journal.jsonl` 当场投影出已记录经历、模拟情绪、兴趣推断、未完成计划和真实回执。原始经历仍保留来源类型，不把主观描述当历史事实。撤回后只从当前可见源重建，保留不相关项目，不保留失效正文。已被外部读取的旧结果不能收回。没有第二个生产状态库、自动模型推理或真实外部工具。

## 本机证据

| 场景 | 真实结果 |
| --- | --- |
| 当前分支旧版全包 | [35/35](evidence/s3-activity/prior-regression.tap) |
| 新 API 加入前 | [首批 0/4](evidence/s3-activity/red.tap)，报缺少 `sandboxActivities` |
| 权限绑定修正前 | [7/8](evidence/s3-activity/watermark-red.tap)，L1 撤回后 UNDO 会让旧未用授权再次生效 |
| 当前定向测试 | [8/8](evidence/s3-activity/targeted.tap)，包含两个真正的 OS 工作者、真实 ENOENT、实际读后退出码 23、L1 RETRACT/UNDO、隔离、撤回、重启 |
| 当前独立全包 | [43/43](evidence/s3-activity/character-core.tap)，0 跳过。不是整个仓库或 Windows 回归 |
| 本轮现场回执 | [合成样例](evidence/s3-activity/receipt.json)，重新打开后可读；撤回后当前视图清空 |

环境：Linux x86_64 6.18.64，Node v24.22.3，Git 2.56.1。基线 commit `6e9696cf1d4132a7dc452ea4c2f1d5127825e74d`；GitHub 连接器校验原始 commit/tree 及本次所需 blobs 的 Git 哈希，使用稀疏工作副本。命令：

```sh
node --test --test-reporter=tap packages/character-core/test/sandbox-activities.test.js
(cd packages/character-core && node --test --test-reporter=tap)
```

TAP 将机器特定的工作目录换成 `<checkout>`，并删除两行空白行的行尾空格；结果、用例和断言不变。这里不改变 S3 锁策略，不把 PR #13 合入。当前未验证 Windows、真实 DSH、UTC 以外的日记时区、定时唤醒、真实模型、生产交换和硬件掉电。没有在本轮新增自动人格巩固；已有 S3 情绪/人格投影仍走原有证据与审批规则。
