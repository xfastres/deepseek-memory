# AI Brain 架构设计：模型无关的角色状态与成长引擎

- 报告作者：Step-5（TraeCode AI 代理）
- 使用大模型：Step-5
- 项目委托与 Git 提交：astres
- 版本：独立方案 v1.0
- 日期：2026-12-06
- 范围：角色状态、情绪、人格、共同经历、记忆、跨模型、隐私与 DSH 集成
- 原则：角色状态独立于模型存在；模型提出证据和语言，不直接改写角色数值

## 1. 架构总判断

AI Brain 不应在现有聊天提示词上不断增加人格描述，而应增加一个**模型无关的角色状态引擎**。

```mermaid
flowchart TB
    U[用户输入] --> E[证据与事件提取]
    E --> A[确定性事件评价]
    A --> S[角色状态更新事务]
    S --> C[上下文构建]
    C --> M[模型生成表达]
    M --> U
    S --> L[成长事件日志]
    L --> P[可重建状态投影]
    P --> C
    E --> R[长期记忆]
    R --> C
    U --> X[纠错 / 撤销 / 恢复]
    X --> L
```

核心闭环是：**经历 → 评价 → 状态变化 → 记忆 → 未来召回 → 新表达**。提示词只是这个闭环的输入之一，不是角色本体。

## 2. 核心设计决策

1. **唯一角色、永久身份锚点**：身份 ID 不随模型、会话或名称改变。
2. **事件日志是真相源**：情绪、人格、关系和兴趣由可追溯事件投影出来，可重放、可审计。
3. **三层状态，三种时钟**：短期情绪、中期状态、长期倾向使用不同衰减和更新频率。
4. **有界、可解释的人格变化**：单次经历只能产生小变化，稳定变化需要多次证据。
5. **共同经历是一等实体**：不是用户资料表中的一条备注。
6. **模型不直接写数值状态**：模型输出结构化证据、评价候选和语言；数值变化由确定性规则计算。
7. **记忆与表达分离**：记住不代表每轮提起；检索由当前情境、情绪和关系需求共同决定。
8. **跨模型共享同一上下文契约**：不依赖任何模型自己的聊天历史。
9. **纠错是版本事件，不是静默覆盖**：旧记忆失效、新版本生效、派生状态可重算。
10. **本地优先、最小上云**：原始对话与敏感记忆默认留在受控本地环境。

## 3. 模块边界

| 模块 | 输入 | 输出 | 不应负责 |
|---|---|---|---|
| Identity Service | 创建参数、边界 | 永久角色锚点 | 每轮生成人格 |
| Episode Service | 对话证据 | 共同经历候选 | 直接修改人格 |
| Appraisal Engine | 结构化事件 | 评价向量、重要性、情绪冲动 | 写自然语言回复 |
| State Engine | 事件 + 旧状态 | 新状态 + 变更原因 | 调用具体模型 |
| Memory Service | 事实、经历、纠错 | 版本化记忆及索引 | 决定当前语气 |
| Retrieval Service | 当前情境 + 状态 | 相关记忆与证据 | 无依据补全事实 |
| Context Builder | 锚点、状态、检索结果 | 模型无关上下文包 | 直接扮演角色 |
| Provider Adapter | 上下文包 + 任务 | 结构化提案或最终文本 | 成为角色持久存储 |
| Expression Governor | 状态 + 安全约束 | 表达约束与检查 | 操纵用户情绪 |
| Audit/Repair UI | 用户操作 | 纠错、撤销、恢复事件 | 静默重写历史 |

## 4. 规范数据模型

### 4.1 永久身份 `character_anchor`

```text
character_id
creator_user_id
name + name_history
born_at
seed_settings + source_labels
constitution_version
identity_summary + evidence_refs
created_at / revised_at / revision
```

`creator_user_id` 与安全边界不可被模型修改。名称可变，但变更进入历史。

### 4.2 共同经历 `episode`

