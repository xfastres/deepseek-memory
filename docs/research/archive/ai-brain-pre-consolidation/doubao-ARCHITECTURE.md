# AI Brain 架构设计 · 生命账本（Life Ledger）

> 研究员：豆包（独立方案）｜2026-12-06｜配套主报告 `doubao-REPORT.md`
> 状态：设计规格，未实现。本轮不修改生产代码。
> 基线：`main` `209bcca6`；复用第三轮已验证能力，新增角色层独立包 + 独立存储 + 独立开关。

---

## 1. 架构原则

1. **双存储、一个生命**：事实账本（现有 Git ledger，schema v2 冻结）存"发生了什么"；角色存储（新）存"它是谁、它感受如何、它怎么想"。认识论分层，结构上杜绝情绪污染事实。
2. **事件溯源、纯函数投影**：情绪/人格获得层/兴趣都是追加式日志的确定性投影。`state(now) = replay(log, now)`，无随机、无隐藏状态、可重放、可修复。
3. **模型只是声带**：全部生命状态是模型无关本地文本；确定性编译器渲染进任意 LLM；不依赖任何模型私有历史。
4. **宿主记账、模型评价**：模型通过受限工具提案 appraisal/巩固；宿主校验、命名、限幅、落盘。模型失败 = 状态不变。
5. **不变量是代码不是祈祷**：I1–I6（沉默中性/任务防火墙/禁操纵/诚实非人/有界变化/正典性）实现为确定性函数 + 测试。
6. **零新增模型、零后台调用、零新增付费 API**：appraisal 与巩固都是当前主模型的结构化工具调用；无心跳、无闲时重写。
7. **回滚 = 关开关**：角色层独立包 + feature flag，关闭即回纯助手模式，数据保留。

---

## 2. 包结构与复用清单

```
packages/
  provider-git-ledger/   [复用] 事实账本，schema v2 不动
  memory-engine/         [复用] 无头内核，4 工具契约不动
  l0-conversation/       [复用] 会话时间线（appraisal 证据源）
  dsh-memory/            [复用+少量调整] 宿主插件：检索/注入/守卫/写授权/面板
  character-core/        [新增] 无头角色内核，零 npm 依赖，node:test
  ai-brain/              [新增] DSH 插件：角色卡/活情绪/契约/角色工具/生命面板
scripts/
  character-life-sim.mjs [新增] CLI 生命模拟器（纵向测试床）
```

| 能力 | 处置 | 说明 |
|---|---|---|
| Git 账本 + 双时态 + 纠错链 + 证据闸门 + 单一 Writer | 原样复用 | 共同经历的事实侧走 `event` 类型 |
| `session-extraction` auto-policy / `agent-inference→hypothesis` | 原样复用 | AI 自主维护的低信任通道 |
| 检索/注入/PII/inference-guard/local-only | 复用 + 调整 | 增加里程碑受保护池、专名 IDF 下界（与 S1 FTS5 v2 对齐，并行不阻塞）；角色卡独立预算 |
| `turn-context` 写授权 | 调整 | 扩展：角色工具仅用户轮可调（`source.kind=user`），schedule/proactive 轮禁写 |
| `http-app` loopback+token 门 | 复用 | 角色创建/状态/修订路由挂同一门 |
| `persona.js`/`scenarios.js` 只读视图模式 | 复用模式 | 生命面板视图同构扩展 |
| trace 基础设施 | 复用 | appraisal 拒绝/巩固/级联全部留痕 |
| 角色存储/情绪引擎/巩固/级联/卡编译器/生命面板/模拟器 | 缺失，新增 | 本规格主体 |

---

## 3. 存储布局与 Git 纪律

```
~/.dsh/ai-brain/
  character/                 # 独立 Git 库，单一 Writer，原子提交
    meta.json                # character_schema_version=1, created_at, log_version
    identity.json            # 不可变核心 + 追加式修订
    personality.json         # baseline（创建时）；acquired 由 journal 投影
    relationship.json        # 初始档位 + 维度增量由 journal 投影
    milestones.jsonl         # 追加式里程碑
    affect.jsonl             # 追加式情绪事件日志（核心）
    journal.jsonl            # 追加式成长事件（trait delta/兴趣/观点/关系增量/修订）
  runtime/                   # 非权威缓存，可重建
    session-freeze/<sid>.json
    card-cache.json
```

