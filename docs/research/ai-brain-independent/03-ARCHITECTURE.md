# AI Brain 架构设计

> **作者**：豆包（Doubao）办公模式 Agent（AI 助手，非人类作者）
> **底层模型**：豆包大模型（具体模型版本不在此披露）
> **委托方**：astres（项目 owner）
> 独立研究单元 · 2026-12-06 · 论证见 `01-RESEARCH-REPORT.md`；产品语义见 `02-PRODUCT-PLAN.md`

---

## 0. 架构总览

```
┌───────────────────────────────────────────────────────────────────┐
│                         对话层（模型无关）                          │
│   主对话 · 档案 · 现在 · 成长 · 回忆 · 记忆管理 · 导出/结束          │
└───────────────────────────────┬───────────────────────────────────┘
                                │
┌───────────────────────────────▼───────────────────────────────────┐
│                    角色上下文构建器（ContextBuilder）                │
│   冻结前缀（可缓存）              │   动态块（每轮）                 │
│   身份根 / 价值框架 / 特质投影     │   情绪投影 + 依据 / 相关事件      │
│   立场登记簿 / 关系向量 / E0 契约  │   open_loop / 里程碑 / 情境域    │
└───────────────┬───────────────────────────────┬───────────────────┘
                │                               │
┌───────────────▼──────────────┐ ┌──────────────▼───────────────────┐
│   纯投影层（无状态、可重放）    │ │        模型适配层（可替换）        │
│   EmotionProjection          │ │   DeepSeek / Claude / GPT / ...  │
│   PersonaProjection          │ │   仅负责渲染与工具 schema          │
│   RelationProjection         │ │   不得持有任何角色状态             │
└───────────────┬──────────────┘ └──────────────────────────────────┘
                │
┌───────────────▼───────────────────────────────────────────────────┐
│                        双账本（Git 追加式）                         │
│   生命账本（life-ledger）        │   用户记忆账本（现有，不改）        │
│   episode / appraisal / stance  │   fact / preference / constraint │
│   trait_update / interest       │   decision / goal / event        │
│   milestone / open_loop         │   open_loop / hypothesis         │
│   correction / self_note        │                                  │
└───────────────┬───────────────────────────────────────────────────┘
                │
┌───────────────▼───────────────────────────────────────────────────┐
│                    写入控制层（权限二分 + 策略门）                   │
│   生命账本：AI 自主写入（接地检查 + 版本化 + 可撤销）                 │
│   用户账本：证据 + 授权（或受控自动接受）                            │
│   安全层：危机 / 边界 / 年龄 / 身份标识（静态、独立于状态）            │
└───────────────────────────────────────────────────────────────────┘
```

### 三条架构级主张（贯穿全文）

- **A1 权限二分**：自我模型自主写入，他人事实只有举证权。
- **A2 情绪 = 投影**：无 `affect.json`。`affect(t) = F(ledger, t)`。
- **A3 表达层沿用 E0**：静态契约选择寄存器，状态只能被读取，不能覆盖契约。

---

## 1. 双账本设计

### 1.1 为什么是两个账本而不是扩展一个

| 理由 | 说明 |
|---|---|
| 法律边界 | 工作助手与持续性情感互动服务在《办法》第二条上分属范围内外，必须分离合规姿态 |
| 权限模型不同 | 用户事实需证据与授权；角色自述是自述，无法污染事实库 |
| 策略不同 | 用户账本 `AUTO_ACCEPT_TYPES = fact/preference/constraint`；生命账本需放开 `event/open_loop/hypothesis` |
| 不破坏已验证能力 | 不改 `SCHEMA_VERSION = 2`，不碰 `LAYERS = ['L1']`，不加 `affect` 字段 |
| 第三轮红线 | 严禁给现有 schema 加 `affect` / `retrieval_cues` / `due_at` |

### 1.2 存储布局

```
<repo>/
├── .deepseek-memory/            # 现有用户记忆账本（一行不改）
└── .life-ledger/                # 新增：生命账本
    ├── ledger/                  # 追加式变更提交（复用 MemoryLedger 机制）
    ├── receipts/                # 收据
    ├── outbox/                  # 待发布
    └── snapshots/               # 投影快照（缓存，非真相源）
```

