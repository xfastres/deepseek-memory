# Agent 启动指令

## A Cursor Agent｜记忆算法与工程基线

模型候选：Claude Sonnet 5.5 High（截图可用）；若有 Composer Fast，先用它做原型

项目：https://github.com/xfastres/deepseek-memory
协作入口：docs/research/council/
先读 MISSION.md、BOARD.md、REPORT-TEMPLATE.md，再读 docs/design/memory-engine-v3-final.md、docs/research/dsh-memory-v3-research.md、docs/research/brain-companion-research.md、01-kimi-research.md、02-minimax-companion.md（后两份也在 docs/research/）。记录实际 git HEAD；现有设计不等于实现。仅使用脱敏/合成样本，禁止上传个人记忆、密钥、生产会话。研究结果采用独立文件，不改他人文件或生产代码；不要提交/合并他人改动。

你负责记忆算法与工程基线。先核对 packages/memory-engine、provider-git-ledger、dsh-memory/host 的实际代码、现有 eval 和 Phase 1 安全验收；区分已实现、设计中、文档过时。比较 FTS5/BM25 + 简单衰减、ACT-R/FSRS、受限图扩散三种路线，使用同一份合成数据、相同检索预算和相同主模型（若需要）验证中文换说法、时间冲突、纠正、跨模型延续、无关查询及原文细节。允许在 experiments/A/ 新增独立脚本，不碰生产代码。报告召回准确率、误召回、延迟、token、失败案例、推荐与弃用理由；未运行的实验标为未执行。

输出：docs/research/council/reports/A-memory.md。使用模板；标明证据、实际验证、未验证、建议和剩余风险。若无文件权限，输出完整 Markdown 供用户或总协调导入。

---
## B Trae Agent（可访问同一工作区）｜安全与宿主架构挑战

模型候选：DeepSeek V4 Pro；备选 MiniMax M4；若该平台无此模型，选实际可用的 Pro 档

项目：https://github.com/xfastres/deepseek-memory
协作入口：docs/research/council/
先读 MISSION.md、BOARD.md、REPORT-TEMPLATE.md，再读 docs/design/memory-engine-v3-final.md、docs/research/dsh-memory-v3-research.md、docs/research/brain-companion-research.md、01-kimi-research.md、02-minimax-companion.md（后两份也在 docs/research/）。记录实际 git HEAD；现有设计不等于实现。仅使用脱敏/合成样本，禁止上传个人记忆、密钥、生产会话。研究结果采用独立文件，不改他人文件或生产代码；不要提交/合并他人改动。

你负责独立挑战架构与安全。阅读真实 Host、TurnContext、Write Gate、inference-guard、ledger、schema 与测试，检查 v3 定稿和两份调研是否符合实机宿主契约。重点评估工作区与渠道隔离、private 永不入模、active-model/local-only 切换和 fallback、来源可信度、提示注入、并发与原子迁移、撤回/删除及备份。为每个问题列文件位置、触发场景、影响、最小修复与可运行对抗测试；仅在 experiments/B/ 写验证，不改生产代码。禁止发送真实私人数据、打开生产账本或绕过已批准策略。

输出：docs/research/council/reports/B-security.md。使用模板；标明证据、实际验证、未验证、建议和剩余风险。若无文件权限，输出完整 Markdown 供用户或总协调导入。

---
## C 豆包工作任务 Agent（若不能读写本地则手动导入结果）｜拟人体验、情绪与主动行为

模型候选：Qwen 4 Max；备选 Kimi K3.1 Pro

项目：https://github.com/xfastres/deepseek-memory
协作入口：docs/research/council/
先读 MISSION.md、BOARD.md、REPORT-TEMPLATE.md，再读 docs/design/memory-engine-v3-final.md、docs/research/dsh-memory-v3-research.md、docs/research/brain-companion-research.md、01-kimi-research.md、02-minimax-companion.md（后两份也在 docs/research/）。记录实际 git HEAD；现有设计不等于实现。仅使用脱敏/合成样本，禁止上传个人记忆、密钥、生产会话。研究结果采用独立文件，不改他人文件或生产代码；不要提交/合并他人改动。

