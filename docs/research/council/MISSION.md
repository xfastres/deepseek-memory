# AI Brain 联合研发 · 独立研究轮次 2

目标：基于 DSH 研发模型无关的个人 AI 伙伴，支持可靠长期记忆、联想、巩固/淡忘、纠正、跨模型连续性、模拟心境、主动提醒与分享、自然文本与表情包、自我生活、多渠道。功能仿生不意味着真实意识。

## 研究输入重置（产品负责人明确要求）
旧研究报告全部保留归档但本轮禁止作为研究输入：dsh-memory-v3-research.md、brain-companion-research.md、01-kimi-research.md、02-minimax-companion.md、旧调研 DOCX。不得阅读、引用、复述其结论，避免锚定。使用独立原始资料和真实代码/测试。既有正式 v3 决策仅用于约束核对，不作为不可质疑的技术解法。基线 main 初始 SHA 209bcca621746496ca49baa60f6fe5a2b417063e；每组记录实际 HEAD。

## 已批准约束
参见 [v3 定稿](../../design/memory-engine-v3-final.md) 的产品和 B3 边界：本地记忆与知识库、零额外 Key、单主模型、SQLite FTS5 基线、极简前台、Git Ledger 单一事实源、安全硬门、.dshmem 迁移。默认 active-model 且 private 不入模；local-only 的远程/未知模型及受污染上下文必须按既有规则阻断。仅用户能批准变更这些产品级约束、真实数据外传、额外成本、不可逆迁移或对外自动发送。

## 四步流程
1. A/B/C/D 并行独立研究，各写 reports/<组>.md；不读彼此未完成的报告。实验仅 experiments/<组>/，不改生产代码。无法访问共享工作区时由用户或 E 导入 Markdown。
2. E（反重力）统一收集、组织一轮内部讨论，必要时一次补充实验，调用 Codex MCP 做独立终审；写 DECISIONS.md、FINAL-PLAN.md、NEXT-TASK.md。待用户一次性批准范围与重要决策。
3. 快速实现 Agent（Cursor 或 Trae，实测选择）只按 NEXT-TASK.md 编码，在隔离分支/worktree 交付补丁、提交 SHA 与测试证据。
4. E 独立审查真实 diff 和验收，必要时调用 Codex。PASS 按授权合并并发下一任务；CHANGES_REQUIRED 只退回具体缺陷；BLOCKED 说明缺口。每次只交一个切片，不进行重复架构讨论。

## 协作与安全
公开仓库禁止真实个人记忆、密钥、生产会话和私密路径。多人同工作区禁止 reset/clean/覆盖他人，优先独立 worktree；提交仅 stage 自己文件。共享文件不会自动调度不同平台 Agent；无 MCP 或 CLI 控制接口时需手动启动，尽量仅传任务文件路径与分支 SHA。