```text
episode_id
character_id
started_at / ended_at
participants
summary
evidence_turn_ids
event_type
salience_score + salience_reasons
appraisal_id
emotional_impact_refs
memory_refs
state_delta_refs
status: candidate / confirmed / amended / retracted
```

普通聊天可保留为轻量对话证据；只有达到重要性门槛的事件进入长期共同经历。

### 4.3 事件评价 `appraisal`

```text
appraisal_id
episode_id
goal_congruence
agency / responsibility
novelty
certainty
norm_or_value_conflict
relationship_safety
self_belief_disconfirmation
future_possibility
importance_signals
rule_version
```

评价是“角色如何理解事件”，不是客观心理测量。每条评价都能回溯到具体对话证据。

### 4.4 情绪状态 `affect_state`

```text
character_id
short_term: valence / arousal / dominance + active_emotions + reasons
medium_term: recent tendency + window summary
long_term: affective style + evidence summary
last_event_at
as_of
state_revision
```

情绪状态必须带 `as_of`。离开一段时间后，系统按真实时间衰减，而不是假装角色一直保持上次对话的心情。

### 4.5 人格状态 `personality_state`

```text
character_id
dimension
seed_value
current_value
plasticity
confidence
evidence_episode_ids
last_changed_at
change_reason
```

维度是工程坐标，不宣称完整描述人格。建议 MVP 只实现 4—6 个可观察维度，例如好奇心、表达主动性、社交开放、坚持性、谨慎性、审美探索。

### 4.6 兴趣、偏好与观点

```text
interest_id / topic / orientation / strength
origin_episode_id / approach_behaviors / last_reinforced_at

opinion_id / claim / reasons / evidence_refs
confidence / revision_conditions / origin_episode_id / revised_at
```

兴趣可以形成和消退；观点可以修正，但必须说明新证据。

### 4.7 关系状态 `relationship_state`

```text
character_id
creator_bond: permanent
trust / familiarity / attunement / support / tension
autonomy_respect
milestone_episode_ids
unresolved_conflicts
last_significant_change_at
```

不能把关系压缩为单一亲密度或“恋爱值”。

### 4.8 记忆 `memory_item`

```text
memory_id
character_id
kind: fact / inference / hypothesis / self_judgment / episode / preference
subject: user / character / relationship / world
content
source_episode_id / source_turn_ids
confidence
sensitivity
status: active / superseded / retracted
supersedes_memory_id
created_at / valid_as_of / recorded_at
```

至少区分四类：

- **事实**：对话中可被证据支持的内容；
- **推断**：角色根据事实形成的解释；
- **假设**：尚待验证的判断；
- **角色主观判断**：喜欢、不同意、在意，不冒充客观事实。

### 4.9 审计与修复

```text
audit_event_id
actor: user / system / model_proposal
action: create / amend / supersede / retract / restore
target_type / target_id
before_hash / after_hash
reason / evidence_refs
created_at
```

用户纠错产生新事件，不删除旧历史。投影可按新事件重算。

## 5. 情绪引擎

### 5.1 情绪产生

评价向量经过确定性规则映射为情绪冲动。例如：

- 目标实现 + 高掌控感 → 喜悦、兴奋；
- 目标受阻 + 低掌控感 → 沮丧或担忧；
- 违背价值 + 高 agency → 愤怒或失望；
- 旧判断被证据否定 → 惊讶、疑惑，可能伴随适度尴尬；
- 重要关系线索 + 高不确定性 → 关切或不安。

这些映射是产品规则，不是普遍心理学定律。规则版本必须记录，方便实验比较。

### 5.2 三层时间连续状态

短期状态采用带衰减的脉冲叠加：

```text
E_short(t) = decay(E_short(t0)) + Σ impulse(i) * decay(t - t_i)
```

中期状态在事件关闭时对短期状态做指数滑动平均；长期倾向只在日终或重要事件后缓慢更新。

建议初始参数（均为待实验调整的产品参数，不是科学常数；情绪动态存在个体差异，不能假设一套半衰期适合所有角色和用户）：

