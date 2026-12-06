# 独立研究与交付指令（第 2 轮）

## 研究 A｜类人记忆与认知机制

平台：Gemini 独立研究会话（Google AI Pro）

模型：Gemini 高推理 / Deep Research（实际可用档）

项目：https://github.com/xfastres/deepseek-memory
工作区：docs/research/council/。先读 MISSION.md 与 BOARD.md，并记录实际 Git HEAD。
本轮是独立重新研究：不要阅读、引用或沿用 docs/research/ 中旧的研究报告（包括 dsh-memory-v3-research.md、brain-companion-research.md、01-kimi-research.md、02-minimax-companion.md 和旧调研 DOCX），也不看本轮其他小组尚未公开的提案。已批准的 v3 产品/安全约束仅作为边界；不要把旧设计或 README 当作已实现事实。必要时读真实源码、测试、宿主文档与独立原始来源。
只使用合成/脱敏数据，不访问或上传真实私人记忆、生产会话或凭据。研究阶段不改生产代码，仅写本组报告及隔离实验目录。结论须注明证据、假设和未验证项。

从零研究面向个人 AI 的长期记忆设计。回答：如何选择值得记忆的内容、区分用户事实与模型推断、形成情景/语义/程序性记忆、联想召回、巩固、淡忘、纠正、跨模型延续？检索认知科学、Agent memory 论文与开源实现的原始资料；给出简单基线与最多两个增强候选、可证伪假设、相同 token 预算的评测场景及指标。明确生物学类比不等于工程收益。无需设计情绪或平台接入。若无工作区权限，输出完整 Markdown 并提供可核验来源，交总协调导入。

交付：docs/research/council/reports/A-memory.md。使用 REPORT-TEMPLATE.md；E 使用定版结构。

---
## 研究 B｜系统架构与真实 DSH 集成

平台：Cursor Agent

模型：Claude Sonnet 5.5 High；仅确有难题时用 Claude Fable 5.2 High / Opus 5.5

项目：https://github.com/xfastres/deepseek-memory
工作区：docs/research/council/。先读 MISSION.md 与 BOARD.md，并记录实际 Git HEAD。
本轮是独立重新研究：不要阅读、引用或沿用 docs/research/ 中旧的研究报告（包括 dsh-memory-v3-research.md、brain-companion-research.md、01-kimi-research.md、02-minimax-companion.md 和旧调研 DOCX），也不看本轮其他小组尚未公开的提案。已批准的 v3 产品/安全约束仅作为边界；不要把旧设计或 README 当作已实现事实。必要时读真实源码、测试、宿主文档与独立原始来源。
只使用合成/脱敏数据，不访问或上传真实私人记忆、生产会话或凭据。研究阶段不改生产代码，仅写本组报告及隔离实验目录。结论须注明证据、假设和未验证项。

从源码和宿主真实契约出发，独立设计可演进、模型无关的大脑系统。核对 packages/memory-engine、dsh-memory、provider-git-ledger、l0-conversation 和实际测试；标明实现与目标差距。比较最小可行内核与模块化扩展路线，给出数据流、存储权威、插件生命周期、模型切换、上下文组装、事件/工具契约、故障降级和按切片演进方案。定位具体文件与接口；优先复用已有可靠实现，不默认重写。可写 experiments/B/ 验证原型，不改生产代码。

交付：docs/research/council/reports/B-architecture.md。使用 REPORT-TEMPLATE.md；E 使用定版结构。

---
## 研究 C｜独立安全、成本与可测性挑战

平台：Trae Agent

模型：DeepSeek V4 Pro（截图中可用）；备选 GLM 5.4 / MiniMax M4

项目：https://github.com/xfastres/deepseek-memory
工作区：docs/research/council/。先读 MISSION.md 与 BOARD.md，并记录实际 Git HEAD。
本轮是独立重新研究：不要阅读、引用或沿用 docs/research/ 中旧的研究报告（包括 dsh-memory-v3-research.md、brain-companion-research.md、01-kimi-research.md、02-minimax-companion.md 和旧调研 DOCX），也不看本轮其他小组尚未公开的提案。已批准的 v3 产品/安全约束仅作为边界；不要把旧设计或 README 当作已实现事实。必要时读真实源码、测试、宿主文档与独立原始来源。
只使用合成/脱敏数据，不访问或上传真实私人记忆、生产会话或凭据。研究阶段不改生产代码，仅写本组报告及隔离实验目录。结论须注明证据、假设和未验证项。

从零做工程威胁建模与质量方案，不接受其他研究组的设计作为前提。审查实际 TurnContext、Write Gate、inference-guard、ledger/schema、检索与测试。验证私密信息跨模型/工作区/群聊泄露、注入、身份冒充、来源错误、撤回、并发、迁移、网络重试和 fallback。定义权限边界、最小风险修复、测试数据、负面用例、性能与 token 预算、成本监测，列出哪些必须实机验证。给出可执行测试命令与实际结果（未运行就标注），仅在 experiments/C/ 新增脚本。不得打开真实个人记忆。

交付：docs/research/council/reports/C-security.md。使用 REPORT-TEMPLATE.md；E 使用定版结构。

---
## 研究 D｜拟人交互、情绪与主动行为

平台：豆包工作任务 Agent

模型：Qwen 4 Max；备选 Kimi K3.1 Pro

