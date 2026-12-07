# AI Brain｜PR #11 独立审查记录

> 审查日期：2026-12-07  
> 审查对象：product/ai-brain-mission-and-autonomy  
> 审查基线：b3637302e97e8a3eba375a8dcf582d2d2994e4d3  
> 目标分支：main（a862c0c9c2745dd1cff8048331dcda5bb9afa0e1）  
> 性质：产品/架构文档独立审查与文档修订；不修改生产代码、不合并 PR #9/#10/#11、不批准实施。

## 1. 结论摘要

**产品使命成立，产品方向经本轮修订后具备进入实施方案细化的条件；不等于已经批准生产实施。**

AI Brain 的目标是一个单一、持续存在、可自主成长的 AI 角色。对话窗口只是入口，模型只是可替换的推理/表达提供方。角色身份、共同经历、有效状态、关系、兴趣、目标、日记和行动历史必须由独立于模型和会话的持久系统承载。

本轮发现的 P0/P1 缺口均可依据既有使命和 PR #9/#10 证据直接裁决，已写入产品使命和产品方向文档；没有需要 Owner 在本次文档审查中作出的新增产品决策。

## 2. P0 问题及修正

### P0-01｜首次模型出站前没有明确、完整的隐私门禁

**证据：**
- PR #9 的 GPT-6.2 独立审查 P0-01：turn-end 后识别 private 无法撤销此前主模型出站。
- PR #10 的实施候选 §5.1、§9：要求首次出站前检查当前输入、历史、工具结果、路由和授权；未知分类 fail-closed。
- main 源码：packages/dsh-memory/host/turn-context.js 的 observe() 记录用户轮、来源和记忆操作授权，但不是通用敏感度分类器；packages/dsh-memory/host/inference-guard.js 的守卫以会话污染、模型路由和请求上下文为主要判断，不足以证明任意 private 原始消息已在首次请求前分类。

**影响：** 如果只在异步提取阶段过滤 private，原始内容可能已经发送给云端模型。重试、fallback、compaction、提取和日记生成也可能成为旁路。

**修正：** 在使命与产品方向中增加首次出站前授权要求，覆盖主模型、历史、工具、重试、fallback、压缩、提取、日记和嵌入；private 默认不进入模型请求，local_only 仅走获准本地路径，未知敏感度 fail-closed，禁止静默切换未授权云端模型。

### P0-02｜工作区隔离没有覆盖全局人格和其他派生结果

**证据：**
- PR #9 的 GPT-6.2 独立审查 P0-02：workspace 事件参与 global trait consolidation 会形成跨工作区派生泄漏。
- PR #10 实施候选 §5.3：global 派生只允许 global 证据；工作区事件的派生维持原工作区；跨区提升需要显式用户操作和独立事件。
- PR #10 的 26 项策略探针是合成规则检查，不是生产血缘验证。

**影响：** 即使原始私密文本没有进入另一个工作区，情绪、兴趣、观点、日记或人格变化仍可能成为侧信道。

**修正：** 明确 sensitivity、workspace scope、stale 是独立维度；派生内容继承来源约束；global 只能依赖明确 global 的来源；缺失 workspace 只允许明确 global；模型不能单方面声明依赖范围。

## 3. P1 问题及修正

1. **事件权威性不清晰。** 明确 IdentityRoot + 权威事件记录是历史依据；记忆、状态、兴趣、观点、关系、目标和日记均为可重建派生视图。存储介质不提前冻结。
2. **自主性容易退化为定时 Agent。** 增加“观察→兴趣/目标形成→自主选择→权限检查→执行→宿主回执→反思/日记”的闭环。定时器只是唤醒机制。
3. **V1 缺少真实自主行动验收。** V1 要完成至少一个预授权、低风险、真实执行且有宿主回执的活动；M1b mock 仅是内核验证，不算产品自主能力。
4. **DSH 后台运行时能力未验证。** 当前插件有会话钩子、模型调用守卫和上下文注入，但没有已验证的 Character Core、日记或持久离线任务运行时。加入 M2-Pre 探针；若宿主不满足，需要独立 worker/服务适配器。
5. **日记的主观“小心思”可能被误读为真实后台意识流。** 保留角色第一人称和文学表达，同时明确其为日记生成时基于真实来源的主观回顾；日记不证明持续意识或未执行活动。
6. **人格成长存在自我确认和评估器偏差风险。** 自我引文只能证明曾表达；稳定人格需要跨时间、跨情境、去重的行为证据。真实模型校准前，稳定人格自动巩固保持关闭，但候选证据可继续积累。
7. **版本编号混淆。** 区分产品 V1/V2/V3、工程 M1/M2/M3/M4 和实验 A0/A1/A2/A3；自主能力层级改为 L0–L5。

## 4. 八组研究与实验的使用边界

