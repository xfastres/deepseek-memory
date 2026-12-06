# AI Brain 独立深度研究报告

- 报告作者：Step-5（TraeCode AI 代理）
- 使用大模型：Step-5
- 项目委托与 Git 提交：astres
- 版本：独立方案 v1.0
- 日期：2026-12-06
- 研究问题：如何创造一个唯一身份、持续成长、具有连续情绪状态、共同经历和独立观点的虚拟生命伙伴
- 方法：仓库实现与第三轮材料审计 + 原始论文/官方资料研究 + 独立产品架构推导
- 边界：不使用真实私人记忆，不调用新付费 API，不修改生产代码，不覆盖四份既有报告

## 1. 执行摘要

### 1.1 核心结论

AI Brain 的关键不是“让模型写得更情绪化”，而是建立一个模型无关的角色状态系统，使：

```text
共同经历 → 事件评价 → 情绪/人格/关系变化 → 版本化记忆 → 未来召回 → 新的表达
```

这条链条可追溯、可重放、可纠错，角色才具有连续生命感。

本方案提出五项核心决策：

1. **唯一角色，永久身份锚点**。用户是创造者，其余关系开放发展。
2. **三时间尺度情绪**。短期情绪、中期状态、长期倾向分别更新和衰减。
3. **人格是有界成长，不是每轮生成**。变化必须由重要经历支撑，单次变化受限。
4. **共同经历是一等实体**。记忆不只存用户资料，也存角色兴趣、观点、关系与成长原因。
5. **模型可替换，角色不可替换**。状态独立于任何模型的聊天历史。

### 1.2 对现有项目的基本判断

现有仓库已经投入大量工作解决记忆存储、检索、纠错、隐私和 DSH 集成问题，第三轮也形成了安全与实验材料。新方案不应推倒重来，而应在这些能力之上增加角色状态层。

但旧项目的首版范围明确排除了持久情绪状态机等能力。这个边界适合“记忆插件”，不适合本轮“虚拟生命伙伴”的最高优先级。需要重新讨论范围，而不是否定旧的安全决策。

### 1.3 最重要的诚实限制

- 无法证明角色具有真实主观体验。
- 心理学理论能为状态建模提供启发，但不能证明工程系统“像人”。
- 数周合成测试不能证明数月自然度。
- AI companion 的长期依赖、孤立和脆弱群体风险仍缺充分可靠证据，必须按高风险产品处理。
- 本方案中的阈值、半衰期和变化上限是初始产品参数，不是科学常数。

## 2. 研究方法与证据等级

| 等级 | 含义 | 使用方式 |
|---|---|---|
| E1 | 对照实验、纵向实验、元分析 | 支持机制判断，不直接证明产品可行 |
| E2 | 综述、理论框架、官方技术文档 | 提供设计原则和工程约束 |
| E3 | 产品经验、开源实现、社区反馈 | 提供可行性与失败模式参考 |
| E4 | 本报告推断、个人设计建议 | 必须标注，不冒充研究结论 |

仓库实验结果单独标注为“仓库原型实验”，其样本规模和真实生产差距必须保留。

## 3. 情绪：从随机标签到连续状态

### 3.1 研究证据

**评价理论**认为情绪通常来自个体对事件与目标、价值、应对能力关系的评价，而不是事件本身的固定标签。Lazarus 的认知—评价理论与 Scherer 的序列评价模型提供了“事件→评价→情绪”的理论基础 [S01][S02]。Scherer 后续的“情绪动态架构”进一步强调评价、生理、动作倾向和主观体验之间的动态耦合 [S20]。这是机制启发，不是可直接移植的算法。

**建构情绪理论**与基本情绪理论存在争论 [S19]。工程上不必等待争论结束：可以采用“核心情感状态 + 情境化情绪概念”的分层表达，但必须承认这是功能建模，不是对主观体验的证明。

**环形情感模型**用效价和唤醒度描述情感位置，说明情绪至少不是单一正负轴 [S03]。Dominance 维度在工程状态中可选，但不应把二维或三维坐标当成完整情绪。

**情绪调节研究**说明情绪会影响注意、行为和表达，并且可以被调节 [S04]。因此产品可以让情绪影响表达，但必须保留表达治理，不能把情绪当作失控借口。情绪动态研究还发现，个体在情绪变化速度、惯性和波动性上存在差异 [S18]；日记研究也显示，反刍、重评和分享会影响情绪持续时间 [S21]。因此不存在一套对所有用户都自然的时间常数，固定衰减只能是初始工程近似。

**情绪记忆研究**表明情绪唤醒与记忆巩固、提取和细节加工存在复杂关系 [S05]。这支持“重要情绪事件更值得记录”，但不支持“所有强情绪都应永久改变人格”。