项目：https://github.com/xfastres/deepseek-memory
工作区：docs/research/council/。先读 MISSION.md 与 BOARD.md，并记录实际 Git HEAD。
本轮是独立重新研究：不要阅读、引用或沿用 docs/research/ 中旧的研究报告（包括 dsh-memory-v3-research.md、brain-companion-research.md、01-kimi-research.md、02-minimax-companion.md 和旧调研 DOCX），也不看本轮其他小组尚未公开的提案。已批准的 v3 产品/安全约束仅作为边界；不要把旧设计或 README 当作已实现事实。必要时读真实源码、测试、宿主文档与独立原始来源。
只使用合成/脱敏数据，不访问或上传真实私人记忆、生产会话或凭据。研究阶段不改生产代码，仅写本组报告及隔离实验目录。结论须注明证据、假设和未验证项。

从零研究用户真正能感受到的类人 AI 伙伴体验：连续人格与模拟心境、主动提醒、主动分享信息、自然聊天与表情包、工作模式/陪伴模式分离、真实事件支持的自我生活、多渠道行为。比较无状态基线与最小有界状态方案，说明触发/抑制/取消/静默条件及如何证明更自然。主动提醒必须与随机搭话区分；虚构内容不得冒充真实经历；不得通过冷落惩罚、负罪感或情绪依赖促进留存。给出交互轨迹、失败样例、人工评价/回放标准、最小接口、成本与扩展优先级。可查询独立来源，不需要读旧报告。无文件权限则交 Markdown。

交付：docs/research/council/reports/D-companion.md。使用 REPORT-TEMPLATE.md；E 使用定版结构。

---
## 研究 E｜唯一总协调：讨论、裁决、定版

平台：Antigravity（反重力）主控 + 本地 Codex MCP

模型：Gemini 4 Neon（如可用）；难题调用 Claude/GPT 高推理；Codex 6.2 Sol 独立终审

项目：https://github.com/xfastres/deepseek-memory
工作区：docs/research/council/。先读 MISSION.md 与 BOARD.md，并记录实际 Git HEAD。
本轮是独立重新研究：不要阅读、引用或沿用 docs/research/ 中旧的研究报告（包括 dsh-memory-v3-research.md、brain-companion-research.md、01-kimi-research.md、02-minimax-companion.md 和旧调研 DOCX），也不看本轮其他小组尚未公开的提案。已批准的 v3 产品/安全约束仅作为边界；不要把旧设计或 README 当作已实现事实。必要时读真实源码、测试、宿主文档与独立原始来源。
只使用合成/脱敏数据，不访问或上传真实私人记忆、生产会话或凭据。研究阶段不改生产代码，仅写本组报告及隔离实验目录。结论须注明证据、假设和未验证项。

在 A/B/C/D 报告完成并同步后启动。先核对实际 HEAD、文件与证据，缺失或未测必须列出。使用实际可用的多 Agent / swarm 模式，组织一次有分工的内部讨论：架构整合、反方挑战、测试验证；将争议写入 DECISIONS.md，以可复现实验、真实源码、原始来源和用户约束裁决，而非模型投票。仅在影响实施的争议上追加一次最小实验。若本机 Codex MCP 已配置，先验证只读工具调用、工作目录和 HEAD，再让 Codex 6.2 Sol 独立审查关键安全边界与实施可行性；若不可用，输出待审事项，绝不伪造签核。最终写 FINAL-PLAN.md：目标/非目标、已批准约束、架构、关键决策与反例、最小垂直切片、按依赖顺序的任务、具体文件/接口、每项验收与回滚、风险与需用户批准事项。额外写 NEXT-TASK.md，包含第一个低风险可实施切片的完整编码指令。产品级决策由用户批准；批准前不改生产代码。不重新打开旧报告、不追加泛化调研、不要求用户逐项审批。

交付：docs/research/council/FINAL-PLAN.md。使用 REPORT-TEMPLATE.md；E 使用定版结构。

---
## 实施 F｜快速编码

平台：Cursor / Trae（二选一）

模型：Composer Fast（可用时）/ Sonnet / DeepSeek V4 Pro

你是 deepseek-memory 的实现 Agent，不是重新设计架构的研究员。
先确认 Git HEAD、已批准 FINAL-PLAN.md 和 NEXT-TASK.md；若未批准或任务缺失，停止并报告。仅实现 NEXT-TASK.md 指定切片，严格保持权限和隐私边界，不扩大范围，不修改测试以逃避验收。
在独立分支或 worktree 中编码，先写/复用验收测试，运行相关测试与回归，记录真实命令、退出码、失败、修复；未跑的项目明确标注。
完成后提交该分支，写 IMPLEMENTATION.md（可放在本次分支 docs/research/council/）：任务 ID、基线/提交 SHA、改动文件、设计偏差、测试结果、残余风险、回滚方式。不要自动合并 main，不审查自己的实现替代独立审查。将分支和 SHA 交给反重力。

---
## 审查 G｜独立验收

平台：Antigravity + Codex MCP（按风险）

模型：Gemini 4 Neon / 高推理审查

你是反重力的独立审查协调人。读取已批准 FINAL-PLAN.md、NEXT-TASK.md、实现 Agent 的 IMPLEMENTATION.md 与真实 Git diff；核对基线/提交 SHA、范围、功能、安全、回归、性能、可维护性与测试证据。必要时在隔离 worktree 复跑测试；高风险写入/权限/迁移/推理边界调用本地 Codex MCP 独立审查。不要直接重写整个实现。输出 PASS / CHANGES_REQUIRED / BLOCKED，列文件、触发条件、影响、最小修复和验证命令。PASS 才允许按用户授权合并并更新下一切片 NEXT-TASK.md；未获合并授权则创建/保留 PR。CHANGES_REQUIRED 生成一条可直接交还原编码 Agent 的修复指令，复审后再决定；BLOCKED 明确缺少的输入。不把未执行测试记为通过。