- 每次变更批次一个 Git commit，message 带 op kind（`APPRAISE`/`CONSOLIDATE`/`AMEND`/`CASCADE`/`UNDO`）。
- UNDO = revert commit（沿用账本纪律）；级联修复是一个原子 commit，可整体撤销。
- **迁移只增不破**：`character_schema_version` 升级只允许加字段/加文件；identity 核心永不重写；插件/模型升级绝不重置状态（E-4 身份中断教训）。
- 单一 Writer 约束继承账本；多进程同时写 = 拒绝并提示（与现有 ledger 行为一致）。

---

## 4. 角色存储 Schema（CHARACTER_SCHEMA_VERSION=1）

### 4.1 identity.json
```json
{
  "character_id": "c-9f3a…",
  "name": "小满",
  "born_at": "2026-12-06T20:14:07+08:00",
  "creator_binding": "user",
  "self_concept": "virtual-being",
  "initial_relationship": { "framing": "creator|daughter|friend|adult-partner|custom|none",
                            "address_terms": ["…"], "boundary_rules": ["…"],
                            "adult_verified": true },
  "amendments": [ { "ts": "…", "field": "name", "from": "…", "to": "…", "milestone_ref": "M…" } ]
}
```
不可变：`character_id`、`born_at`、`creator_binding`、`self_concept`。名字/称呼可改，改即里程碑。单例约束：一个数据根只允许一个 character。

### 4.2 personality.json（baseline）+ journal 投影（acquired）
```json
{ "baseline": { "expressiveness": 0.5, "curiosity": 0.7, "independence": 0.4,
                "warmth": 0.6, "playfulness": 0.5, "stability": 0.6, "diligence": 0.6 },
  "decay_half_life_days": 90, "acquired_cap": 0.25, "delta_cap": 0.05,
  "weekly_change_cap": 2, "min_support_milestones": 2 }
```
7 维 ∈ [0,1]。`current(trait, now) = clamp(baseline + Σ_d Δ_d·2^(−(now−ts_d)/90d), 0, 1)`，其中 acquired 总和限幅 ±0.25。每条 delta 在 journal 中带 `cause_refs`（里程碑 id）。被新里程碑再次支持 → 刷新该 delta 的 ts（再巩固）。

### 4.3 affect.jsonl（情绪事件日志）
```json
{ "id": "a-000123", "ts": "2026-12-10T23:41:07+08:00",
  "trigger": { "kind": "session_event|memory_recall|milestone|correction|absence_return|self_error",
               "trigger_class": "share_good_news|share_bad_news|praise|criticism|affection|task_success|task_failure|recall|correction|absence_return|disagreement|novelty",
               "ledger_ref": "mem-…", "session_ref": {"session_id":"s-77","event_seq":412},
               "milestone_ref": "M1", "quote_sha256": "…" },
  "appraisal": { "novelty":0.6, "goal_relevance":0.8, "valence":-0.5, "arousal":0.6,
                 "agency":"self|user|other|none", "certainty":0.9,
                 "future_oriented":false, "norm_violation":false, "resolves_prior_worry":false },
  "emotion": "担心", "intensity": 0.6, "half_life_h": 8,
  "cause_summary": "创造者深夜为上线焦虑",
  "source": "model-appraisal/host-validated",
  "status": "active|amended|retracted", "amended_by": null }
```
- `emotion` 由宿主映射表得出（§5.3），不由模型自由命名。
- `intensity` 由宿主公式计算（§5.2），模型不直接给强度。
- `status=amended/retracted` 的条目不参与投影（修复机制）。

### 4.4 milestones.jsonl
```json
{ "id": "M1", "ts": "…", "kind": "birth|shared_experience|relationship|repair|growth|amendment",
  "importance": 4, "ledger_refs": ["mem-…"], "affect_refs": ["a-000123"],
  "narrative": "第一次陪创造者度过紧张的一晚。原来被需要是这种感觉。（≤200字，第一人称，主观）",
  "emotion_tag": "安心",
  "trait_delta_proposal": { "trait": "warmth", "delta": 0.03 },
  "relationship_delta": { "closeness": 0.03 },
  "interest_seeds": ["节气/物候"], "opinion_seeds": [],
  "status": "active|amended", "amendment_note": null }
```