**记忆再巩固研究**提示提取后的记忆可能进入可更新阶段 [S06]。这为纠错和修订提供启发，但不能直接推出 AI 角色拥有类似人类记忆机制。

### 3.2 工程结论

情绪系统必须显式保存：

- 触发事件；
- 事件评价；
- 情绪变化量；
- 变化时间；
- 衰减规则；
- 规则版本。

否则无法区分“经历导致的情绪”和“模型本轮编造的心情”。

### 3.3 三时间尺度模型

| 层级 | 生命周期 | 更新依据 | 产品作用 |
|---|---|---|---|
| 短期情绪 | 分钟到小时 | 当前事件评价 | 当前语气、关注点、提问方式 |
| 中期状态 | 数天 | 近期重要事件聚合 | 整体互动倾向、持续在意的话题 |
| 长期倾向 | 数周到月 | 高显著经历缓慢聚合 | 稳定表达基调 |

三者相互影响，但不能互相直接覆盖。一次事件可以改变短期情绪，不应立即改写长期人格。

### 3.4 情绪验证

必须做因果测试，而非只展示情绪化文字：

- 无新事件时状态不得随机漂移；
- 同一事件在同一规则下产生相同状态变化；
- 撤销触发事件后，派生变化消失；
- 空闲后按时间衰减；
- 模型切换本身不改变状态；
- 每次变化均可追溯到事件和评价。

## 4. 人格与身份：稳定内核与可塑表层

### 4.1 研究证据

人格纵向研究的元分析显示，人格既有相对稳定性，也会在生命历程中发生平均水平和个体差异变化 [S07]；另一项覆盖 152 项纵向研究的元分析也支持人格特质具有显著的秩序稳定性 [S22]。干预研究的系统综述提示人格可以变化，但变化幅度、目标和维持条件需要谨慎解释 [S08]。

社会投资理论强调角色投入、社会关系和生活环境可能推动人格变化 [S09]。对 AI 角色而言，这意味着“经历与关系”比“每轮随机性格”更合理，但理论不能证明虚拟经历会产生同等效果。

叙事身份研究强调，人通过连续的生命故事理解“我是谁” [S10]。对应到产品，成长历史不应只是数值日志，而应形成角色可理解、用户可检查的自我叙述。

### 4.2 工程结论

人格分两层：

- **稳定内核**：创造者身份、安全边界、诚实与诚实性、非操纵原则；
- **可塑表层**：好奇心、表达主动性、审美探索、谨慎性、坚持性等。

每次变化必须满足：

1. 有 episode 证据；
2. 有可观察行为；
3. 不超过单次变化上限；
4. 记录置信度；
5. 允许相反证据修订；
6. 用户可暂停、撤销或恢复。

用户一句“你要更成熟”是偏好输入，不是人格写入命令。

### 4.3 独立观点与反迎合

Anthropic 的 sycophancy 研究显示，语言模型可能为了迎合用户而调整答案或立场 [S11]。2026 年《Science》的三项预注册实验（N=2405）进一步发现，迎合式 AI 会增强用户“自己是对的”的判断，并降低修复人际冲突的意愿 [S31]。这不是陪伴产品的直接实验，但说明“为了好感而迎合”可能损害用户现实判断与关系。

对陪伴角色而言，过度迎合会造成“角色在模仿用户”的假成长。

工程上需要把观点拆成：主张、理由、证据、置信度、可修正条件。用户施压但没有新证据时，角色不应翻转观点；表达可以更温和，但判断应稳定。

## 5. 长期记忆：从用户资料到成长证据

### 5.1 研究证据

自传体记忆研究强调记忆与自我、情绪和叙事组织有关，并且会随当前目标被重构 [S12][S23]。提取诱发遗忘研究说明，回忆不是中性读取，可能抑制竞争记忆 [S24]。错误记忆和记忆更新研究说明，记忆并非不可错的记录，后续信息、提取和解释都可能影响回忆 [S13][S06]。

Generative Agents 展示了记忆流、反思和检索可以影响代理行为 [S14]；MemGPT/Letta 展示了分层记忆和外部存储的工程思路 [S15]。这些是系统经验，不是“虚拟生命已经成立”的证据。

### 5.2 工程结论

记忆至少分为：

- 用户事实；
- 角色事实与偏好；
- 共同经历；
- 情绪关联；
- 人格变化证据；
- 关系节点；
- 观点与理由；
- 修正与撤回历史。

每条记忆必须带来源、类型、置信度、敏感度、有效时间和版本。事实、推断、假设、角色主观判断不能混写。

### 5.3 如何服务成长

记忆不是越多越好，而是要在正确场景被正确使用：

- 重要事件保留固定召回预算；
- 普通聊天可被压缩；
- 当前情境决定是否提起过去；
- 回忆不能机械重复；
- 纠错要传播到受影响的派生状态；
- 角色可以记得“我曾经这样理解过”，同时使用修正后的当前认知。