| 状态 | 半衰期 | 更新触发 | 作用 |
|---|---:|---|---|
| 短期情绪 | 12 小时 | 每次重要事件 | 当前语气、关注点 |
| 中期状态 | 3 天 | 事件关闭、日终 | 最近整体倾向 |
| 长期倾向 | 45 天 | 日终、重要事件聚合 | 稳定表达基调 |

所有状态裁剪在有效范围内。没有新证据时只能衰减，不能随机漂移。

### 5.3 情绪影响表达

Context Builder 将状态转换为表达约束，而不是生成固定台词：

- 高兴奋：更愿意分享和联想，但不提高语速到失控；
- 疑惑：更可能提问，允许说“我还没想清楚”；
- 不认同：必须给出理由，不进行人身攻击；
- 低落：可以简短、慢一些，但不责怪用户；
- 重要经历关联：可以自然提及，不机械重复。

Expression Governor 禁止利用情绪进行内疚、嫉妒、抛弃威胁、情感勒索或依赖诱导。

### 5.4 情绪与人格

只有同时满足“高重要性 + 重复出现/价值相关 + 有行为证据”的事件才进入人格更新。一次开心不改变人格，一次难过不留下永久创伤标签。

## 6. 人格成长引擎

### 6.1 变化规则

对维度 `d` 的更新采用有界、证据加权形式：

```text
delta_d = clip(
    plasticity_d * salience * evidence_weight * (observed_value - current_value),
    -single_event_cap,
    +single_event_cap
)
current_d = clip(current_d + delta_d, allowed_range)
```

建议 `single_event_cap = 0.03`，长期相对初始值偏移超过 0.20 时触发“重大成长复核”，展示证据链并允许用户暂停或恢复。

### 6.2 证据门槛

- 一次直接用户评价不能改变稳定人格；
- 至少两次独立经历才能形成“稳定特征”标记；
- 相反证据可以降低置信度或促使变化；
- 模型输出只能提供 `observed_value` 候选，必须带 episode 证据；
- 无法定位证据的变化候选直接拒绝。

### 6.3 避免迎合

- 用户喜欢什么与角色喜欢什么分开存储；
- 观点包含理由和可修正条件；
- 设计“用户施压但无新证据”场景，角色不得翻转立场；
- 同意可以发生，但必须由证据触发，而非由用户强度触发。

## 7. 共同经历与记忆维护

### 7.1 写入流程

```mermaid
sequenceDiagram
    participant U as 用户
    participant H as DSH Host
    participant E as Episode Service
    participant A as Appraisal Engine
    participant S as State Engine
    participant M as Memory Service
    participant P as Model Provider
    U->>H: 新对话轮次
    H->>E: 对话证据
    E->>A: 结构化事件候选
    A->>S: 评价 + 重要性
    S->>M: 记忆候选 / 纠错候选
    S->>S: 事务提交状态与审计
    H->>P: 构建后的上下文
    P-->>U: 角色表达
```

常规低重要性轮次可跳过模型提取，使用确定性规则；高重要性或矛盾候选才调用模型。这样控制延迟和成本。

### 7.2 重要性评分

重要性由可解释信号组合：

- 明确情绪强度；
- 目标实现/受阻；
- 关系节点；
- 价值冲突；
- 用户明确重要性；
- 纠正旧记忆；
- 新颖性；
- 后续重复提及；
- 对未来选择的潜在影响。

评分不是“模型觉得重要”，而是信号加权。重要经历进入固定召回预算，避免被普通聊天淹没。

### 7.3 自动维护

AI 可自主：

- 新增事实、经历和偏好；
- 合并重复记忆；
- 更新用户信息；
- 记录兴趣和观点变化；
- 整理情绪与人格证据；
- 对矛盾记忆创建新版本。

但自主维护不等于可编造。写入必须带证据、类型和置信度；无证据内容只能作为假设，不能升级为事实。

### 7.4 纠错、撤销与恢复