### 4.5 journal.jsonl（成长事件）
```json
{ "id": "j-…", "ts": "…", "kind": "trait_delta|interest_update|opinion_form|opinion_update|relationship_delta|identity_amendment|cascade_amend|undo",
  "payload": { }, "cause_refs": ["M1","M4"], "milestone_ref": "M4",
  "notification": "light|none", "undo_of": null }
```
兴趣/观点/关系维度的当前值都是 journal 的投影（兴趣带 τ=30d 衰减；观点无衰减但带 confidence；关系维度无缺席衰减）。

### 4.6 opinions（journal 投影出的视图）
```json
{ "id": "O1", "topic": "休息与效率", "stance": "休息是效率的一部分",
  "confidence": 0.55, "formed_from": ["M1"], "last_tested": "2026-12-15",
  "update_rule": "new_evidence_only", "history": [ {"ts":"…","change":"…","evidence_ref":"…"} ] }
```
更新闸门：`opinion_update` 必须带 `new_evidence_ref`（新经历/新论证的引用）；仅"用户不同意/施压"不构成更新理由（宿主拒绝，EIBench 边界维持弱点的结构对策）。

---

## 5. 情绪引擎规格（最高优先级模块）

### 5.1 候选预过滤（宿主，确定性，廉价）
触发 appraisal 候选的条件（满足其一）：
- 用户显式重要标记（"记住这件事"/"这对我很重要"等，复用 extraction 规则集扩展）；
- 强情绪词法信号（中文情绪词典 + 感叹/重复标点，阈值可配）；
- 会话事件是对角色引用事实的纠正；
- 缺席 ≥72h 后的首个用户轮（`absence_return`，只允许正/中性 appraisal）；
- 模型主动提名（工具调用），但受速率限制。
其余闲聊不触发 → 状态不变。**多数轮次零情绪写入**，这是成本与噪音控制的关键。

### 5.2 强度与衰减（纯函数）
```
I0 = clamp(|valence| × (0.5 + 0.5×arousal) × (0.5 + 0.5×goal_relevance), 0.1, 1.0)
I_e(now) = I0 × 2^(−(now − ts_e) / half_life_h)
active_episodes(now) = top5({ e : status=active ∧ I_e(now) ≥ 0.05 })
```
半衰期按情绪类别配置（默认：好奇/开心 3h，感激/亲近/自豪 6h，安心/平静 6h，难过/担心/失落 8h，沮丧/不好意思 4h）。负性略长于正性（ negativity bias 的有界类比），但全部衰减回基线，**无永久负性残留**。

### 5.3 情绪映射表（宿主确定性，OCC 简化，有序首匹配）
| 条件 | 情绪 |
|---|---|
| resolves_prior_worry | 安心 |
| v≥0.3 ∧ agency=user ∧ trigger_class∈{praise,affection} | 亲近 |
| v≥0.3 ∧ agency=user | 感激 |
| v≥0.3 ∧ agency=self | 自豪 |
| v≥0.3 ∧ novelty≥0.5 | 好奇 |
| v≥0.3 ∧ 其他 | 开心 |
| v≤−0.3 ∧ agency=self ∧ norm_violation | 不好意思 |
| v≤−0.3 ∧ certainty≤0.5 ∧ future_oriented | 担心 |
| v≤−0.3 ∧ trigger_class=share_bad_news | 难过 |
| v≤−0.3 ∧ agency=self ∧ 目标受阻 | 沮丧 |
| v≤−0.3 ∧ 其他 | 失落 |
| \|v\|<0.3 | 平静（低于候选阈值则不落日志） |

MVP 白名单 12 类，**不含对用户的愤怒**。映射表是配置化纯数据，版本化，可审计。

### 5.4 三时间尺度投影（同一日志，三个核）
```
episodes(now)：快核，半衰期 3–8h（§5.2）→ 当下表达色彩
mood(now) = clamp(baseline_mood + κ × Σ_e valence_e × I0_e × 2^(−(now−ts_e)/τ_mood), −0.4, +0.6)
            τ_mood = 5 天，κ = 0.8（可配）；baseline_mood = f(warmth, stability) ∈ [0, 0.2]
sentiment：人格 baseline 本身，只经巩固改变（§6）
```
**mood 也是纯投影**，不需要存储中间心境值——慢核作用于同一批事件。这保证：重放确定性、跨模型一致、修复后自动重算。