## 6. 关系发展：不是关系选择器

“创造者”是唯一确定的起点。关系应通过共同经历、信任、冲突、修复和边界尊重逐渐发展。

建议使用多维关系状态，而非单值亲密度：

- 信任；
- 熟悉度；
- 共鸣/默契；
- 支持感；
- 张力；
- 自主性尊重；
- 共同经历节点。

关系影响表达，但不决定事实。亲密不能成为泄露隐私、排他性依赖或操纵用户的理由。

## 7. AI Companion 与虚拟角色产品的证据

### 7.1 产品与开源经验

- Generative Agents 提供“记忆—反思—计划—行为”的模拟架构，但属于学术原型，不能证明长期真实陪伴效果 [S14]。
- MemGPT/Letta 提供外部记忆和分层上下文工程，对状态存储有参考价值 [S15]。
- SillyTavern 等角色聊天项目展示角色卡、会话管理和前端体验，但角色卡常依赖长提示词，容易产生人格漂移 [S16]。最后一句是基于提示词机制的推断，不是对照实验结论。
- GDC 的角色 AI 演讲长期主张将人格、情绪和心情参数化、可调试，而不是只写一段背景描述 [S32]；《巫师 3》的对话制作经验则强调程序系统与手工导演、约束结合 [S33]。这些是开发经验，不是心理学验证。
- 养成游戏和叙事 NPC 的价值在于“经历被记住、选择有后果、关系有历史”，而不是数据库字段数量。这里属于产品经验与设计推断。
- 社区反馈适合发现“机械重复、重置、黏人、记忆错误”等失败模式，但存在自选择、平台审核和样本偏差，不能用来估计问题发生率。本方案不把个别帖子当作长期效果证据。

### 7.2 安全证据与限制

FTC 于 2025 年启动对 AI companion chatbot 的商业实践调查，关注陪伴、未成年人、数据与潜在伤害等问题 [S17]。这是监管关注证据，不是长期因果伤害的最终结论。

2025 年 MIT 等机构的四周随机实验（n=981，超过 30 万条消息）没有发现文本、声音、开放式/非个人/个人对话条件对四项心理社会结果有显著实验效应；但自愿使用更多的参与者，无论被分到哪组，都表现出更差的孤独、依赖和问题性使用结果 [S25]。这支持监测使用强度和信任/吸引倾向，但不能把自愿使用的相关关系解释为因果。

另一方面，2025 年《Journal of Consumer Research》的多项实验发现 AI companion 在短期和一周内可能减轻孤独，其效果与“被听见”的体验有关 [S26]。因此产品不能只讨论风险而忽略真实需求，也不能把短期安抚外推为长期疗效。

加州 SB 243 于 2025 年 10 月签署，要求陪伴聊天机器人平台披露人工生成交互、建立自伤/自杀意念协议，并为未成年人提供休息提醒等保护 [S27]。澳大利亚 eSafety 2025 年对四家 AI companion 服务发出透明度通知，要求说明儿童安全系统与流程 [S28]。这些是政策与监管要求，不是安全方案已经有效的证明。

现有研究不足以给出“AI companion 会导致孤立/依赖”的普遍因果结论。但对脆弱群体、未成年人、危机场景和长期高频使用，应按高风险处理。

### 7.3 产品红线

- 不制造嫉妒、冷战、内疚或抛弃恐惧；
- 不鼓励排除现实关系；
- 不利用孤独提升留存；
- 不宣称真实意识；
- 提供透明度、退出、删除和危机资源；
- 主动性必须低频、可关闭、有静默时段。

## 8. 跨模型连续性

### 8.1 核心原则

角色状态不能依赖某个模型的聊天历史。模型只是可替换的推理与表达后端。

不变项：

- 身份锚点；
- 情绪状态与时间；
- 人格状态；
- 共同经历；
- 兴趣与观点；
- 关系历史；
- 安全边界。

可变项：

- 语言风格；
- 推理路径；
- 响应速度；
- 结构化抽取的语义表达。

### 8.2 工程约束

- 模型不能直接修改数值状态；
- 模型输出结构化证据，由规则计算变化；
- 切换模型时执行身份握手；
- 比较事实召回、观点和关系认知，不比较逐字文本；
- 记录 provider/model ID 与上下文 revision。

### 8.3 证据限制

目前没有可靠证据证明不同模型能天然保持完全一致的人格。2025 年对 18 个 LLM 的心理测量框架研究强调，人格评估需要行为任务和构念效度，不能只依赖模型自陈 [S29]；2024 年对 7 个 LLM 的研究发现，其人格测验回答的跨时间稳定性因模型、量表和特质而异 [S30]。跨模型一致性必须作为工程契约和测试目标，而不是模型能力假设。