已检查第四轮八组研究入口及主要执行摘要：Claude Opus 5.5、DeepSeek V4.1 Flash、Grok、MiniMax/Doubao Office、Doubao MainAgent、Step-5、Tencent Hunyuan Hy、GPT-6.2。MiniMax/Doubao Office 与 Doubao MainAgent 是两个独立研究单元。

证据结论：
- Claude 原型 34/35，保留评估器系统偏差失败；DeepSeek 原型报告 10/10。两者均为无真实 LLM/私人数据的合成原型。
- PR #9 Antigravity 实验归档 37/37，只证明封存原型中的指定检查通过；PR #9 GPT 审查未在 Windows/Node 环境复跑。
- PR #10 策略探针 26/26 是合成 JavaScript 契约示例；存储探针 10/10 运行于 Linux/Python，进程终止测试不等于断电恢复，也不等于 Windows/Node/DSH 验收。
- 没有证据证明真实模型评估器不会系统性迎合、跨模型角色表达能被真人稳定识别，或合成数月模拟等价于真人纵向体验。
- 不因多 Agent 共识、测试项数量或报告篇幅将设计推断升级为验证事实。

## 5. DSH 当前代码事实

基于 PR #11 基线 main 的只读源码检查：

- packages/dsh-memory/index.js:431-438 创建共享 inferenceGuard 和 turnContextRegistry。
- packages/dsh-memory/index.js:536-538 安装现有模型调用守卫。
- packages/dsh-memory/index.js:541-560 注册 systemPrompt section/context。
- packages/dsh-memory/index.js:655-697 监听 pre-step、turn-stopping、status、disposed 和 session turn/end。
- packages/dsh-memory/host/turn-context.js:102-130 观察用户轮和来源；不是通用敏感度分类器。
- packages/dsh-memory/host/inference-guard.js:170-197,284-318 对现有模型请求做会话/路由/上下文守卫；不足以证明所有 private 原始输入在首次请求前已识别。
- packages/dsh-memory/host/runtime-store.js 的说明和实现聚焦候选队列与注入日志，不是 Character Journal 或离线自主任务系统。

以上是代码检查事实，不代表 DSH 宿主外部能力已经穷尽。后台 worker、持久唤醒、真实出站完整请求和模型路由必须在目标宿主环境实测。

## 6. 未签批的 Owner 决策门

PR #10 记录以下决策仍需 Owner 在对应阶段授权；本次 PR #11 审查不代签，也不要求现在一并决定：

- OD-1：个人自用、邀请真人试点、公开服务的发布边界。
- OD-2：外部模型提供方白名单、费用/调用硬顶和异步滞后。
- OD-3：身份改名、重置、备份导入与分叉。
- OD-4：逻辑撤回、物理擦除、备份和导出副本的留存/删除规则。
- OD-5：修改现有 dsh-memory、memory-engine、provider-git-ledger 生产包以完成 S0/DSH 集成的授权。
- OD-6：真实模型校准预算、端点、人工标注和真人试点协议。

这些是未来工程/发布闸门，不是普通技术细节；对应工作开始前再提交具体决策，不得从 PR 文档提交推断已获批准。

## 7. 最终裁决

| 维度 | 裁决 |
|---|---|
| 项目使命 | 成立：持续存在的单一角色，而非记忆插件或临时人设 |
| 产品方向 | 经修订后完整：连续性、日记、自主生命周期、模型替换和用户控制互相一致 |
| 核心架构 | 有条件可行：事件权威记录 + 可重建投影 + 持久自主运行时 + 统一 Host Policy Bridge |
| 过度设计 | 原方案概念模块偏多；已收敛为五个逻辑组件，不要求微服务或多 Agent |
| 生产准入 | 未批准；仍需 M1/M2 目标环境验证及 OD 授权 |
| Owner 决策 | 本次文档审查无新增决策；OD-1 至 OD-6 保留为未来授权门 |

本轮只修改文档。PR #9、PR #10、main 和生产代码均未修改；PR #11 不合并，实施不启动。

## 8. 相关材料

- [PR #9：Antigravity Final 与 GPT-6.2 独立审查](https://github.com/xfastres/deepseek-memory/pull/9)
- [PR #10：GPT-6.2 实施候选与独立探针](https://github.com/xfastres/deepseek-memory/pull/10)
- [PR #11：AI Brain 使命与产品方向](https://github.com/xfastres/deepseek-memory/pull/11)
- [第四轮八组研究索引](../research/ai-brain-independent/README.md)
- [GPT-6.2 整合研究](../research/ai-brain-independent/integration/INTEGRATED-RESEARCH-SYNTHESIS.md)
- [Antigravity 交接方案](../research/ai-brain-independent/integration/ANTIGRAVITY-HANDOFF.md)