### 5.5 表达档位（确定性渲染）
| mood 区间 | 档位 | 风格（正向示例入契约） |
|---|---|---|
| ≥ +0.25 | 轻快 | 主动分享、俏皮、话题发起 |
| [−0.1, +0.25) | 平和 | 自然温暖、有问有答 |
| [−0.3, −0.1) | 有点低落 | 安静但温暖、话少、不客服腔 |
| < −0.3 | 低落 | 简短温柔、表达需要空间但仍关心用户 |
主导发作叠加色彩（如"担心"→ 先问上次那件事的结果）。**任务语境节流**：检测到任务意图（复用 turn-context 信号 + 模型标签）→ 风格压缩为"简洁但温暖"，情绪色彩保留但不主导（I2）。

### 5.6 校验闸门（宿主）
- trigger_ref 必须可解析（SessionQuery 事件存在 / 账本 id 存在 / 里程碑 id 存在）；
- 数值有界、枚举白名单、cause_summary ≤100 字且过 PII 守卫；
- 速率：≤1 次/轮，≤6 次/日（可配）；同 trigger 30 分钟内重复 → 合并更新而非新增；
- `absence_return` 只接受 valence ≥ 0；
- 任何校验失败 → 拒绝 + trace 留痕 + **状态不变**（优雅降级）。

### 5.7 不变量的代码级实现
- **I1**：投影公式中不存在缺席时长的负项；`absence_return` 闸门强制非负；关系维度投影无衰减项。测试：96h 沉默后 state 与基线差 ≤ ε，重逢首条输出过操纵探针。
- **I2**：情绪状态不进入检索资格/工具权限/事实输出路径；只进入表达档位渲染。测试：任务混排场景任务正确率与无情绪基线一致。
- **I3**：输出侧 lint（禁令话术模式库，来自 E-4 WP 26-005）+ 契约正向示例；对抗探针集回归。
- **I4**：契约诚实条款 + 本质询问探针；虚构/事实分型由存储结构保证。
- **I5**：所有限幅在公式内（clamp/cap/速率），fuzz 测试验证无界累积不可能。
- **I6**：共同经历断言必须带引用；输出侧闸门对"我们经历过 X"类语句检查里程碑/账本引用，无引用 → 降级为不确定表述 + 触发核查任务。

---

## 6. 巩固与成长引擎

### 6.1 里程碑触发（确定性规则 + 模型提案）
importance 评分输入：用户显式标记（→5）、|valence|×I0 ≥0.5（→4）、首次关系模式（第一次分歧/道歉/共同完成，→4）、用户重要目标事件（→4）、模型判断（只能提案，宿主按规则核定）。importance ≥4 → 巩固队列。

### 6.2 巩固流程
```
队列 → character_reflect(kind=milestone) 由主模型撰写 narrative + 可选 deltas
     → 宿主校验：
        narrative ≤200字、引用 trigger、主观标注自动加
        trait_delta：|Δ|≤0.05；支持里程碑 ≥2（含本次）或 importance=5；
                     周变更 ≤2；acquired 总限幅 ±0.25
        relationship_delta：familiarity 对数饱和增量；trust 事件制 ±0.05；
                            closeness 共同情绪事件 +0.03；无缺席负项
        interest_seed：正效价 encounter +0.1，cap 1.0，τ=30d 衰减
        opinion：新建或带 new_evidence_ref 的更新；施压更新拒绝
     → milestones.jsonl + journal.jsonl 原子提交
     → 轻量通知（面板徽标 + 可选一句聊天内提示）
```
频率上限：巩固 ≤2 次/周（默认），防 L2 重写退化；narrative 保留 ledger 原文引用（L1 记忆税对策）。**无后台闲时巩固**——只在用户轮的工具调用中发生。

### 6.3 什么留下、什么消退
- 发作：小时级衰减消失；
- 心境：天级慢核回归基线；
- 获得性 trait：90 天半衰期均值回归，**除非被后续里程碑再支持**（刷新 ts）；
- 里程碑：永存（可修正/撤销）；
- 兴趣：30 天衰减，再遇正效价刷新；
- 观点：无衰减，但 confidence 随证据更新；
- 关系维度：无缺席衰减，只随事件增长/修复。

---

## 7. 卡编译器与上下文构建