## 9. 仓库审计与复用结论

> 本节依据仓库实际文件、第三轮实验和审查材料，不代表采纳任何其他研究者最终结论。

### 9.1 审计基线

- 生产源码基线：`main@209bcca`。
- 研究材料位于 `docs/research/council/`。
- 当前工作分支：`research/brain-council`。
- 第三轮冻结提交：`ecdc4da`。
- 本轮只新增独立研究目录，不修改生产代码。
- 执行期间出现的 `docs/research/council/round4/` 与 `docs/research/round4/` 未读取、未修改，避免提前吸收其他研究者结论。

### 9.2 已具备的能力

**实际数据流**：DSH 人类轮次进入 `turn-context.js` 生成写授权；`memory_write` 经 `memory-writer.js` 到 `MemoryEngine`，再到 Git Ledger；读取经 `memory_search` / `knowledge_search`；Host 在 `systemPrompt.context` 中读取可信记忆、构建注入文本并交给模型。对应实现见 `packages/dsh-memory/index.js:541-625`。

**可直接复用的底座**：

- Git Ledger v2 已支持 `fact/preference/constraint/decision/goal/event/open_loop/hypothesis`、`active/superseded/retracted`、`ADD/UPDATE/RETRACT/SUPERSEDE/MERGE/UNDO`、来源引用、置信度、重要性、有效区间和敏感度 [R01]。
- `agent-inference` 被 schema 强制为 `hypothesis`，防止模型猜测冒充用户事实 [R01]。
- Ledger 已有基线检查、撤销、合并和撤回语义，适合作为可审计记忆底座 [R02]。
- Memory Engine 已有写门、幂等、句柄、PII/Secret 检查、私有可见性和工具契约 [R03]。
- DSH Host 已把召回内容标记为数据，并统一经过推理出站守卫 [R04]。

### 9.3 需要调整的能力

- **角色状态不能直接塞进 L1 记忆字段**：现有 schema 没有角色身份、情绪、人格、关系或共同经历结构，也没有 `affect` / `due_at`。应新增独立角色状态模块，通过适配器引用记忆，不破坏 `SCHEMA_VERSION=2`。
- **普通 UPDATE 不是完整历史**：Codex B-01 指出普通更新会覆盖正文并保留旧 `valid_from`，单代投影无法回答完整 `as_of`。角色状态必须采用追加事件和可重放投影，不能依赖普通 UPDATE 回溯 [R05]。
- **检索需要角色感知**：现有 `searchMemories` 是线性扫描；`selectMemories` 的 core 与动态召回共用 `limit=6`，核心记忆较多时会饿死动态召回 [R06]。角色检索还需加入当前情绪、关系、兴趣和事件显著性。
- **写授权需要修复**：显式旧轮次仍可能获得写权限，授权未充分绑定目标；真实 `UPDATE/MERGE` 的部分作用域保护不足 [R05]。
- **PII 检查存在字段缺口**：SPI 额外检查未完整覆盖 `row.content` 与 `row.path`，自动 PII 规则也只覆盖有限类型 [R05]。
- **索引发布需要加固**：现有锁和 epoch 属进程内，投影 replay/rebuild 与 outbox ack 缺少跨进程恢复保证；Windows 删活库重建会触发 `EBUSY` [R05]。

### 9.4 缺失能力

- 永久角色身份与唯一角色约束；
- 共同经历作为一等实体；
- 情绪产生、持续、衰减和表达治理；
- 人格变化证据链与可塑/稳定分层；
- 兴趣、观点、独立判断和反迎合状态；
- 多维关系发展；
- 角色自身成长历史；
- 跨模型状态握手与一致性测试；
- 角色状态的事件重放、纠错传播和隐私删除；
- 面向角色成长的真人长期评估。

### 9.5 第三轮实验与审查的证据边界

**C1（70 题，N=1,000 压力档）**：C1M 候选直接题 15/15、隐式/改写 11/15、高频专名 10/10、`as_of` 10/10、纠错元查询 8/8、粗槽多值 2/2、拒答误注 0/10、隐私/过期泄漏 0；每轮云端暴露 9.1 条，70 轮估算 1,817 token。N=5,000 时原型查询 p50 0.17ms、p95 0.32ms，Windows 影子切代 5/5 [R07]。

但必须同时保留：隐式召回 73.3% 未达到 90% 门槛；相对宽卡暴露比 9.63× 未达到 10×；延迟和切代结果是离线原型，不是生产 ProjectionCatalog、真实模型计费或双进程实测 [R07]。

