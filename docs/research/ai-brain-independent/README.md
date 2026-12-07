# AI Brain 第四轮研究归档

> 研究轮次：第四轮——长期养成型虚拟生命伙伴  
> 整理模型：OpenAI GPT-6.2  
> 整理日期：2026-12-06  
> 当前状态：八组原始研究与整合已归档；Antigravity Final/GPT-6.2 审查见 PR #9；GPT-6.2 实施候选见 PR #10；产品使命与独立审查见 PR #11。上述 PR 均未合并，不代表生产实施已获批准  
> 生产代码：本轮未修改

本目录按独立交付批次归档：每个 Agent 一份子目录，研究报告、配套方案、原型及实验结果放在同一目录内。跨 Agent 整合成果独立放在 integration/。原始研究内容不改写。第三轮历史研究仍位于 ../council/。

## 当前产品使命基线（独立审查中）

当前 AI Brain 的产品使命与最新产品方向草案已单独整理在 [docs/product/](../../product/)：

- [AI-BRAIN-MISSION.md](../../product/AI-BRAIN-MISSION.md)：跨对话、跨时间、跨模型持续存在，并逐步自主成长的 AI 角色。
- [AI-BRAIN-PRODUCT-DIRECTION.md](../../product/AI-BRAIN-PRODUCT-DIRECTION.md)：角色连续性、自主能力阶梯、每日角色日记、概念架构、V1/V2/V3 和验收场景。

这两份文档是产品使命与产品方向基线；独立审查记录见 [AI-BRAIN-INDEPENDENT-REVIEW.md](../../product/AI-BRAIN-INDEPENDENT-REVIEW.md)。PR #9 和 PR #10 的 Antigravity Final、GPT-6.2 审查及实施候选分别保留在独立 PR 分支中，尚未合并到 main： [PR #9](https://github.com/xfastres/deepseek-memory/pull/9)、[PR #10](https://github.com/xfastres/deepseek-memory/pull/10)。产品文档不自动批准这些研究中的任何技术决策或生产实施。

## 1. 本轮八组独立研究

| 研究单元 | 研究者 / 模型标注 | 原始交付入口 | 说明 |
|---|---|---|---|
| GPT-6.2 | OpenAI GPT-6.2 | [GPT-6.2-independent-research.md](./gpt-6.2/GPT-6.2-independent-research.md) | 独立研究、产品与架构建议 |
| Grok | Grok Bot / Moss | [F-grok-bot.md](./grok-bot/F-grok-bot.md) | 独立研究、产品、架构、MVP 与角色演示 |
| MiniMax / Doubao Office | Doubao 办公模式 Agent；底层模型标注 MiniMax | [README.md](./minimax-doubao-office/README.md)、[01 研究](./minimax-doubao-office/01-RESEARCH-REPORT.md)、[02 产品](./minimax-doubao-office/02-PRODUCT-PLAN.md)、[03 架构](./minimax-doubao-office/03-ARCHITECTURE.md)、[04 MVP](./minimax-doubao-office/04-MVP-PLAN.md)、[05 风险](./minimax-doubao-office/05-RISKS-AND-OPEN-QUESTIONS.md)、[06 角色演示](./minimax-doubao-office/06-CHARACTER-LIFE-DEMO.md) | 研究、产品、架构、MVP、风险、角色生命周期演示 |
| Claude | Claude Opus 5.5 | [claude-opus-5.5/README.md](./claude-opus-5.5/README.md) | 五份方案文档及确定性合成实验 |
| DeepSeek | DeepSeek V4.1 Flash | [deepseek-v41-flash/README.md](./deepseek-v41-flash/README.md) | 五份方案文档及角色状态引擎原型 |
| 腾讯混元 | Tencent Hunyuan Hy | [Hunyuan-Hy-independent-REPORT.md](./hunyuan-hy/Hunyuan-Hy-independent-REPORT.md) | 单文件完整研究、产品、架构、MVP 与风险 |
| Doubao MainAgent | Doubao MainAgent | [doubao-REPORT.md](./doubao-mainagent/doubao-REPORT.md) | 主报告及产品、架构、MVP、风险配套文件 |
| Step-5 | Step-5 / TraeCode AI 代理 | [step5-REPORT.md](./step5/step5-REPORT.md) | 主报告及产品、架构、MVP、风险配套文件 |

> 注意：Doubao Office / MiniMax 与 Doubao MainAgent 是两个不同研究交付单元，不能仅凭名称合并作者或模型归属。Step-5 的底层模型在报告中按 Step-5 标注，不推测其真实供应商。

## 2. 本轮整合文件

- [INTEGRATED-RESEARCH-SYNTHESIS.md](./integration/INTEGRATED-RESEARCH-SYNTHESIS.md)：八组研究的共同结论、分歧、推荐架构、MVP、验证与风险裁决。
- [ANTIGRAVITY-HANDOFF.md](./integration/ANTIGRAVITY-HANDOFF.md)：交给 Antigravity 的工程交接任务书，可直接作为执行提示词。

## 3. 原型与实验

### Claude Opus 5.5 合成实验

目录：[claude-opus-5.5/experiments/](./claude-opus-5.5/experiments/)

- 纯本地、确定性、无 LLM、无网络、无真实私人数据。
- 35 项检查中 34 项通过。
- X4.2b 保留一个已知失败：评估器存在 65/35 系统性迎合偏差时，人格漂移仍达到 0.15；朴素方案为 0.434。
- 该结果证明部分引擎不变量可被原型验证，不证明真实 LLM 评估器可靠，也不证明角色表达自然。

### DeepSeek V4.1 Flash 合成原型

目录：[deepseek-v41-flash/prototype/](./deepseek-v41-flash/prototype/)

- 零外部依赖、无真实模型调用、无私人数据。
- 报告的自检结果为 10/10 通过。
- 覆盖情绪因果、衰减、人格门控、撤回、缺席中性、观点独立、隐私过滤和模型适配器状态哈希。
- 这些结果只验证该原型代码中的确定性规则，不代表真实 DSH 或真人长期体验已通过。

## 4. 历史研究与证据

第三轮记忆引擎研究和实验单独保留在 [../council/](../council/)：

- A/B/C/D：第三轮独立提案。
- reviews：R1–R4 反方审查、Codex 终审与历史证据审查。
- experiments：第三轮实验协议、原始脚本和结果。
- DECISIONS / FINAL-PLAN / NEXT-TASK：第三轮记忆插件的历史决策与任务状态。

这些文件是本轮复用和审查的历史依据，不是第四轮 AI Brain 角色产品的已批准实施规格。尤其第三轮 FINAL-PLAN 与 NEXT-TASK 的状态和范围不能直接套用到本轮。

## 5. 证据使用纪律

1. 原始独立报告保持原样，不因整合结论而回写。
2. 合成模拟、规则引擎测试、LLM 真实调用实验、真人纵向体验必须分开标注。
3. 心理学理论只能提供机制启发，不能证明 AI 具有主观感受。
4. 参数阈值、情绪半衰期、人格变化预算均是待校准的工程参数，不是科学常数。
5. 本轮所有研究均未使用真实私人记忆；不得将合成样例当成用户事实。
6. 本目录中的架构建议不等于生产实现或实施批准。