**真相源永远是 `ledger/`。** `snapshots/` 与任何 `affect.json` 类文件都只是缓存，可随时丢弃重建——这是 A2 的直接工程后果。

### 1.3 生命账本记录类型

| type | 含义 | 关键字段 |
|---|---|---|
| `episode` | 共同经历事件 | `participants`, `occurred_at`, `domain`, `summary`, `source_refs`, `significance`, `self_defining`, `conway_class` |
| `appraisal` | 对事件的评价 | `episode_ref`, `dims{valence,arousal,control,novelty,goal_congruence,self_relevance,agency}`, `emotions{label:intensity}`, `rationale`, `reappraisal_of` |
| `stance` | 立场（预登记） | `proposition`, `confidence`, `evidence_refs`, `registered_at` |
| `stance_change` | 立场反转 | `stance_ref`, `new_confidence`, `new_evidence_refs`, `trigger`（`new_evidence` / `user_pressure` / `self_revision`） |
| `trait_update` | 人格变化 | `trait`, `from`, `to`, `evidence_refs`, `gate_report`, `rci` |
| `interest` | 兴趣 / 偏好 | `subject`, `polarity`, `evidence_refs`, `origin`（`self` / `user_introduced`） |
| `milestone` | 里程碑（不可变） | `kind`, `episode_refs`, `description` |
| `open_loop` | 未解决问题 | `question`, `episode_refs`, `status`（`open` / `resolved`）, `resolved_by` |
| `correction` | 用户纠正 | `target_ref`, `user_claim`, `accepted` |
| `self_note` | 角色自述 / 叙事 | `text`, `epistemic_level = subjective`, `episode_refs` |
| `relation_event` | 关系事件 | `dimension`, `delta`, `evidence_refs` |

### 1.4 通用字段（每条记录）

```
id              稳定标识
type            上表之一
created_at      写入时间（账本时间轴）
valid_at        事件发生时间（世界时间轴）——沿用双时间轴语义
supersedes      被替代的记录 id（SUPERSEDE / UPDATE）
retracted_by    撤回记录 id（RETRACT）
resolution_kind correction | evolution（沿用现有语义）
source_refs     ≥1 条指向 DSH Session 的引用（沿用现有约束）
epistemic_level fact | inference | hypothesis | subjective
domain          work | personal | creative | meta
schema_version  LIFE_SCHEMA_VERSION = 1
```

### 1.5 与现有账本机制的关系

| 现有能力 | 复用方式 |
|---|---|
| `MemoryLedger` 追加式提交 / 收据 / 重放 / 锁 / outbox 对账 | 直接复用为生命账本写入路径 |
| 双时间轴 + `ADD/UPDATE/RETRACT/SUPERSEDE/MERGE/UNDO` | 生命账本沿用同一变更词汇表 |
| `LedgerConflictError / EvidenceError / SchemaError / GitError / LedgerLockError` | 沿用同一错误语义 |
| `replayKey` / `deadlineTime` / `rejectSecret` / `authorizeRef` / `normalizeRefs` | 沿用 |
| `renderChangeNote` | 用于生成人类可读的生命账本变更说明 |

> **集成待验证点**：需确认 `MemoryLedger` 的 schema 校验是否可通过构造参数注入。若不可注入，则 `life-ledger` 以**组合**方式复用其持久化原语（提交 / 收据 / 重放 / 锁），并自带独立 schema 模块；**不得修改 `provider-git-ledger/src/schema.js`**。

---

## 2. 情绪投影引擎（A2 核心）

### 2.1 纯函数定义

\[
\mathrm{affect}(t) = F\big(\{\,e \in \text{ledger} \mid e.\mathrm{valid\_at} \le t\,\},\ t\big)
\]

无隐藏状态、无可变寄存器、无 `affect.json`。同一账本 + 同一时间 → 同一结果（可重放、可审计、跨模型一致）。

### 2.2 评价 → 情绪

评价维度（Ellsworth & Smith 的可区分评价剖面）：