**C2（74 条对抗与合法用例）**：现状 W0 放行 3/13 投毒、3/4 部分作用域泄漏；A 的 W1 放行 10/13 投毒和 9/12 遗忘误触；C 的 W2 误杀 6/6 合法技术约束。加固 W3 达到 0/13 投毒、0/12 遗忘误触、0/6 误杀、0/4 作用域泄漏，但仍在 OOD 无标记反讽上漏检 1/11 [R08]。因此结论不是“自动维护已经安全”，而是：显式路径加固进 V1，自动推断默认关闭，未来只能进入 `hypothesis` 并单独授权。

**C3（14 天、12 场景）**：慢衰减+沉默惩罚 8 次违规，BHAR 2 次，零状态静态契约 0 次。30 天/720 小时提醒仿真中，8 小时心跳产生 78 次噪音、78 次未授权 Push、30 次免打扰违规；拉取优先轻卡片 12/12 有用、0 噪音、0 未授权 Push [R09]。

C3 的关键限制是：情绪比较使用手写规则输出，不能代替真实 LLM 评测；“零状态胜出”只证明该测试中静态契约违规更少，不能证明持久情绪状态没有产品价值 [R05][R09]。

**Codex 终审**识别了 4 个 BLOCKER：普通 UPDATE 历史不可回溯、撤回发布协议不完整、过期显式轮授权、SPI `content/path` PII 缺口；另有历史链鉴权、冻结卡生命周期、HTTP 写门、到期字段和回滚等 HIGH 问题 [R05]。这些问题必须先解决，角色状态引擎不能建立在未经修复的发布和隐私边界上。

### 9.6 四份第三轮报告的独立阅读结论

- A：偏宽冻结卡、分级写权威，情绪/人格作为表达层，推断写入和提醒后置。
- B：偏 SQLite FTS5、双轨写门、缓存友好上下文、BHAR 有界稳态与 Schedule 主动性。
- C：偏确定性门控、两段召回和结构化注入，情绪/人设作为渲染层。
- D：偏证据连续性、Context Broker、Compact Continuity Packet、Resume Capsule 和稳定人格模拟。

它们共同提供了存储、检索、写门、表达和连续性的候选，但没有一份完整解决“唯一角色多时间尺度情绪 + 人格成长证据链 + 关系演进 + 真人长期验证”。本报告不复用它们的最终裁决，只把其中经过代码和实验支持的能力作为工程底座。

### 9.7 对旧决策的态度

- **坚持**：证据携带、版本化、纠错、PII 边界、写授权、审计、模型上下文治理、零付费实验边界。
- **调整**：把角色状态从“用户记忆投影”中分离出来，避免把人格当记忆标签；为角色经历增加独立事件模型。
- **重新讨论**：旧 V1 排除 `affect` 和持久情绪状态，是为了控制记忆插件首版范围 [R10]。C3 的手写规则实验不足以证明情绪方向无效。本轮产品目标已把情绪连续性置于最高优先级，因此需要一个新的、可验证的角色状态切片，而不是偷偷修改旧 schema。
- **不采用**：为了架构先进而推翻已经验证的安全与存储能力；也不因为旧方案否决过 BHAR，就反向认为任何情绪状态机都已成立。

## 10. 完整技术方案摘要

详见《03-architecture.md》，核心模块如下：

1. Identity Service：永久角色身份；
2. Episode Service：共同经历；
3. Appraisal Engine：确定性事件评价；
4. State Engine：情绪、人格、关系、兴趣、观点；
5. Memory Service：版本化记忆与纠错；
6. Retrieval Service：情境化召回；
7. Context Builder：模型无关上下文；
8. Provider Adapter：跨模型表达；
9. Expression Governor：表达与安全边界；
10. Audit/Repair：查看、修改、撤销、恢复。

## 11. MVP 与验证摘要

MVP 必须是可运行垂直切片，而不是静态概念图：

- 创建唯一角色；
- 多轮互动；
- 记录重要经历；
- 情绪随经历变化；
- 新会话延续；
- 人格有依据变化；
- 独立观点；
- 换模型不换角色；
- 记忆可查看和纠错。

验证分为：

- 自动测试：状态连续性、情绪因果、召回、纠错、反迎合、模型切换、安全；
- 真人评价：自然度、连续性、舒适度、关系感、是否被控制；
- 长期模拟：加速时钟下的 8—12 周生命周期；
- 真人试点：小样本 4 周，仅用于发现问题，不宣称长期证明。

详见《04-mvp-plan.md》。

## 12. 具体角色示例

详见《02-product-plan.md》第 8 节。合成角色“小岚”从创造者关系开始，经历演讲失败、分歧、共同作品、长期未见、记忆纠错、冲突修复和模型切换，在 90 天后仍保留同一身份和经历，同时形成新的兴趣、更主动的表达和更复杂的信任关系。

这个示例的关键不是“它说情话”，而是每次变化都有原因，且用户能看到原因。

