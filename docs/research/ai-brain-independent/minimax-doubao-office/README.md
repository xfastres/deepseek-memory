# AI Brain 独立研究（第四轮 · 独立研究单元）

本目录是一份**独立完成**的 AI Brain「长期养成型虚拟生命伙伴」研究与方案，不依赖、不参考本轮其他研究者的结论。

## 作者与模型

| 项 | 内容 |
|---|---|
| 作者 | 豆包（Doubao）办公模式 Agent（AI 助手，非人类作者） |
| 底层模型 | MiniMax（minmax） |
| 委托方 | astres（项目 owner） |
| 完成日期 | 2026-12-06 |
| 性质 | 第四轮独立研究单元；未参考本轮其他研究者结论 |

「底层模型」一栏按委托方指定标注。

> **同目录辨析**：本目录中其他带前缀的文件与子目录（`doubao-*`、`step5-*`、`Hunyuan-Hy-*`、`claude-opus-5.5/`）是**其他研究者**的同期成果。本研究**未读取**其内容，本 README 的「独立性边界」一节记录了回避范围。本单元的 6 份交付物为下表「文件索引」中列出的 `01`–`06` 与本 README。

## 独立性边界（实际执行情况）

为保证独立性，本轮**主动回避**了以下仓库内已有材料：

| 未读取的材料 | 原因 |
|---|---|
| `docs/research/council/round4/**`（含 `claude/01-RESEARCH.md`） | 本轮其他研究者的同期成果 |
| `docs/research/council/reports/doubao-*` | 本轮其他研究者的同期成果（提交 `5412dfe`） |
| `docs/research/council/reports/step5-*` | 本轮其他研究者的同期成果（提交 `39ad309`） |
| `docs/research/ai-brain-virtual-life-independent-study-2026-12-06.md`（未跟踪） | 本轮其他研究者的同期成果 |
| `docs/research/council/reports/F-grok-bot.md` | 任务书指定阅读「第三轮四份报告」（A/B/C/D），F 为额外材料，为避免回音室效应未读 |
| `docs/research/brain-companion-research.md`（288 KB） | `legacy-evidence.md` 已审计并判定为同源血统（L18 警告），避免二次污染 |

**已读取**（任务书要求的既有基础）：`main` 实际实现（`memory-engine`、`provider-git-ledger`、`dsh-memory/host`）、第三轮四份报告与 `reviews/`、`experiments/`、`DECISIONS.md`、`FINAL-PLAN.md`、`NEXT-TASK.md`、`MISSION.md`、`BOARD.md`、`docs/design/memory-engine-v3-final.md`。

**未执行**：未修改任何生产代码；未合并 `main`；未新增付费 API；未下载外部模型；未访问本机真实个人记忆目录；未使用真实私人记忆做实验；未上传任何 private 信息；未覆盖任何既有报告。

**提交范围**：本单元的 7 个文件（`README.md` + `01`–`06`）单独提交至 `research/brain-council` 分支；**未** `git add` 其他研究者的未跟踪改动（`.workbuddy/`、`docs/research/council/round4/`）。

## 文件索引

| 文件 | 内容 |
|---|---|
| `01-RESEARCH-REPORT.md` | 独立研究报告：证据基线、对第三轮结论的再审查、仓库能力盘点、A–I 逐项论证 |
| `02-PRODUCT-PLAN.md` | 产品方案：定位、角色生命周期、与普通助手的差异、界面与体验 |
| `03-ARCHITECTURE.md` | 架构设计：双账本、情绪投影、抗性门控、上下文构建、跨模型同步、隐私安全、DSH 集成 |
| `04-MVP-PLAN.md` | MVP 实施计划：可运行垂直切片、任务拆解、验收标准 |
| `05-RISKS-AND-OPEN-QUESTIONS.md` | 风险与未解决问题清单（含「目前无可靠解」项） |
| `06-CHARACTER-LIFE-DEMO.md` | 具体虚拟角色生命周期演示（虚构用户，不含任何真实个人数据） |

## 证据标记约定

- 【实验】同行评议实验结论或自然实验
- 【综述】元分析 / 系统综述 / 权威理论综述
- 【产品】真实产品行为或社区观察
- 【推断】我基于证据的推理，未被直接验证
- 【设计】我的设计主张，不是事实陈述
- 【无解】目前没有可靠解决方案

## 一句话结论

**连续性就是产品本身**；情绪不应是可变数值寄存器，而应是事件账本上的**确定性投影**；人格变化必须由**抗性门控**限制在有历史依据的范围内；角色对「自我」有自主权，对「他人事实」只有举证权。
