# AI Brain V1 · 独立发布审查

> [!NOTE]
> **当前仓库状态更新（2026-12-09）：** 下文为 V1 合并前的历史独立发布审查记录，原文与证据完整保留，不再代表当前 `main` 分支状态。截至 `origin/main` HEAD `54c42ee5030f828f3a5cae4316d613d594446997`，PR #13（S0-1～S0-4 安全加固，merge commit `6a25e7451c325ab2195d51a9f79dc0209766bdf4`）与 PR #12（V1 独立角色内核与 S3 存储，merge commit `54c42ee5030f828f3a5cae4316d613d594446997`）均已合并进入 `main`。当前 M2.1 真实 DSH 宿主集成状态见 [AI-BRAIN-M2-1-INTEGRATION.md](AI-BRAIN-M2-1-INTEGRATION.md)。

**BLOCKED，未合并 main。** 合并授权以通过真实宿主、安全和验收门槛为前提；此次不满足。没有扩大模型、费用、工具或隐私授权，也未纳入 S0-5。

## 实际远端与候选

| 入口 | 审查时远端 | 裁决 |
| --- | --- | --- |
| `main` | `a862c0c9c2745dd1cff8048331dcda5bb9afa0e1` | 未修改、未发布 |
| [PR #9](https://github.com/xfastres/deepseek-memory/pull/9) | `7d210db` | 21 个改动文件的 blob 已包含在 #12，无需重复合并 |
| [PR #10](https://github.com/xfastres/deepseek-memory/pull/10) | `9a59bcd` | 堆叠在 #9；自身新增或修改的 6 个文件已按相同 blob 纳入 #12 |
| [PR #11](https://github.com/xfastres/deepseek-memory/pull/11) | `226bf07` | 5 个改动文件已按相同 blob 纳入 #12 |
| [PR #12](https://github.com/xfastres/deepseek-memory/pull/12) | 基线 `37790ce6603c50ae458a6f521a44a62ac878fccb` 加本次召回修订 | Draft；合成 S3 内核和探针 |
| [PR #13](https://github.com/xfastres/deepseek-memory/pull/13) | `19024dde388b08cb7d803a82531f66c64a6d774a` | Draft；三个已有包的 S0-1～S0-4 防护 |

开放 PR 为 #9～#13。以 `main` 比较时，#12 与 #13 无重叠变更文件。历史文档无需串行合并。候选在临时 Linux 目录组合实际包源码，未改变两个分支的依赖，也未建立生产版本。GitHub 未返回工作流运行、提交状态或 check run；这是没有可核实的 CI 证据，不是 CI 通过。

## 修复与独立证据

角色 CLI 的中文单字查询此前没有搜索词，输入「猫」可能无结果。如今显式单字可以在连续汉字中匹配；多字仍走原有 bigram 排序，原工作区、隐私等级与撤回约束未改。以两条独立回归执行 **1/2 → 2/2**，包括冷重开与撤回。GPT‑6.2 Astra Max 实施，根审查重新运行回归并检查了差异和来源。

Linux x86-64 / Node v24.22.3 / Git 2.56.1。基础组合逐项核对 155 个 Git blob，另核对测试依赖的启动脚本；S3 基线 53/53。加入本次三个角色包文件的修订后，S3 **55/55**。S0 配对 **确为 `19024dd`**：`lock.js` blob 为 `d8667138e032c5d848e7b8321d9823cb27025831`，`atomic-file.js` 为 `eab574a669d5e8c574264ef5e4492280ff006d2b`。旧调度报告中的 `7b67f89` 是另一轮，不替代此处证明。L0、账本、引擎和插件均从这个隔离组合运行；召回修订只触及角色包。

| 实际命令（仓库根） | 实测 |
| --- | --- |
| `(cd packages/character-core && node --test --test-reporter=tap)` | 55/55 |
| `node --test --test-reporter=tap packages/l0-conversation/test/*.test.js` | 7/7 |
| `node --test --test-reporter=tap packages/memory-engine/test/*.test.js` | 58/58 |
| `node --test --test-reporter=tap packages/dsh-memory/test/*.test.mjs` | 419/419，插件测试不是实装宿主 |
| `node --test --test-reporter=tap packages/provider-git-ledger/test/*.test.js` | 96/97，唯一失败为真实 provider SDK 缺失；按仓库锁文件重试安装仍遭 HTTP 403 |

[精确组合来源](evidence/v1-release-audit/provenance.json) · [S3 回归 TAP](evidence/v1-release-audit/character-core-audited.tap) · [汉字定向结果](evidence/v1-release-audit/han-recall-audited.tap) · [L0](evidence/v1-release-audit/l0-conversation.tap) · [引擎](evidence/v1-release-audit/memory-engine.tap) · [插件](evidence/v1-release-audit/dsh-memory.tap) · [账本](evidence/v1-release-audit/provider-git-ledger.tap)。路径已规范化，测试结果未改。

## 核心验收

| 能力 | 状态 | 范围 |
| --- | --- | --- |
| 单一 S3 权威、跨进程持久化、冷启动、并发、日记恢复 | TESTED | Linux 合成数据、真实文件和 OS 进程，不是生产宿主 |
| 授权只读活动、暂停与取消、真实回执 | TESTED | 合成体验内；实际读取内置文件，非外部工具 |
| 撤回完成后暖角色下一轮实际 HTTP 不带已撤回内容 | TESTED | Linux 真实回环，模型响应为夹具 |
| 编译后到实际发送前的撤回、最终出站、可信来源 | BLOCKED | 真实 Linux/DSH 待验证，不用夹具冒充 |
| 真实 DSH 安装、角色交互与实际跨模型体验 | BLOCKED | 当前网络/隔离条件无法运行受信发行包；真实提供方也未获启用授权 |
| Windows/Electron、目标包与实际文件共享 | UNVERIFIED | 平台专项，不替代 Linux 通用回归 |
| CI、正式迁移和发布后回归 | UNVERIFIED | 无远端 CI 结果；未发布，不进行破坏性迁移 |

## 启动与回滚

在仓库根目录用 Node 24.14.1+ 与新建临时目录，参见 [S3 CLI 与配置](../../packages/character-core/README.md)、[纯合成定时活动和日记操作](AI-BRAIN-S3-LINUX-SCHEDULER.md)、[Linux 原生宿主准备](AI-BRAIN-DSH-LINUX.md)。沙盒不需要模型配置，也不得用真实角色目录。没有完成和授权真实宿主之前，不提供生产模型启用步骤。

本轮 main 未修改，无线上回滚动作。若要撤回 Draft 变更，优先在相应候选分支对该提交做审查后的普通 revert，保留原始 S3 权威事件和 Git 账本；不要重置身份或用历史 SQLite 试验库覆盖正式数据。

**发布门槛保持关闭。** 下一步需要获准运行可信 Linux DSH 包的隔离环境，并用实际接收端复核可信来源、最终路由与发出前撤回；真实 SDK 与必要 CI 也须补齐。当前没有需要 Owner 决策的普通工程问题，不能用本报告越过既有授权。
