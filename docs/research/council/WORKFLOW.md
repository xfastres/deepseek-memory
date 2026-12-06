# 从研究到交付：用户操作手册

## 0. 同步并准备（一次）
在干净的本地工作树执行 `git fetch origin`；首次 `git switch --track origin/research/brain-council`，已有分支则 `git switch research/brain-council` 后 `git pull --ff-only`。若有未提交改动或其他 Agent 正在工作，不强行切分支；使用独立 worktree。打开 docs/research/council/index.html（静态本地网页）。本分支 PR 尚需用户决定是否合并。研究基线使用协调者实际记录的 main SHA，研究分支只用于交接，不能把研究文档当生产实现。
在反重力打开该项目，选择 Gemini 4 Neon 或可用主控模型，新会话粘贴 PROMPTS.md 的 0。它只核对基线/权限/预算，不先设计。启动阶段不要求所有外部工具都接通。

## 1. 同题并行（四次启动）
- A：Cursor → Claude Fable 5.2 High（若可用）；否则 Opus 5.5 High 或 Sonnet 5.5 High → 新会话粘贴 PROMPTS.md 的 1A → reports/A-claude.md。
- B：Gemini 独立会话 / Antigravity 新会话 → Gemini 4 Neon（高推理）；若只能使用 Gemini Deep Research，也可 → 新会话粘贴 PROMPTS.md 的 1B → reports/B-gemini.md。
- C：Trae → DeepSeek V4 Pro；不可用时选 GLM 5.4 → 新会话粘贴 PROMPTS.md 的 1C → reports/C-deepseek.md。
- D：豆包工作任务 Agent → Kimi K3.1 Pro；不可用时选 Qwen 4 Max → 新会话粘贴 PROMPTS.md 的 1D → reports/D-kimi.md。
四个模型接收完全相同的研究要求，区别只在编号和输出文件。不要让它们互相看见未完成提案；优先独立 worktree/快照，若用同一目录则只是一条约定，非安全隔离。独立提案完成后再公开。不能访问工作区的会话使用公共 GitHub 源码链接和 MISSION/BOARD/提示词，返回完整 Markdown，由反重力导入指定路径；无需复制全部对话。模型可用性以当前模型菜单为准，缺失时用备选并记录。
用户只发这四次指令，不参与过程讨论。研究员主动选择方法；本阶段禁止读取旧报告，且全程禁止研究员使用真实用户数据及修改生产代码。

## 2. 公开与反方挑战

独立提案冻结并记录快照 SHA 后，由总协调引入原 Gemini 的两份研究报告（docs/research/dsh-memory-v3-research.md 与 docs/research/brain-companion-research.md）作为补充证据库，而非第三轮标准答案。逐项核查涉及决策的原始论文、开源源码、版本和实验条件，区分有效证据、候选机制、未验证主张及错误引用；优先补足新提案遗漏、挑战假设和设计对照实验。报告内重复出现的观点不算独立证据；旧报告结论不得未经验证直接进入定版。其他历史研究报告仍不纳入本轮输入。

无需用户重新上传两份报告：它们已在仓库 docs/research/ 下，由反重力在冻结提案后直接读取。
确认四份报告（或至少 3 个独立完整候选；缺失记录），由反重力冻结提案快照，写 BOARD.md，启动 PROMPTS.md 的 3–4。它会内部安排实际可调用子 Agent 独立挑战各方案。如果你希望原外部模型也直接挑战，且反重力不能调用它们，就分别在已完成的原会话发任务 2，一次为限，然后返回反重力继续。不要重复两套完整辩论。保留分歧，不追求一致。

## 3. 竞争实验和定版
反重力自动推进：选择 1–3 项关键争议，先冻结统一评测协议、简单基线、候选和预算，运行最小对照实验；安全硬门不过直接淘汰。不能运行的标未验证，选择保守可逆方案或延后。使用已配置 MCP 让本地 Codex 进行只读独立终审；若无法调用，手动把任务 4a 发给 Codex 并将结果导入 reviews/，再让反重力收敛。最终产物 DECISIONS.md、FINAL-PLAN.md、NEXT-TASK.md。研究总协调停止条件：一次挑战、一次实验批次、一次关键修订；剩余重大风险 BLOCKED/延后，不无限讨论。

## 4. 用户一次性确认
你阅读反重力的结论、关键证据、成本/隐私/范围及需要你拍板的问题。只在你同意时发送任务 4b（必要时具体写明批准与拒绝项）；不同意则要求针对该问题修订，不重新跑全部研究。反重力记录审批版本 SHA，生成第一份任务指令。
没有实际数据或无法核验的内容不能称作最优；允许分期交付及后续实测改进。

## 5. 实现与审查循环
先试 Cursor Composer Fast（如可用）或 Sonnet 5.5 普通推理；若未通过验收或返工慢再试 Trae DeepSeek V4 Pro / MiniMax M4 / GLM 5.4。详见 MODEL-TRIAL.md；不因模型宣称速度就保证质量。选择一个任务一个实现者，在独立 worktree/分支粘贴任务 5。完成后复制分支名、SHA 或 PR 给反重力，粘贴任务 6。PASS 按授权合并并生成下一任务；CHANGES_REQUIRED 把修复指令发原 Agent（任务 6a），再复审；BLOCKED 补缺口。
只有反重力有实际调用其他 Agent 的授权接口时才能自动派发，否则你手动转发简短启动指令。共享工作区不会自动控制其他平台。最终每次循环只需两个主要指令：编码、审查；无需搬运完整内容。