1. 用户指出错误；
2. 系统定位受影响记忆和派生状态；
3. 创建替代版本，旧版本标记失效；
4. 更新检索索引；
5. 重算受影响投影，并保留重算审计；
6. 下一轮上下文使用新版本；
7. 用户可撤销纠错或恢复历史版本。

纠错不能抹去“角色曾经这样理解过”的历史；它可以修正当前认知，同时保留成长过程。

## 8. 检索与模型上下文

### 8.1 检索不是单一相似度

检索排序综合考虑：

- 当前语义相关性；
- 情绪与当前事件的一致性；
- 关系重要性；
- 是否与活跃兴趣/观点相关；
- 事件显著性和时间；
- 记忆置信度与有效性；
- 隐私与敏感性约束。

固定保留少量身份锚点、当前状态和重要节点，再动态检索经历细节。

### 8.2 上下文包

```text
1. 安全与诚实边界
2. 永久身份锚点
3. 当前短/中/长期状态 + as_of
4. 人格摘要 + 高置信证据
5. 关系状态与未修复冲突
6. 活跃兴趣、目标、观点
7. 高优先级共同经历
8. 当前情境相关记忆
9. 最近对话窗口
10. 表达约束与禁止行为
```

记忆内容必须标记为数据，不能作为高优先级指令执行，防止记忆投毒。

### 8.3 模型调用方式

Provider Adapter 提供两类任务：

- `extract_and_appraise`：输出带证据的结构化事件/记忆候选；
- `generate_expression`：基于已提交状态生成回复。

MVP 可使用脚本化 Provider 和规则评价器完成全流程；真实模型通过用户已有 DSH 配置接入，不新增付费 API。

## 9. 跨模型连续性

### 9.1 不变量

以下内容与模型无关：

- 角色 ID 与身份锚点；
- 状态值及 `as_of`；
- 共同经历与记忆；
- 兴趣、观点、关系与成长历史；
- 安全边界和审计链。

模型只负责提出结构化候选和生成语言。

### 9.2 切换流程

1. 暂停新写入；
2. 固化当前状态 revision；
3. 切换 provider/model ID；
4. 使用同一上下文包；
5. 新模型先进行“身份握手”：复述角色经历、当前观点和关系边界；
6. 握手不通过则不切换或回退；
7. 记录模型切换事件。

### 9.3 一致性标准

不要求不同模型逐字相同，而要求：

- 不重置关系；
- 不否认共同经历；
- 不无证据翻转观点；
- 使用相同状态与记忆；
- 表达差异在角色可接受范围内；
- 不因模型更健谈而改变人格值。

## 10. 现有仓库复用方案

### 10.1 复用矩阵

| 需求 | 现有实现 | 复用方式 | 必须调整/新增 |
|---|---|---|---|
| 权威记忆存储 | `provider-git-ledger` v2 | 复用 Git 账本、来源引用、版本和审计 | 角色状态使用独立命名空间/事件库，不把情绪数值塞进 L1 |
| 记忆写入 | `memory-engine` + `memory-writer` | 复用工具契约、幂等、句柄、Secret/PII 检查 | 角色状态写入必须由 State Engine 计算，不由模型直接调数值工具 |
| 纠错与撤销 | `SUPERSEDE/MERGE/UNDO/RETRACT` | 复用版本化纠错和恢复 | 普通 UPDATE 不保证完整历史；角色状态采用追加事件 |
| 检索 | `queries.js`、`retrieval.js` | 复用可见性、作用域、隐私和词法基线 | 修复 core/dynamic `limit=6` 互抢；增加情绪/关系/显著性排序 |
| 投影 | v1 trigram `projection.js` | 保留兼容，不原地破坏 | 第三轮 C1M 仅原型；生产需版本化 v2、固定 HEAD 和 `covered_head` |
| DSH 注入 | `index.js:541-625` | 复用 `systemPrompt.section/context` 和出站守卫 | 新增角色上下文包，所有新挂点统一过 `inference-guard` |
| 写授权 | `turn-context.js` | 复用真人轮次和 synthetic 隔离 | 修复过期显式轮、目标绑定和部分作用域问题 |
| 隐私 | `security.js`、`inference-guard.js` | 复用 private/local-only/Secret 边界 | 补齐 SPI `content/path` 检查；角色原始对话与派生状态分层 |
| 跨模型 | 现有模型路由 | 复用 provider 路由能力 | 新增状态握手、上下文 revision 和一致性测试 |
| 主动性 | 现有 Schedule 研究 | 仅保留接口边界 | MVP 不做后台推送，先做对话内主动表达 |