你负责从用户体验和可验证机制出发，独立挑战 brain-companion-research.md、01-kimi-research.md、02-minimax-companion.md。比较无心境基线和有界情绪状态机，检查半衰期公式与闭环定义，明确真实事件与虚构生活的区别、主动提醒与主动分享的触发依据、安静时段和撤销、表情包选择与重复抑制、工作模式不串场。设计一套可回放的正常/边界/对抗场景，明确自然度、提醒精确率、误发、额外调用及失败指标。不得引入冷落惩罚、诱导依赖或伪造真实经历。若提出新机制，给出证据和最小实现，不堆功能。

输出：docs/research/council/reports/C-companion.md。使用模板；标明证据、实际验证、未验证、建议和剩余风险。若无文件权限，输出完整 Markdown 供用户或总协调导入。

---
## D Google Gemini（独立研究会话，可选）｜证据核验与反例

模型候选：实际可用的 Gemini 高推理/深度研究

项目：https://github.com/xfastres/deepseek-memory
协作入口：docs/research/council/
先读 MISSION.md、BOARD.md、REPORT-TEMPLATE.md，再读 docs/design/memory-engine-v3-final.md、docs/research/dsh-memory-v3-research.md、docs/research/brain-companion-research.md、01-kimi-research.md、02-minimax-companion.md（后两份也在 docs/research/）。记录实际 git HEAD；现有设计不等于实现。仅使用脱敏/合成样本，禁止上传个人记忆、密钥、生产会话。研究结果采用独立文件，不改他人文件或生产代码；不要提交/合并他人改动。

你负责独立核验两份研究报告中会直接影响设计的论文、仓库、宿主接口和实验数据。优先验证 ACT-R/FSRS 是否适用于 Agent 记忆、记忆税、图扩散收益、情绪状态机、主动提醒误报、缓存与隐私攻击。每项标记原始来源 URL、发表/版本、是否直接支持结论、适用边界、反例；无法访问标未核验，不把报告自引当独立证据。只提交影响决策的证据与缺口，不写第三份百科式报告。

输出：docs/research/council/reports/D-evidence.md。使用模板；标明证据、实际验证、未验证、建议和剩余风险。若无文件权限，输出完整 Markdown 供用户或总协调导入。

---
## E Antigravity（反重力）主控 + 本地 Codex MCP｜收敛、定版、实施

模型候选：Gemini 4 Neon（如可用）；复杂争议用 Claude/GPT 高推理；Codex GPT-6.2 Sol 仅关键终审

项目：https://github.com/xfastres/deepseek-memory
协作入口：docs/research/council/
先读 MISSION.md、BOARD.md、REPORT-TEMPLATE.md，再读 docs/design/memory-engine-v3-final.md、docs/research/dsh-memory-v3-research.md、docs/research/brain-companion-research.md、01-kimi-research.md、02-minimax-companion.md（后两份也在 docs/research/）。记录实际 git HEAD；现有设计不等于实现。仅使用脱敏/合成样本，禁止上传个人记忆、密钥、生产会话。研究结果采用独立文件，不改他人文件或生产代码；不要提交/合并他人改动。

你是唯一总协调与实施负责人。先同步所有研究文件与基线，检查 A/B/C 及可选 D，缺失标注而非伪造。组织一轮跨提案审查：每个反驳必须引用代码、来源或实验；只对影响架构的争议做最小实验，不以投票决定。通过已配置的本地 Codex MCP 发起只读独立终审，先验证工具可用及工作目录正确，要求审查证据、隐私边界、宿主兼容、可执行性、测试覆盖；失败则记录并等待用户提供离线审查，不假装签核。更新 BOARD.md、DECISIONS.md、FINAL-PLAN.md，列实施顺序、文件、接口、验收、回滚、拒绝方案和待批准的产品级决策。提交用户审核；批准后由你负责实施调度，低风险切片交给快速模型，核心写入/隐私/迁移由强模型审查。每切片运行实际测试，失败修复或回滚；不得将研究阶段的未批准设计直接写入生产代码。

输出：docs/research/council/FINAL-PLAN.md。使用模板；标明证据、实际验证、未验证、建议和剩余风险。若无文件权限，输出完整 Markdown 供用户或总协调导入。