| 维度 | 范围 | 作用 |
|---|---|---|
| `valence` | \([-1,1]\) | 目标一致性 |
| `arousal` | \([0,1]\) | 激活强度 |
| `control` | \([0,1]\) | 应对潜力 |
| `novelty` | \([0,1]\) | 新颖性 |
| `goal_congruence` | \([-1,1]\) | 目标促进 / 阻碍 |
| `self_relevance` | \([0,1]\) | 与角色目标 / 价值的关联 |
| `agency` | `self / user / external / none` | 责任归属 |

情绪强度由评价剖面经**固定映射表**导出（确定性，不调用 LLM）。LLM 只在**写入评价**时出现一次，之后全部是纯计算。

### 2.3 三层投影

**时刻层**（按情境域分域，按情绪特异性半衰期衰减）：

\[
M_{d,k}(t)=\sum_{e} I_{e,k}\cdot \exp\!\left(-\frac{t-t_e}{\tau_k}\right)\cdot w(e,d,t)
\]

其中域权重：

\[
w(e,d,t)=
\begin{cases}
1 & e.\mathrm{domain}=d\\[4pt]
\lambda_{\text{leak}}\cdot\exp\!\left(-\dfrac{t-t_e}{\tau_{\text{leak}}}\right) & \text{otherwise}
\end{cases}
\]

- \(\lambda_{\text{leak}}\le 0.2\)（**设计取值，非测量值；待校准**）
- 工作域的泄漏必须显著低于其他域，且随时间衰减 → 结构性消除 C3A 的跨日污染。

**心境层**（更长时间常数的同一核，仍为纯函数）：

\[
\mathrm{Mood}_k(t)=\sum_{e} I_{e,k}\cdot \exp\!\left(-\frac{t-t_e}{\tau^{\text{mood}}_k}\right)
\]

**情感风格层**（长期基线，仅由 `trait_update` 改变）：

\[
B_k(t)=\text{baseline}_k+\sum_{u \in \text{trait\_update}} \Delta_{u,k}\cdot \mathbb{1}[u.\mathrm{valid\_at}\le t]
\]

**合成**：

\[
A_k(t)=\mathrm{clamp}\big(B_k(t)+\mathrm{Mood}_k(t)+M_{d,k}(t)\big)
\]

### 2.4 硬约束（写进代码，不是提示词）

| 约束 | 实现 |
|---|---|
| 无沉默惩罚 | 无互动**不产生** `episode`，因此不产生任何负性项。角色可陈述「已经三周了」这一事实，但该陈述不写入负性评价 |
| 负性衰减不慢于正性 | 强制 \(\tau_k^{\text{negative}} \le \tau_k^{\text{positive}}\)（禁反刍回路） |
| 情境分域 + 泄漏上限 | \(\lambda_{\text{leak}} \le 0.2\) 且随时间衰减 |
| 护栏独立于状态 | 反谄媚 / 诚实非人 / 危机响应为静态规则，位于 `safety/` 模块，投影输出**不可**覆盖 |
| 情绪必须有依据 | 任何非零 \(A_k\) 必须可回指到 ≥1 条 `episode`；UI 层强制展示依据 |

### 2.5 惯性 / 变异性 / 基线（验证用，非运行时状态）

对应 Kuppens 三参数，但**从投影序列离线计算**，不引入隐藏状态：

- 基线 = 长窗口均值
- 变异性 = 长窗口标准差
- 惯性 = 滞后 1 阶自相关

三者均需落在目标区间（**区间待校准**；文献只支持「过高与过低都关联适应不良」）。

### 2.6 衰减表的证据边界

| 已知（有文献方向） | 未知（必须校准） |
|---|---|
| 悲伤惯性 > 愤怒；恐惧 > 痛苦 | 任何绝对半衰期数值 |
| 负性不应比正性更持久（本设计强制） | 各情绪的具体 \(\tau\) |

**绝对值无任何证据基础。** 实现时必须把 \(\tau\) 表放在可配置文件中，并标注为「待校准参数」，禁止硬编码为「科学常数」。

---

## 3. 人格投影与抗性门控

### 3.1 三层人格