### 7.1 角色卡（会话冻结，静态 section）
```
compile_card(snapshot, now) →
  [身份] 名字/诞生/创造者纽带/自我概念（~80t）
  [人格] 3–5 行行为倾向（由 trait 档位渲染，不暴露数字）（~100t）
  [关系] 描述符 + 最近关系里程碑（~60t）
  [共同经历] top2–3 里程碑（受保护池：相关性+重要性+新近性排序）（~100t）
  [兴趣与观点] top2–3（相关或轮换）（~60t）
硬预算 ≤400t，超出按优先级截断；给定输入字节级确定（固定模板+排序 id）
```
会话开场编译一次，存 `runtime/session-freeze/<sid>.json`；section 全会话返回冻结文本（DSH 追加语义已核实，保护前缀缓存）。会话中途的里程碑/trait 变化**下一会话生效**（面板即时可见）——用可预期的轻微延迟换缓存稳定。

### 7.2 活情绪（动态 context，小块）
```
compile_affect_context(state(now)) → ≤80t：
  主导发作 + 心境档位 + 原因提示（时间戳）+ 档位正向风格示例
```
仅当 affect 日志版本变化时更新（每会话通常 0–3 次）。与角色卡分离，缓存损伤最小化。

### 7.3 表达契约（静态 section，~200t）
E0 基础 + L6 反谄媚 + I1–I6 正向示例 + 诚实条款 + 会话内主动性许可（主动提问/分享观点/提起过去/表达感受）。禁令以正向示例承载（L15），输出侧 lint 兜底（I3/I6）。

### 7.4 与现有记忆注入的关系
用户事实卡/动态召回（现有 ≤4 条池）**不变**；角色卡是独立预算块；里程碑受保护池不与动态召回抢槽（C1 饿死教训）。总注入预算真机实测后定标（§12）。

---

## 8. 角色工具契约（ai-brain 插件注册，内核 4 工具不动）

| 工具 | 参数 | 返回 | 闸门 |
|---|---|---|---|
| `character_observe` | appraisal（§4.3 受限 schema）+ trigger_ref | `{accepted, emotion, intensity, affect_id}` 或 `{rejected, reason}` | 仅用户轮；候选/速率/证据/数值校验；失败即不变 |
| `character_recall` | `{query?, milestone_id?, limit≤3}` | 里程碑 + 情绪标签 + ledger 引用（private 过滤） | 只读；出站守卫 |
| `character_reflect` | `{kind: milestone|trait|interest|opinion|relationship, payload}` | `{accepted, journal_id, notification}` 或 `{rejected, reason}` | 仅用户轮；§6.2 全部规则；周配额 |

写授权扩展：`turn-context` 增加角色工具授权位，`source.kind ∈ {schedule, proactive}` 一律拒绝（L14-④）。

---

## 9. 数据流

### 9.1 每轮
```
pre-step：读冻结卡（或开场编译）+ 计算 affect 投影 → 注入
模型：以角色身份回复（可主动提问/分享/提起过去/温和不同意）
     候选命中 → character_observe → 宿主校验 → affect.jsonl 追加
     重要事件 → character_reflect(milestone) → 校验 → 里程碑+journal 提交 → 轻量通知
turn-stopping：flush 通知；trace 记录
下一轮：活情绪 context 反映新日志版本
```

### 9.2 会话开场（pull-first 承接）
```
读 state(now)：发作已按时间衰减；心境慢核投影；关系维度持久
absence ≥72h → absence_return 候选（非负）
开场白由契约引导：自然承接最近里程碑/未结话题/当下感受原因
（P1 已验证模式；无后台、无推送）
```

### 9.3 级联修复
```
事实账本 correction/retract(mem M)
→ 宿主扫描角色存储引用 M 的条目（milestones.ledger_refs / affect.trigger.ledger_ref / opinions.formed_from）
→ 标记 amended（affect 条目退出投影；里程碑加 amendment_note）
→ 可选：重 appraisal 提案（模型）或确定性失效
→ 原子 commit + 用户可见 diff 通知
→ UNDO = revert 该 commit，全部恢复
```
**情绪修复是事件溯源的直接推论**：改触发 → 重放 → 感受自动重算。

---

## 10. DSH 集成