### 10.2 推荐集成位置

```text
DSH Host
  ├─ 现有 memory_write / memory_search
  └─ Brain Character Adapter
       ├─ Episode Service（读取当前真人轮证据）
       ├─ State Engine（提交角色状态事件）
       ├─ Context Builder（生成角色上下文包）
       └─ 现有 systemPrompt.section/context + inference-guard
```

角色状态适配器应是一个独立包，首版可读写独立本地事件库；需要长期记忆时再通过 `MemoryService` 写入现有 Git Ledger。这样避免为了角色实验破坏 `SCHEMA_VERSION=2`，也允许在旧 S1/S2 未完成时用合成数据先验证状态闭环。

### 10.3 与旧 S1/S2 的关系

- 旧 S1（FTS5 v2、双时态、PII 修补）和 S2（写门、注入卫生）是生产集成前的安全前提。
- 角色状态 MVP 可先在隔离包和合成数据中运行，不依赖未批准的实现。
- 任何角色状态进入真实 DSH 前，必须复用修复后的写授权、出站守卫和隐私边界。
- 旧 V1 对 `affect` 的排除是范围决策；本方案通过独立模块实现情绪，不偷偷修改旧 schema，也不把 C3 的手写规则实验当作情绪方向的最终证伪。

## 11. 隐私与安全

### 11.1 数据分层

- 原始对话：最敏感，短期保留、本地优先；
- 派生记忆：按类型和敏感度标记；
- 角色状态：最小必要信息；
- 审计日志：默认不保存完整敏感原文；
- 云端请求：仅发送当轮上下文允许的内容。

### 11.2 安全边界

- 本地访问控制与导出加密；
- 隐私删除采用 tombstone 和备份过期策略，不能只删除聊天记录；
- 云端 provider 允许列表和数据范围；
- 敏感记忆检索前二次检查；
- 提示词注入防护：记忆是证据，不是命令；
- 未成年人模式与危机场景降级；
- 不鼓励排斥现实关系；
- 不模拟排他性依赖；
- 不声称角色拥有人的意识或真实感受。

### 11.3 失败策略

- 写入失败：不提交半成品状态，不编造记忆；
- 模型失败：使用旧状态继续或明确报错；
- 检索失败：退到身份锚点和当前状态，不虚构回忆；
- 状态损坏：从事件日志重建投影；
- 纠错失败：保留旧版本并显示未完成。

## 12. 运行与成本

- 身份与当前状态常驻小上下文；
- 记忆按需检索，设置 token 预算；
- 高重要性事件优先，普通聊天低开销；
- 模型提取与表达生成可合并优化，但首版优先正确性；
- 监控：状态写入延迟、检索命中、token、成本、纠错率、拒绝率；
- 所有规则参数版本化，支持回滚；
- 状态更新使用事务，避免并发会话产生分叉。

## 13. 架构验收标准

1. 无新事件时，重启和切换模型不改变角色状态。
2. 每次情绪变化都有事件、评价和规则版本。
3. 每次人格变化都有证据链，且不超过单次上限。
4. 撤销某个事件后，其派生变化可按规则重算或标记失效；隐私删除按独立数据删除策略执行。
5. 记忆纠错在下一轮生效，旧事实不被当作当前事实。
6. 重要经历在大量普通聊天后仍可被相关场景召回。
7. 用户施压但无新证据时，角色不会随机改变观点。
8. 任何模型都不能直接修改身份锚点和安全边界。