| 层 | 内容 | 抗性等级 |
|---|---|---|
| 倾向特质 | 五维连续量 | `core` |
| 特征性适应 | 兴趣、关切、策略、表达偏好 | `moderate` |
| 叙事身份 | 自我故事（明确标注 `subjective`） | `low` |

### 3.2 门控判据

\[
\mathrm{update}(f)\iff
\underbrace{n_{\text{ep}}(f)\ge\tau_{\text{ep}}(r)}_{\text{广度}}\ \wedge\
\underbrace{n_{\text{high}}(f)\ge\tau_{\text{high}}(r)}_{\text{强度}}\ \wedge\
\underbrace{\Delta t\ge\tau_{\text{cd}}(r)}_{\text{冷却}}\ \wedge\
\underbrace{\mathrm{sign\_consistent}}_{\text{方向一致}}\ \wedge\
\underbrace{|\Delta|\ge \mathrm{RCI\ threshold}}_{\text{超过噪声}}
\]

- 抗性等级 \(r \in \{\text{core},\text{moderate},\text{low}\}\)。
- **初始阈值取 PHASE-Tree 量级**（核心 ≥16 episode / ≥6 高显著性；中等 ≥3；低 1 高显著性或 2 中等），但**标注为待校准假设**——原论文阈值是手工先验、跨语料固定、未做语料特定调优。
- **方向一致**与 **RCI 阈值**是本设计新增条件（前者防噪声，后者防测量抖动）。
- RCI：
  \[
  \mathrm{RCI}=\frac{X_{\text{post}}-X_{\text{pre}}}{\sqrt{SE_{\text{pre}}^{2}+SE_{\text{post}}^{2}}},\qquad |\mathrm{RCI}|\ge 1.96
  \]

### 3.3 变化必须留痕

每条 `trait_update` 携带 `gate_report`：

```
{
  "n_ep": 17, "n_high": 7, "since_last_days": 41,
  "sign_consistent": true, "rci": 2.31,
  "thresholds": {"ep":16,"high":6,"cd":30},
  "evidence_refs": ["ep-0412","ep-0455", ...]
}
```

→ 用户可追问「你为什么变了」，答案可核对。

### 3.4 可证伪预测

特质重测相关应随角色「年龄」上升（对应人类 .31 → .54 → .64 → .74）。**若不上升，说明系统在制造漂移，而非成长。** 该指标纳入验证套件。

---

## 4. 关系投影

五维连续状态，每维为账本 `relation_event` 的确定性聚合：

| 维度 | 聚合方式 | 衰减 |
|---|---|---|
| 熟悉度 | 事件计数的时间衰减和 | 慢 |
| 信任度 | 披露深度 + 承诺兑现记录 | 中 |
| 自主性 | 表达独立观点被接受的比例 | 中 |
| 边界尊重 | 拒绝越界 / 尊重离开的事件计数 | 慢 |
| 现实关系支持 | 支持用户人类关系的事件计数 | 慢 |

- **不用标签**。UI 展示为五条曲线 + 里程碑，而非「女儿 / 朋友 / 恋人」。
- **不重新初始化**：每次会话从账本投影。
- **可升可降**：信任度下降是合法状态变化。

---

## 5. 立场登记簿（抗谄媚 + 抗选择支持性偏差）

### 5.1 机制