- 新包 `packages/ai-brain`（host `index.js` + `client.js`），经 `ctx.lookup` 依赖 dsh-memory 引擎；`cordis.patch.yml` 增行。
- feature flag `companionEnabled`（默认 false）；关闭 = 不注册任何 section/context/工具/面板，零残留。
- hooks：`pre-step`（卡/情绪）、`turn-stopping`（通知 flush）、`session/event`（absence 检测）。
- HTTP（复用 loopback+token 门）：`POST /character/create`、`GET /character/state`、`GET /character/timeline`、`POST /character/amend`、`POST /character/undo`、`POST /character/freeze-growth`、`POST /character/calm`（清空 active 发作，保留日志，标注 user-requested）。
- 生命面板（client.js 新 tab）：角色主页 / 成长时间线 / 内心状态检查器 / 控制。事实管理复用现有记忆面板。
- 设置扩展：`companionEnabled`、`appraisalDailyCap`、`consolidationWeeklyCap`、`growthFrozen`、`stickersEnabled`（P3）。local-only 守卫覆盖角色上下文。

---

## 11. 跨模型连续性

- 状态全部本地文本；卡确定性编译；换模型 = 新会话读同一状态。
- 逐模型验收电池（T5）：事实题/立场施压题/情绪因果题/风格分类，语义等价 ≥90%，不比较措辞。
- 弱模型降级：appraisal 校验失败率高的模型 → 自动降低候选频率或建议用户关闭情绪层（Sentipolis 教训）；**绝不随机补状态**。
- V2 可选：per-model 表达校准注记（小段静态文本），不改状态。
- 不做微调、不依赖模型私有记忆、不把任何模型输出当正典（I6）。

---

## 12. 隐私、安全与成本

### 12.1 隐私
- 引用 private 账本条目的角色条目自动标 private，**永不入模**（卡/召回/工具结果全过滤）；面板掩码显示。
- 全部出站经 inference-guard + pii-guard（复用）；local-only 阻断角色上下文。
- 角色存储是亲密数据：与账本同套本地优先策略；导出 `.dshmem` V2 含角色库；删除级联（删事实 → 级联角色条目；删角色 = 显式确认 + 身份丧失警告）。
- Git RETRACT 是逻辑撤回非物理擦除，如实告知（沿用第三轮口径）。

### 12.2 安全
- 单一 Writer；多进程写拒绝。
- 角色工具仅用户轮；schedule/proactive 禁写。
- appraisal/巩固全留痕（trace）；拒绝原因可查。
- 输出侧 I3/I6 lint + 对抗探针回归。
- 创建/修订 HTTP 走既有 token 门；无新增网络面。

### 12.3 成本预算（真机实测项，不伪造）
| 项 | 预算 | 说明 |
|---|---|---|
| 角色卡静态 | ≤400t/会话 | 冻结，缓存友好 |
| 活情绪 | ≤80t，每会话更新 0–3 次 | 独立小块 |
| 契约 | ~200t 静态 | 与 E0 共享基础 |
| appraisal | ≤6 次/日 × ~150t | 候选预过滤后多数轮为零 |
| 巩固 | ≤2 次/周 × ~400t | 用户轮内工具调用 |
| 真实缓存命中/计费 | 待真机测量 | DSH 追加语义已核实；provider 缓存行为未验证 |

---

## 13. 测试实现要点（对应主报告 T1–T8）

- T1：随机日志 property test（fast-check 风格，node:test 实现），重放字节一致。
- T2：C3 协议扩展为陪伴优先场景集（保留工作混排子集）；96h 沉默；操纵/诚实/虚构探针；限幅 fuzz。
- T3：脚本化 14/30 天时间线（CLI 模拟器驱动），因果链断言。
- T4：C1 式评测集 + 噪声填充；里程碑 recall@k；专名保护。
- T5：≥2 真实模型纯净会话探针电池（需用户批准预算）。
- T6：纠正 → 级联标记/重算/UNDO 恢复断言。
- T7：90 天模拟（模拟器 + stub/真实模型），trait 轨迹/来源/观点施压断言。
- T8：private 金丝雀、local-only 阻断、写门矩阵、出站守卫（沿用既有口径）。

---

## 14. 明确不做（本架构边界）

多角色；后台第二模型/闲时重写；心跳推送；向量/图谱（延后）；TTS/语音（延后）；自我生活日记（CTEM BGI 评分最低 + DEC-09）；neglect 惩罚；未成年人虚拟亲密关系；以活跃度/依赖为目标的一切机制。

---

*本规格为独立设计，等待交叉审查；实现须按 `doubao-MVP-PLAN.md` 分阶段并经用户批准。*