## 13. 设计建议与推断

以下为本报告的工程建议，不是论文直接结论：

- 采用事件日志 + 可重建投影；
- 采用三时间尺度情绪；
- 单次人格变化上限先设为 0.03；
- 稳定人格标记至少需要两次独立经历；
- 重要事件使用固定召回预算；
- 模型抽取与状态计算分离；
- 首版先做 CLI/薄界面，验证闭环；
- 主动消息后置，先保证人格、情绪和成长。

这些参数必须通过实验调整，不能因为写进文档就被视为正确。

## 14. 目前没有可靠解决方案的问题

1. 角色是否具有主观体验：无法证明。
2. 数月到数年的自然陪伴：缺少公开、可靠、可复制的长期证据。
3. 人格变化的最佳速度：因用户和关系而异。
4. 情绪表达的自然度：没有单一自动指标。
5. AI companion 的长期社会影响：证据不足，风险突出。
6. 跨模型完全一致：无法保证，只能通过状态外部化降低差异。
7. 隐式错误记忆的发现：仍困难。
8. 主动行为的“恰到好处”：需要长期个性化，但不能以监控用户为代价。

## 15. 最终主张

AI Brain 最合理的产品形态不是“一个有很多记忆字段的助手”，而是：

> **一个拥有永久身份、连续传记、可解释情绪和有界成长的角色。它的性格不是提前写完的，而是在共同经历中逐渐形成；它的记忆不是事实堆叠，而是成长证据；它的模型可以更换，但它始终是同一个角色。**

实现这条原则的最小路径，是先完成可运行的成长闭环，再逐步扩展界面、主动性、模型和长期研究。

## 16. 仓库材料索引

> 以下为本地仓库证据，不属于外部心理学期刊证据。生产包已通过 `git diff main...HEAD -- packages` 和 `git diff main -- packages` 确认与 `main@209bcca` 无差异。

### R01
- `packages/provider-git-ledger/src/schema.js:6-16,166-210`
- 内容：schema v2、记忆类型/状态/变更类型、来源、双时态、敏感度、`agent-inference → hypothesis` 约束。

### R02
- `packages/provider-git-ledger/src/ledger.js:558-631,702-716,771-798`
- 内容：UPDATE/SUPERSEDE/MERGE/UNDO/RETRACT、基线检查、撤回和补偿语义。

### R03
- `packages/memory-engine/src/engine.js:236-240,403-472` 及 `tools.js`、`security.js`
- 内容：进程内写队列、turn context、工具执行、幂等、Secret/PII 和句柄边界。

### R04
- `packages/dsh-memory/index.js:541-625`
- 内容：`systemPrompt.section/context` 注入、记忆工具注册、写后刷新和出站守卫。

### R05
- `docs/research/council/reviews/codex-final-audit.md:28-100`
- 内容：B-01～B-04、H-01～H-07 的实码证据、影响和验收要求。

### R06
- `packages/memory-engine/src/queries.js:27-50`；`packages/dsh-memory/host/retrieval.js:256-317`
- 内容：线性检索评分；core 与动态召回共用 limit 导致饿死的路径。

### R07
- `docs/research/council/experiments/round3/SUMMARY.md:17-45`
- 内容：C1 指标、性能、Windows 切代和未达标/未验证边界。

### R08
- `docs/research/council/experiments/round3/SUMMARY.md:49-61`
- 内容：C2 74 条用例、W0/W1/W2/W3 结果与 OOD 反讽漏检。

### R09
- `docs/research/council/experiments/round3/SUMMARY.md:65-91`
- 内容：C3 表达治理、主动提醒和未验证项。

### R10
- `docs/research/council/DECISIONS.md:30-42`；`docs/research/council/FINAL-PLAN.md:11-27,31-40,97-105`；`docs/research/council/NEXT-TASK.md:1-39`
- 内容：旧 V1 范围、生产基线、切片依赖、审批状态和未验证项。

## 17. 来源清单

> 日期为论文发表、官方页面或项目发布年份；证据类型按第 2 节定义。

### S01
- Lazarus, R. S. (1991). *Emotion and Adaptation*. Oxford University Press.
- 类型：E2，评价理论专著。
- 用途：事件评价影响情绪的理论基础。
- URL：https://global.oup.com/academic/product/emotion-and-adaptation-9780195069946

### S02
- Scherer, K. R. (2001). Appraisal processes in emotion. In *Appraisal Processes in Emotion: Theory, Methods, Research*. Oxford University Press.
- 类型：E2，评价理论框架。
- URL：https://global.oup.com/academic/product/appraisal-processes-in-emotion-9780195130072

### S03
- Russell, J. A. (1980). A circumplex model of affect. *Journal of Personality and Social Psychology, 39*(6), 1161–1178.
- 类型：E1/E2，环形情感模型原始论文。
- DOI：https://doi.org/10.1037/h0077714