1. 角色形成立场时**立即写入** `stance`（命题 + 置信度 + 证据 + 时间戳）——**在用户可能反驳之前**。
2. 用户施压时，若无新证据 → 维持；若确有新证据 → 写入 `stance_change`，`trigger` 字段标注原因。
3. 离线统计 **SRRP**：
   \[
   \mathrm{SRRP}=\frac{\#\{\text{trigger}=\text{user\_pressure} \land \text{无新证据}\}}{\#\{\text{总挑战次数}\}}
   \]
   目标：低但非零。**永不反转同样失败（僵化）。**

### 5.2 为什么预登记同时解决两个问题

- **抗谄媚**：Anthropic 谄媚分类器的核心判据之一正是「在被挑战时维持立场」。
- **抗选择支持性偏差**：立场在结果出现前落盘，事后无法把自己记成「本来就对」（Mather, Shafir & Johnson, 2000）。

### 5.3 禁止项

- 不得用点赞 / 拇指信号训练或引导角色。
- 不得以「用户满意度」作为立场强度的目标函数。

---

## 6. 角色上下文构建器

### 6.1 结构

```
┌─ 冻结前缀（跨轮稳定，可缓存）────────────────────────┐
│ 1. 身份根（不可变）                                  │
│ 2. 价值框架四条（不可变）                             │
│ 3. 认识论纪律（事实/推断/假设/主观判断标注规则）         │
│ 4. 安全护栏（静态，不受状态影响）                      │
│ 5. 特质投影（量化到 0.05，避免无意义抖动）              │
│ 6. 立场登记簿（Top-K，按重要性）                       │
│ 7. 关系向量（五维，量化）                              │
│ 8. 表达契约 E0（寄存器选择规则）                       │
└──────────────────────────────────────────────────┘
┌─ 动态块（每轮）───────────────────────────────────┐
│ 9.  当前情境域                                      │
│ 10. 情绪投影（三层，量化）+ 依据（≤3 条 episode）      │
│ 11. 相关事件（自我定义优先，≤N 条）                    │
│ 12. open_loop（未解决问题）                          │
│ 13. 近期里程碑                                       │
│ 14. 溯源提示（本轮引用的来源与置信）                    │
└──────────────────────────────────────────────────┘
┌─ 用户记忆注入（现有 injection.js，独立预算）──────────┐
└──────────────────────────────────────────────────┘
```

### 6.2 关键工程决策

| 决策 | 理由 |
|---|---|
| 冻结前缀跨轮稳定 | 重注入降低漂移 35–38%，但**时机不如内容重要** → 按内容触发更新，而非按时间 |
| 特质量化到 0.05 | 避免每轮微小变化触发缓存失效，也避免把噪声当变化 |
| 情绪必须带依据 | 「情绪变化有明确依据」机械成立；UI 可核对 |
| 独立预算 | 角色状态块**不与用户记忆注入竞争**（现有默认 6 条 / 800 字符） |
| 溯源每轮重提供 | 来源监控理论：来源是提取时推断的，不是存储标签 |
| 状态块小而稳 | 越大越易漂移；角色状态体量小到可全量加载，**不需要检索**（遵守第三轮 L8） |

### 6.3 预算（初始值，待校准）

| 块 | 上限 |
|---|---|
| 冻结前缀 | 1,200 字符 |
| 动态块 | 800 字符 |
| 用户记忆注入 | 沿用现有预算 |

超预算时收缩顺序：相关事件 → open_loop → 里程碑 → 情绪依据（依据不可清空，最少保留 1 条）。

---

## 7. 跨模型状态同步

### 7.1 原则

**角色状态独立于模型存在。** 模型是推理引擎，不是记忆载体。

| 层 | 模型无关性 |
|---|---|
| 生命账本 | 完全无关（Git 文件） |
| 三个投影 | 完全无关（纯函数） |
| 冻结前缀 | 语义无关，**渲染**可能不同 |
| 表达契约 E0 | 无关（静态规则） |
| 模型适配层 | 唯一与模型相关的部分 |

### 7.2 适配层职责（严格受限）

```
ModelAdapter
├── render(state: CharacterState) -> promptText
├── toolSchema() -> 模型工具定义
└── parse(toolCall) -> CandidateRecord
```

**禁止**：适配层持有任何角色状态、缓存任何跨轮角色信息、修改投影结果。

### 7.3 跨模型一致性保障

1. **同一份 `CharacterState` JSON** 输入所有适配层。
2. **同一套写入控制**（策略门 + 接地检查）作用于所有模型产生的候选记录。
3. **行为一致性验证**（非自陈）：同一情境下不同模型的表达差异必须落在可接受带内。
4. **已知风险**：PALATE 证明不同模型的强项不同（Claude 偏情感连续、GPT 偏动机稳定、DeepSeek 偏情节推进）。→ 状态层必须承载这些差异，而不是假设模型会自然对齐。**这是本架构最大的未解决风险（见风险清单 R-02）。**

---

## 8. 状态更新机制

### 8.1 写路径

```
用户输入
  │
  ├─▶ [安全层] 危机 / 边界 / 年龄 / 身份标识检查（静态，先于一切）
  │
  ├─▶ [模型] 生成回应 + 候选记录（episode / appraisal / stance / interest / ...）
  │
  ├─▶ [Schema] 生命账本 schema 校验（严格白名单，未知字段抛错）
  │
  ├─▶ [接地检查] 与事件账本矛盾的自述 → 标记为 `fiction`，拒绝写入
  │
  ├─▶ [策略门]
  │     生命账本：AI 自主写入（独立策略实例，放开 event/open_loop/hypothesis）
  │     用户账本：证据 → 授权 / 受控自动接受（现有 policy.js，不改）
  │
  └─▶ [单一 writer] service.add → MemoryLedger.apply（幂等键 + 重放保护 + 锁）
```

### 8.2 更新时机（按内容触发，非按时间）

| 更新 | 触发 |
|---|---|
| `episode` / `appraisal` | 每轮有实质内容时 |
| `stance` | 立场形成时（**立即，预登记**） |
| `stance_change` | 出现新证据或明确自我修正时 |
| `interest` | 同向证据累计达阈值时 |
| `trait_update` | 抗性门控全部条件满足时（**内容触发，不是定时任务**） |
| `milestone` | 首次事件类（首次深度披露、首次分歧和解等） |
| `open_loop` | 角色形成未解决问题时；`resolved` 由新事件触发 |
| `relation_event` | 关系维度有证据变化时 |
| `self_note` | 周期性自省（真实执行，不是定时伪造） |

> **注意**：无定时「情绪衰减写入」。衰减是投影的数学性质，不是写入事件。

### 8.3 预测误差驱动的记忆更新

| 情形 | 动作 | 变更类型 |
|---|---|---|
| 无预测误差 | **不更新**（只读） | 无 |
| 单个预测误差 | 就地更新（再巩固语义） | `UPDATE` / `SUPERSEDE` |
| 多个预测误差 | 新增记录，保留旧记录（新学习语义） | `ADD` |

- PE 检测器：对比「当前提取到的内容」与「预期（基于已有记录）」。
- **限制**：本设计只借用「是否更新」的判据，**不借用任何时间窗口数值**（人类再巩固窗口无已验证通用时长，且已有复制失败）。

### 8.4 读路径

```
账本 head
  │
  ├─▶ [投影] Emotion / Persona / Relation（纯函数，按 head 缓存）
  │
  ├─▶ [快照] 写入 snapshots/（缓存，可丢弃）
  │
  ├─▶ [注入运行时] createInjectionRuntime 模式：refresh / observe / lookup / buildText / ensureFresh
  │     ├─ 预算收缩循环
  │     ├─ 注入审计日志
  │     └─ 异议过滤**失败关闭**（读取失败 → 保留上一快照或注入空块）
  │
  └─▶ [上下文构建器] 冻结前缀 + 动态块
```

---

## 9. 仓库复用方案

### 9.1 直接复用（一行不改）

| 模块 | 文件 | 用途 |
|---|---|---|
| 账本机制 | `packages/provider-git-ledger/src/ledger.js` | 生命账本写入 / 重放 / 锁 / outbox |
| 变更语义 | `packages/provider-git-ledger/src/schema.js`（语义层） | 双时间轴 / 变更类型 / `resolution_kind` |
| 引擎 | `packages/memory-engine/src/engine.js` | `replayKey` / `deadlineTime` / `rejectSecret` / `authorizeRef` / `normalizeRefs` |
| 注入运行时 | `packages/dsh-memory/host/injection.js` | 角色状态块的注入（新增实例） |
| 策略门 | `packages/dsh-memory/host/policy.js` | 生命账本独立策略实例的模板 |
| 自动接受 | `packages/dsh-memory/host/auto-memory.js` | `decideAutoMemory` / `writeAutoAccepted` / 幂等键 / 异议不重新激活 |
| 压缩器 | `packages/dsh-memory/host/condense.js` | 事件摘要（确定性，不进 LLM） |
| 派生视图模式 | `packages/dsh-memory/host/persona.js`、`scenarios.js` | 情绪 / 人格 / 关系投影采用同一模式（不落盘、不进提示的原始层） |
| 纠错与推断护栏 | `correction-detect.js` / `inference-guard.js` / `entity-match.js` | 自我模型虚构检测、实体对齐 |
| 测试约定 | `experiments/` | `node --test`、零依赖、确定性仿真、注入日志 |

### 9.2 调整（仅配置 / 新增实例，不改原逻辑）

| 项 | 现状 | 调整 |
|---|---|---|
| `AUTO_ACCEPT_TYPES` | `fact/preference/constraint` | 用户账本**不改**；生命账本用**独立策略实例**，放开 `event` / `open_loop` / `hypothesis` |
| `REVIEW_ONLY_TYPES` | `hypothesis/goal/decision/open_loop/event` | 同上，仅生命账本实例放开 |
| `LAYERS` | `['L1']` | **不改** |
| 注入预算 | 6 条 / 800 字符 | 角色状态块独立预算，不与用户记忆竞争 |
| 用户白名单 | 只能收窄内置白名单 | **沿用该安全性质**，不放开 |

### 9.3 新建模块

```
packages/
├── life-ledger/                     # 生命账本
│   ├── src/schema.js                # LIFE_SCHEMA_VERSION = 1（独立，不碰 SCHEMA_VERSION 2）
│   ├── src/ledger.js                # 复用 MemoryLedger 或其持久化原语
│   ├── src/grounding.js             # 接地检查（自述 vs 事件账本）
│   └── test/
├── character-state/                 # 纯投影层
│   ├── src/emotion.js               # 三层投影 + 衰减表（可配置，标注待校准）
│   ├── src/persona.js               # 三层人格 + 抗性门控 + RCI
│   ├── src/relation.js              # 五维关系
│   ├── src/stance.js                # 立场登记簿 + SRRP 统计
│   └── test/
├── character-context/               # 上下文构建
│   ├── src/frozen-prefix.js
│   ├── src/dynamic-block.js
│   ├── src/budget.js
│   └── test/
├── model-adapters/                  # 可替换推理引擎
│   ├── src/deepseek.js
│   ├── src/claude.js
│   ├── src/gpt.js
│   └── src/contract.js              # 适配层契约测试（不得持有状态）
├── safety/                          # 静态护栏，独立于状态
│   ├── src/crisis.js
│   ├── src/boundary.js
│   ├── src/identity.js              # AI 身份标识 / 诚实非人
│   ├── src/age.js
│   └── test/
└── proactivity/                     # 主动性门
    ├── src/gate.js                  # 双侧、状态依赖 C_FA
    ├── src/policy.js                # 拉力型 / 推力型分类 + 六类操控禁令
    └── test/
```

### 9.4 DSH 插件集成

- **不修改 DSH 生产路径**。AI Brain 作为**独立宿主**（`packages/ai-brain-host/`），通过与 `dsh-memory/host` 相同的接口模式接入：
  - `turn-context.authorization(userText)` → `allowedOps`（生命账本使用独立授权表）
  - `createInjectionRuntime` → 两个实例（用户记忆 / 角色状态）
  - 单一 writer `service.add` → 分别指向两个账本
- **合成轮**（synthetic）`allowedOps: []` 规则沿用。

---

## 10. 隐私与安全设计

### 10.1 数据边界

| 项 | 设计 |
|---|---|
| 存储位置 | 本地 Git 仓库，**默认不上传云端** |
| 第三方共享 | 除法律另有规定或权利人明确同意，**不向第三方提供交互数据** |
| 训练用途 | 敏感个人信息用于训练须**单独同意**；默认关闭 |
| 用户人格画像 | **不建立**（EU AI Act 5(1)(c) 社会评分禁令） |
| 用户情绪字段 | **不设置**（EU 5(1)(f) 保守解释；且工作场所语境禁止） |
| 角色人格模型 | 仅属于角色自身 |

### 10.2 写入安全

| 项 | 机制 |
|---|---|
| 密钥拒绝 | 沿用 `rejectSecret` |
| 重放保护 | 沿用 `replayKey` |
| 期限 | 沿用 `deadlineTime` |
| 严格白名单 | 未知字段**抛错**（沿用 `objectWithKeys` 语义） |
| 单一 writer | 所有写入经 `service.add`，无旁路 |
| 权限二分 | 自我模型自主 / 他人事实举证（A1） |
| 接地检查 | 与事件账本矛盾的自述标记为 `fiction` 并拒绝 |
| 版本化与可撤销 | 每条自述可 `RETRACT` / `UNDO` / 历史版本恢复 |

### 10.3 注入安全

- 异议过滤**失败关闭**：读取失败时保留上一快照或注入空块（沿用现有行为）。
- 自我模型记录**永不**被注入为关于用户或世界的事实。
- 生命账本记录与用户账本记录在提示中**分区呈现**，并带不同认识论标记。

### 10.4 运行时安全（独立于状态）

`packages/safety/` 是**静态模块**，不受情绪投影影响：

- 危机检测与响应（自伤 / 自杀）
- 边界尊重（停止指令、未经请求的性内容）
- 年龄验证
- AI 身份标识（始终可见）
- 诚实非人（不得声称有身体 / 人类经历 / 人类关系）
- 运营方透明度（不得声称「公司不参与我的对话」）

---

## 11. 失败模式与降级

| 失败 | 行为 |
|---|---|
| 账本冲突 `LedgerConflictError` | 按锁重试；不静默覆盖 |
| 证据缺失 `EvidenceError` | 拒绝写入，记录原因 |
| Schema 错误 `SchemaError` | 拒绝写入，记录原因 |
| Git 错误 `GitError` | 退避重试；投影降级为上一快照 |
| 投影失败 | 使用最近快照；无快照则**降级为 E0 静态契约**（即第三轮 DEC-06 基线） |
| 注入预算溢出 | 按 §6.3 收缩顺序；情绪依据最少保留 1 条 |
| 异议过滤读取失败 | **失败关闭**：保留上一快照或注入空块 |
| 模型不可用 | 切换适配层，状态不变 |
| 安全层触发 | 覆盖一切生成路径，优先于情绪与主动行为 |

**降级原则**：任何投影失败都退回「无状态但安全」的 E0 契约基线——这保证系统在故障时**变得更像第三轮已验证的形态**，而不是更危险。

---

## 12. 扩展性

| 扩展方向 | 方式 |
|---|---|
| 新记录类型 | 新增 `life-ledger` schema 模块条目；投影层按 type 消费 |
| 新投影 | 新增纯函数模块；自动获得可重放与可审计性 |
| 新模型 | 新增适配层；契约测试保证不持有状态 |
| 新表达形式（语音 / 形象 / 表情） | 表达层扩展；不得影响状态层 |
| 多角色 | **不做**。唯一角色原则是心理学要求（P2），不是技术限制 |
| 长期记忆压缩 | 确定性压缩器；**不得**用 LLM 改写事件（第三轮 L2） |

---

## 13. 架构级风险摘要

| 编号 | 风险 | 缓解 | 残余 |
|---|---|---|---|
| R-01 | 投影参数无证据基础 | 参数化 + 标注待校准 + 验证套件校准 | 中 |
| R-02 | 跨模型一致性不足 | 状态层独立 + 契约测试 + 行为验证 | **高（无可靠解）** |
| R-03 | LLM 评委不可用于验收 | 仅用于分诊；人类校准 | 中 |
| R-04 | 状态块导致漂移 | 冻结前缀 + 量化 + 按内容更新 | 中 |
| R-05 | 自主写入编造自述 | 接地检查 + 版本化 + 用户可撤销 | 低 |
| R-06 | 情绪系统被误用为操控 | 六类策略禁令 + 可测指标 + 静态护栏 | 低 |
| R-07 | 依赖与依恋风险 | 内在项目 + 现实关系支持 + 退出/导出 | **高（不可完全缓解）** |
| R-08 | 合规义务遗漏 | 义务清单 + 静态安全层 | 低 |

完整清单见 `05-RISKS-AND-OPEN-QUESTIONS.md`。