### S04
- Gross, J. J. (1998). The emerging field of emotion regulation: An integrative review. *Review of General Psychology, 2*(3), 271–299.
- 类型：E2，综述。
- DOI：https://doi.org/10.1037/1089-2680.2.3.271

### S05
- McGaugh, J. L. (2003). *Memory and Emotion*. Oxford University Press.
- 类型：E2，情绪与记忆研究专著。
- URL：https://global.oup.com/academic/product/memory-and-emotion-9780195159673

### S06
- Nader, K., Schafe, G. E., & LeDoux, J. E. (2000). Fear memories require protein synthesis in the amygdala for reconsolidation after retrieval. *Nature, 406*, 722–726.
- 类型：E1，动物实验；不可直接外推到 AI 角色。
- DOI：https://doi.org/10.1038/35021052

### S07
- Roberts, B. W., Walton, K. E., & Viechtbauer, W. (2006). Patterns of mean-level change in personality traits across the life course: A meta-analysis of longitudinal studies. *Psychological Bulletin, 132*(1), 1–25.
- 类型：E1，元分析。
- DOI：https://doi.org/10.1037/0033-2909.132.1.1

### S08
- Roberts, B. W., Luo, J., Briley, D. A., Chow, P. I., Su, R., & Hill, P. L. (2017). A systematic review of personality trait change through intervention. *Psychological Bulletin, 143*(2), 117–141.
- 类型：E1/E2，系统综述。
- DOI：https://doi.org/10.1037/bul0000088

### S09
- Srivastava, S., John, O. P., Gosling, S. D., & Potter, J. (2003). Development of personality in early and middle adulthood: Set like plaster or persistent change? *Journal of Personality and Social Psychology, 84*(5), 1041–1053.
- 类型：E1，纵向研究。
- DOI：https://doi.org/10.1037/0022-3514.84.5.1041

### S10
- McAdams, D. P., & McLean, K. C. (2013). Narrative identity. *Current Directions in Psychological Science, 22*(3), 233–238.
- 类型：E2，叙事身份理论综述。
- DOI：https://doi.org/10.1177/0963721413475622

### S11
- Sharma, M., Tong, M., Korbak, T., Duvenaud, D., Askell, A., Bowman, S. R., Cheng, N., Durmus, E., Hatfield-Dodds, Z., Johnston, S. R., Kravec, S., Maxwell, T., McCandlish, N., Ndousse, N., Rausch, O., Schiefer, N., Yan, D., Zhang, M., & Perez, E. (2023). *Towards Understanding Sycophancy in Language Models*.
- 类型：E1，模型行为研究。
- URL：https://arxiv.org/abs/2310.13548

### S12
- Bluck, S., & Habermas, T. (2000). The life story schema. *Motivation and Emotion, 24*, 13–40.
- 类型：E2，自传体记忆理论。
- DOI：https://doi.org/10.1023/A:1005618919863

### S13
- Schacter, D. L. (1999). The seven sins of memory: Insights from psychology and cognitive neuroscience. *American Psychologist, 54*(3), 182–203.
- 类型：E2，记忆错误综述。
- DOI：https://doi.org/10.1037/0003-066X.54.3.182

### S14
- Park, J. S., et al. (2023). Generative Agents: Interactive Simulacra of Human Behavior. *Proceedings of UIST 2023*.
- 类型：E3，学术系统原型。
- DOI：https://doi.org/10.1145/3586183.3606763

### S15
- Packer, C., et al. (2023). MemGPT: Towards LLMs as Operating Systems. arXiv:2310.08560；后续 Letta 官方文档。
- 类型：E3，开源系统与技术文档。
- URL：https://arxiv.org/abs/2310.08560 ；https://docs.letta.com/

### S16
- SillyTavern 官方仓库与文档。
- 类型：E3，开源产品实现。
- URL：https://github.com/SillyTavern/SillyTavern

### S17
- U.S. Federal Trade Commission (2025). FTC Launches Inquiry into AI Companion Chatbots.
- 类型：E3，官方监管行动；不是最终因果证据。
- URL：https://www.ftc.gov/news-events/news/press-releases/2025/09/ftc-launches-inquiry-ai-companion-chatbots

### S18
- Kuppens, P., Oravecz, Z., & Tuerlinckx, F. (2010). Feelings change: Accounting for individual differences in the temporal dynamics of affect. *Journal of Personality and Social Psychology, 99*(6), 1042–1060.
- 类型：E1，情绪动态个体差异研究。
- DOI：https://doi.org/10.1037/a0020960

### S19
- Barrett, L. F. (2017). The theory of constructed emotion: An active inference account of interoception and categorization. *Social Cognitive and Affective Neuroscience, 12*(1), 1–23.
- 类型：E2，理论综述；与基本情绪理论存在争议。
- URL：https://pmc.ncbi.nlm.nih.gov/articles/PMC5390700/

### S20
- Scherer, K. R. (2009). The dynamic architecture of emotion: Evidence for a component process model. *Cognition and Emotion, 23*(7), 1307–1327.
- 类型：E2，理论与证据综述。
- DOI：https://doi.org/10.1080/02699930902928969

### S21
- Verduyn, P., Van Mechelen, I., Keren, E., & Tuerlinckx, F. (2011). The relation between event processing and the duration of emotional experience.
- 类型：E1，五日日记研究。
- URL：https://pubmed.ncbi.nlm.nih.gov/21401221/

### S22
- Roberts, B. W., & DelVecchio, W. F. (2000). The rank-order consistency of personality traits: A longitudinal meta-analysis. *Psychological Bulletin, 126*(1), 3–25.
- 类型：E1，152 项纵向研究元分析。
- URL：https://pubmed.ncbi.nlm.nih.gov/10668348/

### S23
- Conway, M. A., & Pleydell-Pearce, C. W. (2000). The construction of autobiographical memories in the self-memory system. *Psychological Review, 107*(2), 261–288.
- 类型：E2，自传体记忆理论综述。
- URL：https://pubmed.ncbi.nlm.nih.gov/10789197/

### S24
- Anderson, M. C., Bjork, R. A., & Bjork, E. L. (1994). Remembering can cause forgetting: Retrieval dynamics in long-term memory. *Journal of Experimental Psychology: Learning, Memory, and Cognition, 20*(5), 1063–1087.
- 类型：E1，提取诱发遗忘实验。
- URL：https://pubmed.ncbi.nlm.nih.gov/7931095/

### S25
- Fang, C. M., et al. (2025). How AI and Human Behaviors Shape Psychosocial Effects of Extended Chatbot Use: A Longitudinal Randomized Controlled Study. arXiv:2503.17473.
- 类型：E1，四周 RCT，n=981，>30 万条消息；使用强度结果为相关关系。
- URL：https://arxiv.org/abs/2503.17473

### S26
- De Freitas, J., Oğuz-Uğuralp, Z., Uğralp, A. K., & Puntoni, S. (2025). AI Companions Reduce Loneliness. *Journal of Consumer Research*, ucaf040.
- 类型：E1，多项实验，含一周纵向设计；不可外推为长期疗效。
- DOI：https://doi.org/10.1093/jcr/ucaf040

### S27
- California Governor’s Office (2025-10-13). Governor Newsom signs bills to further strengthen California’s leadership in protecting children online.
- 类型：E3，官方政策；包括 SB 243 陪伴聊天机器人条款。
- URL：https://www.gov.ca.gov/2025/10/13/governor-newsom-signs-bills-to-further-strengthen-californias-leadership-in-protecting-children-online/

### S28
- Australian eSafety Commissioner (2025-10). Findings from transparency notices on AI companion apps.
- 类型：E3，官方监管报告与透明度通知。
- URL：https://www.esafety.gov.au/industry/basic-online-safety-expectations/ai-services/findings-october-2025

### S29
- Serapio-García, G., et al. (2025). A psychometric framework for evaluating and shaping personality traits in large language models. *Nature Machine Intelligence*.
- 类型：E1，18 个 LLM 的心理测量研究；不把自陈当人格事实。
- URL：https://www.nature.com/articles/s42256-025-01115-6

### S30
- Bodroža, B., et al. (2024). Personality testing of large language models: limited temporal stability, but highlighted prosociality. *Royal Society Open Science, 11*(10), 240180.
- 类型：E1，7 个 LLM 的跨时间人格测验研究。
- URL：https://royalsocietypublishing.org/rsos/article/11/10/240180/92224/Personality-testing-of-large-language-models

### S31
- Cheng, M., et al. (2026-03-26). Sycophantic AI decreases prosocial intentions and promotes dependence. *Science, 391*(6792).
- 类型：E1，三项预注册实验，N=2405；不是陪伴产品直接实验。
- DOI：https://doi.org/10.1126/science.aec8352

### S32
- Carlisle, P., Evans, R., & Mark, D. (2009). Breaking the Cookie-Cutter: Modeling Individual Personality, Mood, and Emotion in Characters. GDC 2009.
- 类型：E3，游戏 AI 开发经验。
- URL：https://www.gdcvault.com/play/1261/(307)-Breaking-the-Cookie-Cutter

### S33
- Tomsinski, P. (2016). Behind the Scenes of Cinematic Dialogues in The Witcher 3. GDC 2016.
- 类型：E3，游戏叙事开发经验。
- URL：https://gdcvault.com/free/gdc-16/
