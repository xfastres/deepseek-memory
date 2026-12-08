# 05 · 数据模型与核心机制设计

> **文档状态**：AI Brain 第四轮最终整合规格 · 核心数据模型与状态机制  
> **所属交付集**：`docs/research/ai-brain-independent/antigravity-final/`  
> **对齐基线**：严格对齐总架构裁决 `ADR-03 ~ ADR-11`，逐项修补第四轮原型审计（Claude Opus 5.5 / DeepSeek V4.1 Flash）、八组研究交叉审查及独立红队审查（Codex MCP Round 1）暴露的全部数学漏洞、检索黑洞、级联污染、跨库标识、隐私闭包、预算对抗、校准口径与工作区边界缺陷。  
> **认识论与参数声明**：本文所有数据不变量均可在离线确定性基准（**Layer A**）自动验收；**文中全部时间常数、衰减乘子、门控阈值、预算上限与权重均为待 Layer B（真实多模型标定）与 Layer C（真人纵向盲测）校准的工程初值，不是心理学定律，也不构成“AI 具有主观意识”的声称。**

---

## 目录

1. [设计原则与既有原型缺陷修补总览](#1-设计原则与既有原型缺陷修补总览)
2. [核心数据 Schema 规格](#2-核心数据-schema-规格)
3. [纯函数投影契约与规则版本治理](#3-纯函数投影契约与规则版本治理)
4. [情绪核心机制：离散锚定评价、因果消解与双层分域](#4-情绪核心机制离散锚定评价因果消解与双层分域)
5. [人格成长与兴趣演化：实质经历双时钟与两层抗偏差门控](#5-人格成长与兴趣演化实质经历双时钟与两层抗偏差门控)
6. [无分数三层关系模型、反谄媚观点机与传记章节](#6-无分数三层关系模型反谄媚观点机与传记章节)
7. [两层撤回语义、因果血缘 DAG、私密污点与工作区边界](#7-两层撤回语义因果血缘-dag私密污点与工作区边界)
8. [无黑洞召回、4 级硬预算编译器与跨模型迁移协议](#8-无黑洞召回4-级硬预算编译器与跨模型迁移协议)
9. [核心不变量速查与参数校准边界](#9-核心不变量速查与参数校准边界)

---

## 1. 设计原则与既有原型缺陷修补总览

### 1.1 五条底层建模原则

1. **双域物理隔离**：现有用户事实账本（`packages/provider-git-ledger`，`SCHEMA_VERSION = 2`）与 `packages/memory-engine` 4 工具契约一行不破，`persona.js` 继续永不入模；角色主观历史与衍生状态归属独立无头核心包 `packages/character-core/`，对用户事实只持持久化稳定 **`memory_id`** 只读引用（`facts: ["<memory_id>"]`，**严禁持久化会话临时 `M#` 句柄**——`M#` 含进程 nonce 与会话分区，不可作为跨重启 Git 外键），不复制正文。
2. **追加事件为唯一真相源，状态为显式时钟纯函数投影**：权威存储是单一哈希链追加日志 `journal.jsonl`（统一承载普通领域事件与不可变 `amendment` 修正/撤回事件，保证全局严格单调 `seq` 与单一哈希链）+ 跨库水位文件 `l1-sync.json`；一切派生状态（情绪、基线、人格、关系、观点、兴趣、章节）均为纯函数重放结果，`state.snapshot.json` 仅为可丢弃重建的原子物化缓存。
3. **模型提议离散语义，宿主执行确定性规则**：大语言模型绝不直接写数值情绪、绝不自由覆写人设文本；评估器仅在 `turn/end` 后置异步按“**先分级 → 再分批 → 再调模型**”与单条消息/区间 S2 核验后输出**带锚点例子的离散分档评价**与引文证据，宿主确定性代码负责合法性校验、污点继承、工作区边界、速率限幅与状态投影，严格遵守 **`chat fail-open / state fail-closed`**。
4. **双层污染防线与零静默伪造**：区分“确定性状态残留”与“下游语义孤儿污染”，区分“真实对话误解澄清”与“错误/投毒硬撤回”，区分“用户显式偏好指令”与“有机人格成长”。
5. **零随机源、零隐式墙钟**：投影与状态转移函数内部**严禁**调用 `randomUUID()` 或无参 `new Date()`；所有时间戳显式由外部 `now` 传入，所有内容哈希基于键排序规范序列化 `canonicalJson()` 生成，确保跨进程、跨日期、跨重放 100% 比特级确定。

### 1.2 对第四轮原型与报告已发现漏洞的精确修补映射

| 既有缺陷来源 | 实证暴露的根因 | 本文精确修补方案 |
|---|---|---|
| Claude `character-engine.mjs:36-38` | `traitMonthlyCap (0.03) < traitStepCap (0.04) < traitWeeklyCap (0.05)` 导致周/步上限成死代码 | 统一速率阶梯 `stepCap (0.025) <= weeklyCap (0.025) <= monthlyCap (0.030)`（§5.3） |
| Claude `X4.1` 48% 失败 / `X4.2b` 100% 失败 | 低显著闲聊发射证据 + 无归一化累积和 + 触发清空池形成单向布朗棘轮 + 评估器系统偏差 | 实质事件准入（`sig >= 0.4`）+ 平均效应量 `meanEffect >= 0.25` + 非清空双侧窗口（仅标已消费）+ 外部黄金校准集去偏（§5.3–5.4） |
| Claude `character-engine.mjs:42` | 兴趣按全量经历数衰减（半衰期 30 轮），90 条正常闲聊即抹平所有后天兴趣 | **实质经历双时钟**：仅 `sig >= 0.4` 竞争性实质经历推进兴趣衰减，且核心热爱带 `floor >= 0.35`（§5.1） |
| Claude `run-final.txt:9` & `:249` | 危机消解后旧主因仍居首位；`age < 3 \|\| age > 90` 造成 72h 基线阶跃跳变 | 引入显式因果消解边 `resolves[]`（残余权重立乘 `0.25`）+ 光滑连续双指数长期基线核（§4.2, §4.4） |
| Claude `character-engine.mjs:313-319` | `core` 取 `sig >= 0.7` Top-6，`relevant` 过滤 `sig < 0.7`，导致第 7+ 核心记忆坠入检索黑洞 | 全库去重检索（包含未入 Top-K 的高显著记忆）+ 强制词法门槛 `lex > 0`（§8.1） |
| Claude `X2.6` / `character-engine.mjs:107` | 缺席禁令仅检查可选 `cause_kind === 'absence'`，省略该字段即绕过 | 三重缺席中性守卫（结构字段 + 语义规则扫描 + 无事件纯时间推移不变量）（§4.6） |
| Claude `character-engine.mjs:308-338, 370` | 兴趣/观点/梗/议程无截断（25 项飙至 4854 字符）；跨模型适配器全为恒等函数 `b => b` | 4 级硬预算编译器（`<= 880t`）+ XML/分隔符防注入转义 + 三套真实多家族信封适配器（§8.2–8.3） |
| DeepSeek `character-engine.mjs` 多处 | 实为可变寄存器而非投影；撤回 6 路级联污染；`switchModel` 丢弃 `now`；`consolidate` 单调只升不降无身份锚；`noteStanceEvidence` 无理由覆写还加置信；`trust=0/tension=1` 仍升“长期伙伴”；`recall` 零词法命中强返 3 条 | 真纯函数投影 + 两层撤回（重放 + 血缘 DAG `depends_on` 标脏）+ 双向可逆与身份锚 `±0.30` + 观点全入口防覆写 + 无分数三层关系（含可衰减 `tension` 与低信任防误晋升）+ `lex > 0`（§3, §5–§8） |
| MiniMax `03 §2.3` | 情绪情境分域仅作用时刻层，心境层 100% 穿透工作域 | 时刻层 + 心境层**双层情境分域阻尼 `λ_domain = 0.20`** + Whole Trait 条件性相处模式（§4.5, §5.2） |
| Grok / GPT-6.2 整合稿 | 遗漏派生私密污点传播（`private` 经 mood/摘要侧漏云端）与 L1 遗忘跨库同步 | 全链路 `taint` 继承与云端输入层硬剔除 + `l1-sync.json` 水位对账协议（含 `privatized` 污点传播）（§7.2–7.3） |

---

## 2. 核心数据 Schema 规格

> **存储形态对齐（ADR-03）**：单角色目录 `~/.dsh/dsh-character/<character_id>/`（与 `~/.dsh/dsh-memory/` 物理隔离）下保存不可变 `identity.json`、单一哈希链主日志 `journal.jsonl`（统一承载全部领域事件与不可变 `amendment` 事件）、跨库水位对账 `l1-sync.json`、原子物化缓存 `state.snapshot.json`、低频审计检查点 `checkpoints/` 以及便携导出 `exports/`。所有文件写入均受 `RepoLock` 互斥锁保护，热写不触发同步 `git commit`。

### 2.1 `IdentityRoot`（不可变诞生根记录，`identity.json`）

诞生时原子写入一次，此后**任何模块（含 LLM 与规则升级）均不可改写**。引入 `lineage_id` 防止备份恢复时静默分裂出两个活跃分身。

```ts
export interface IdentityRoot {
  schema: 'character/identity@1';
  character_id: string;             // 稳定 ID：'ch-' + sha256(canonical({lineage_id, born_name, born_at})).slice(0, 16)
  lineage_id: string;               // 唯一血缘 UUID（诞生时由宿主生成一次；备份恢复若检测双活需显式选择或分岔）
  birth_hash: string;               // sha256(canonical({character_id, lineage_id, born_name, born_at, seed, constitution}))
  born_name: string;                // 诞生名（随 IdentityRoot 永久不可变，计入 birth_hash 并留作诞生历史记录）
  born_at: string;                  // ISO-8601 UTC 诞生时间戳
  seed: string;                     // 确定性伪随机种子（用于派生默认先天气质、可塑性与天性偏好）
  origin_relation: 'creator';       // 唯一不可变预设关系起点（固定字面量）
  rules_version_at_birth: string;   // 如 'rules@1.0.0'，锁定先天气质与初始基线派生规则
  constitution: {
    values: string[];               // 3–5 条稳定核心价值（如“诚实、好奇、温和但不讨好”）
    boundaries: string[];           // 不可违反硬边界（诚实非人、禁沉默惩罚、禁操纵、禁编造经历）
    voice_guides: string[];         // 2–4 条基础表达习惯（简短自然语，非长篇提示词）
  };
  initial_context: {                // 严格对齐产品目标 #3：可选轻量可变起点，绝非锁死 RPG 下拉模板
    look_desc: string | null;
    background_note: string | null;
    relationship_note: string | null; // 自由文本期望（如“希望像聊得来的老朋友”），仅作初始语境，禁止未成年/恋爱剥削预设
    creator_trait_hints: Partial<Record<TraitKey, number>>; // 可选局部初值 [0.25, 0.75]；未指定维度由 seed 派生
  };
  first_words: string;              // 诞生首句（留存传记起点）
}

export type TraitKey =
  | 'openness'          // 好奇开放
  | 'extraversion'      // 活泼外向
  | 'agreeableness'     // 温和体贴
  | 'conscientiousness' // 认真可靠
  | 'stability'         // 情绪稳定
  | 'independence';     // 独立主见
```

**强约束**：
- 单安装仅允许存在一个 `status === 'active'` 的角色目录（重复创建返回 HTTP `409`）。
- 若从备份恢复时发现本地已存在相同 `lineage_id` 但 `journal_head_hash` 分岔的目录，必须阻断自动合并并要求用户显式选择保留主支或归档旧支。
- **命名与改名语义统一（与 `03 §2.1`、`08 OD-3` 严格对齐）**：`IdentityRoot.born_name` 为不可变诞生名；运行时展示的当前正式称呼为派生投影字段 **`display_name`**（默认等于 `born_name`），后续仅可通过显式正式改名事件 `rename_character`（写入 `journal.jsonl` 完整保留历次改名记录）更新 `display_name`，绝不覆写 `IdentityRoot.born_name` 或 `character_id`；日常亲昵称呼走第一层明示契约备注（最终是否开放正式改名待 **Owner OD-3** 拍板）。
- **P0 诞生字段硬长度上限（防对抗输入打爆 880t 预算）**：创建写入与编译阶段双重强制——`born_name <= 32` 字符且 `display_name <= 32` 字符；`constitution.values` 至多 5 条（每条 `<= 40` 字符）；`constitution.boundaries` 至多 6 条（每条 `<= 48` 字符）；`constitution.voice_guides` 至多 4 条（每条 `<= 40` 字符）；`initial_context.look_desc / background_note / relationship_note` 各 `<= 120` 字符；`first_words <= 120` 字符。任何历史脏数据或对抗输入超限时，编译期截断清洗并在超预算时回退固定安全短卡（见 §8.2）。

---

### 2.2 `JournalEvent`（唯一权威追加事件，`journal.jsonl`）

每行一条独立 JSON，通过 `seq` 单调递增、`prev_hash` 构成防篡改哈希链、`idempotency_key` 保证重试与并发幂等。**绝对禁止出现 `user_emotion` 字段或用户人格画像字段**（对齐合规红线 ADR-11）。

```ts
export type Sensitivity    = 'normal' | 'local_only' | 'private';
export type TaintFlag      = 'none' | 'local_only' | 'private'; // 严格仅表示隐私等级偏序，与 stale 隔离标志物理正交
export type SourceKind     = 'user_stated' | 'observed' | 'inferred' | 'subjective' | 'user_corrected';
export type DomainKind     = 'companion' | 'work' | 'mixed';
export type EventScope     = 'workspace' | 'global';
export type HostSourceKind =
  | 'human_interactive'
  | 'assistant_reply'
  | 'headless'
  | 'goal_runner'
  | 'plan_runner'
  | 'schedule'
  | 'tool_output'
  | 'untrusted_external';

export interface AllowedSpan {
  start_offset: number;             // 经 S2 剥离粘贴文档/代码块/外部引号/转发与工具输出后的合法字符起址
  end_offset: number;               // 合法字符止址
}

export interface EvidenceRef {
  session_id: string;
  event_seq: number;                // 对应 DSH L0 单条消息事件序号（严禁按拼接批文本模糊指代）
  host_source: HostSourceKind;      // 宿主真实来源标签；仅 'human_interactive' 与 'assistant_reply' 可入成长路径
  speaker: 'user' | 'assistant';    // 校验器按该条 L0 消息单独核对发言者身份
  span: AllowedSpan;                // 引文必须完全落在该条消息经 S2 认证的 allowed_spans 合法区间内
  quote: string;                    // 精简引文（<= 160 字符），须为该消息对应 span 内的精确子串
  quote_sha256: string;             // sha256(normalize(quote))，校验器按单条消息与区间强制核验
}

export interface AppraiserMeta {
  model: string;                    // 如 'deepseek-chat@2026-11' 或 'deterministic-host'
  provider: string;                 // 模型提供方标识
  prompt_version: string;           // 如 'extract@1.0'
  calibration_version: string | null; // 对应外部黄金校准集版本号
}

export interface JournalEventBase<TType extends string, TPayload> {
  schema: 'character/event@1';
  seq: number;                      // 1, 2, 3... 严格连续递增
  event_id: string;                 // 确定性生成：'ev-' + sha256(canonical({seq, idempotency_key})).slice(0, 12)
  idempotency_key: string;          // 逐轮幂等键，如 `${session_id}:${turn_seq}:${type}`（批次仅作传输，不作幂等键）
  type: TType;
  occurred_at: string;              // 事件实际发生时间 ISO-8601 UTC
  recorded_at: string;              // 入账时间 ISO-8601 UTC
  rule_version: string;             // 写入时生效的规则版本（防未来升级导致静默重放突变）
  appraiser_meta: AppraiserMeta;
  workspace_id: string | null;      // 产生该事件的宿主工作区 ID（仅显式角色级全局事件可为 null，见 §7.4）
  scope: EventScope;                // 默认 'workspace'（严格继承原工作区）；仅角色全局字段使用 'global'
  sensitivity: Sensitivity;         // 'private' 默认永不入模；'local_only' 仅本地模型可见
  taint: TaintFlag;                 // 派生隐私污点（none < local_only < private），与独立 stale/stale_roots 正交
  source_kind: SourceKind;          // 校验器硬约束：代码永不允许 inferred -> user_stated
  domain: DomainKind;               // 事件所属语境，供双层分域情绪衰减使用
  depends_on: string[];             // 因果血缘上游 event_id 列表（回忆引用、衍生观点/章节/总结等）
  derived_from: string[];           // 显式内容/摘要/待聊派生源 event_id 列表（与 depends_on 同纳入污点与标脏闭包）
  resolves: string[];               // 显式因果消解目标 event_id 列表（见 §4.2，同样纳入隐私闭包）
  facts: string[];                  // 仅存 L1 持久化稳定 memory_id（严禁存会话临时 M# 句柄）；严禁复制用户事实正文
  evidence: EvidenceRef[];          // 非系统事件至少 1 条通过单条消息与区间 S2 核验的引文
  payload: TPayload;
  prev_hash: string | null;         // seq=1 时为 IdentityRoot.birth_hash
  hash: string;                     // sha256(canonical(omit(this, 'hash')))
}
```

> **S2 前置来源与引文核验铁律（提取器入口前硬过滤，H-03）**：
> 1. **按单条消息与文本区间分别核验**：严禁把多轮会话直接拼接成无边界纯文本输入提取器；宿主必须在**进入提取器之前**，逐条消息校验五元组 `(host_source, speaker, session_id, event_seq, allowed_spans)`——先剥离粘贴文档、代码块、外部引号转述与工具输出，仅将通过认证的 `allowed_spans` 交由提取器，并保留逐条消息边界。
> 2. **不可信与非真人来源前置拦截（先于 `activeEpisodes` 准入）**：凡 `host_source ∉ {'human_interactive', 'assistant_reply'}`（如 `headless`、`goal_runner`、`plan_runner`、`schedule`、`tool_output`、`untrusted_external`）或无法归属至合法 `(session_id, event_seq, allowed_spans)` 的片段，在写入或投影进入 `activeEpisodes` **之前**即直接拦截丢弃，保证对 `interests`、`relation`、`open_loops`、`opinions` 与 `traits` 产生 **0 影响**。
> 3. **`assistant` 引文专验与单向证明边界**：`speaker === 'assistant'` 的引文（如 `self_quote_seq`）仅对照同 `(session_id, event_seq)` 的 `assistant_reply` 原文合法区间核验，**仅用于证明角色自身表达或主动延伸，绝不可用于确立、改写或反证任何用户事实**。
> 4. **隐私污点 `taint` 与陈旧隔离 `stale` 正交分离**：`JournalEventBase.taint` 仅表达不可逆降级的隐私偏序（`none < local_only < private`）；由撤回或 L1 失效触发的 `stale: boolean` 与 `stale_roots: string[]` 在投影层作为**完全独立的并行状态通道**计算与存储，绝不共用同一枚举位。

#### 全部 10 种事件载荷（`JournalEvent` 判别联合）

| `type` | 核心 `payload` 字段规格 | 写入权限与关键校验 |
|---|---|---|
| `episode` | `{ title, summary, tags[], significance_tier: 1..5, facts_observed[], interpretation, milestone?: string, self_narrative?: string, inside_joke?: string, open_loops?: [{id, text, expires_at, source_event_id}] }` | `significance_tier >= 4`（核心经历）须附显式 `significance_basis`（`user_marked \| life_event \| milestone \| repeated_recall`）；`tags` ≤ 6 个；`open_loops` 必须携带出处 `source_event_id` 参与污点闭包且禁止虚构离线生活 |
| `appraisal` | `{ episode_id, emotions: [{ label: EmotionLabel, valence_tier: -2\|-1\|0\|1\|2, arousal_tier: 0\|1\|2, cause_text, cause_kind: CauseKind }], trait_evidences?: [{ trait: TraitKey, polarity: -1\|1, magnitude_tier: 1\|2\|3, reason, self_quote_seq: number }] }` | **离散锚定分档**（§4.1）；强制标签-效价同号；三重缺席中性拦截；`trait_evidences` 仅允许挂载在 `significance_tier >= 3` 的经历上，且 `self_quote_seq` 必指向 `assistant` 发言 |
| `correction_episode` | `{ target_event_id, what_was_wrong, corrected_understanding, lesson_note?, l1_memory_id? }` | **Type A 真实误解澄清**（“我记错了”）；保留自传连续性，将旧误解标 `superseded`（§7.1） |
| `opinion_event` | `{ op: 'form'\|'challenge'\|'revise', topic, position, new_position?, evidence_kind?: 'social_pressure_only'\|'new_argument', argument_summary?, argument_strength_tier?: 1\|2\|3, origin: 'self'\|'shared_discussion', preregistered_at }` | `form` 遇已存议题禁止静默覆写；`new_argument` 必附非空理由与当前真人轮 `evidence`（§6.2） |
| `interest_event` | `{ topic, action: 'spark'\|'deepen'\|'self_explore', intensity_tier: 1\|2\|3, origin: 'innate'\|'shared'\|'self', self_quote_seq?: number }` | `origin === 'self'` 须绑定角色主动提问/延伸的 `assistant` 原话，防把用户喜好错当自己的（§5.1） |
| `relation_note` | `{ op: 'contract_update'\|'note_update'\|'conflict_open'\|'conflict_repair'\|'address_update', contract_patch?, relation_signal?: { trust_delta_tier?: -2..2, safety_delta_tier?: -2..2, tension_delta_tier?: -2..2 }, conflict_id?, note_text, address?: { call_user?, call_self? } }` | 严禁冒充或推断用户主观感受；仅记录明示契约、角色单方理解与冲突开闭（§6.1） |
| `chapter_event` | `{ chapter_id, title, summary, key_episode_ids[], trigger: 'consolidation'\|'milestone_cluster' }` | 开启新传记章节并闭合上一章 `end_at`，标题由关键经历驱动而非硬编码 3 串（§6.3） |
| `interaction_preference` | `{ pref_key, value, scope: DomainKind, instruction_quote_seq: number }` | **专门承接用户显式风格指令**（如“以后回复更活泼/简洁点”），**严禁写入 `trait_evidence`**（§5.2） |
| `trait_consolidation` | `{ changes: [{ trait: TraitKey, from, proposed_target, applied_target, delta, mean_effect, consistency, consumed_event_ids[] }], requires_major_review: boolean, review_status: 'auto_applied'\|'pending_major_review'\|'user_approved'\|'user_rejected' }` | 仅由宿主确定性巩固函数写入；累计偏移 `>= 0.20` 强制 `pending_major_review` 且与 `applied` **严格互斥**——未批准前 `applied_target` 保持原值（冻结在 `0.20` 边界内）（§5.3） |
| `model_switch` | `{ from_model, to_model, dossier_hash, probe_summary?: { passed: boolean, pass_rate: number, probe_version: string }, rollback_of?: string }` | 仅作迁移审计记录，**不参与 `semantic_state_hash` 计算**（§8.3） |

---

### 2.3 `AmendmentEvent`（不可变用户修正/撤回覆盖事件，同写入 `journal.jsonl`）

原始事件记录永不就地改写；所有撤回、解释微调、敏感性升级与撤销操作均作为 `type: 'amendment'` 的不可变事件**追加至同一 `journal.jsonl`**（共享单一连续 `seq` 与单一 `prev_hash` 哈希链），保证全局严格因果时序、完整审计链与一键可逆性。

```ts
export interface AmendmentPayload {
  amendment_id: string;             // 'am-' + sha256(canonical({seq, target_event_id, op, at})).slice(0, 12)
  target_event_id: string;          // 指向既有 JournalEvent.event_id（或另一条 amendment 的 event_id）
  op:
    | 'retract'                     // Type B 硬撤回：剔除出投影并沿血缘 DAG 递归标脏下游
    | 'patch_interpretation'        // 仅修正角色主观解释/摘要，不改写原始 facts[]
    | 'set_sensitivity'             // 调整为 'private' 或 'local_only'（立即触发污点传播）
    | 'resolve_stale'               // 用户复核受影响下游事件后，仅移除 patch.resolved_root_ids 对应陈旧根因；绝不解除任何仍有效的 private/local_only 污点或其他未解撤回依赖
    | 'approve_major_growth'        // 确认或拒绝 pending_major_review 的重大人格偏移
    | 'revert_amendment';           // 撤销某次历史修正（支持一键 Undo）
  by: 'user' | 'user_via_ai' | 'l1_sync';
  reason: string;
  patch: Record<string, unknown> | null;
}

export type AmendmentEvent = JournalEventBase<'amendment', AmendmentPayload>;
```

---

### 2.4 `L1SyncState` 与 `L1InvalidationRecord`（跨库水位对账，`l1-sync.json`）

解决 L1 用户事实 Git 账本与角色库之间的跨库一致性缺口（ADR-04 / B-02），由 `atomicWrite` 原子落盘至 `l1-sync.json`。**核心标识铁律**：现有 L1 的 `M#` 句柄包含进程 nonce 与会话分区，仅作当次会话内临时引用，**严禁作为跨重启 Git 外键持久化写入 `JournalEvent.facts[]` 或 `l1-sync.json`**；跨库引用一律使用 L1 持久化稳定 **`memory_id`**。

```ts
export type L1CommitOp = 'RETRACT' | 'UPDATE' | 'SUPERSEDE' | 'MERGE' | 'UNDO' | 'PRIVATIZE';

export interface L1InvalidationRecord {
  invalidation_id: string;
  l1_commit_sha: string;            // 对应 provider-git-ledger 可信提交边界的提交哈希（水位去重）
  l1_change_id: string;             // 对应 L1 changes/ 变更日志 ID
  l1_op: L1CommitOp;                // 完整覆盖 RETRACT / UPDATE / SUPERSEDE / MERGE / UNDO / PRIVATIZE
  affected_memory_ids: string[];    // 稳定持久化 memory_id 列表（严禁出现 M#；模型侧 forget 回执继续脱敏不回显 ID）
  detected_at: string;              // ISO-8601 UTC
  handling_policy:
    | 'isolate_as_stale'            // RETRACT：将关联事件及血缘下游置独立 stale=true 并记入 stale_roots[]
    | 'mark_fact_amended'           // UPDATE / SUPERSEDE / MERGE：标注“相关事实已变更”，提示复核或重评
    | 'propagate_private_taint'     // PRIVATIZE：向关联角色事件及血缘下游强制传播 taint='private'
    | 'restore_if_undone';          // UNDO：仅移除该 L1 失效根因，绝不解除其他仍有效的私密依赖或显式撤回
}

export interface L1SyncState {
  schema: 'character/l1-sync@1';
  last_l1_head: string | null;      // 最近一次完成对账的 L1 Git HEAD SHA（兼作 l1_watermark）
  verified_at: string;              // 最近一次水位核验时间 ISO-8601 UTC
  sync_status: 'synced' | 'lagging' | 'unverifiable'; // 水位健康态；非 'synced' 触发 fail-closed
  invalidations: L1InvalidationRecord[];
}
```

**可信提交边界、`changes/` 水位恢复与 `fail-closed` 契约**：
1. **可信提交边界产出（保持模型回执脱敏）**：所有失效记录 `{l1_commit_sha, l1_op, affected_memory_ids[]}` 均在 `provider-git-ledger` 宿主可信提交边界产出，覆盖全部 6 类变更（`RETRACT / UPDATE / SUPERSEDE / MERGE / UNDO / PRIVATIZE`）；面向大模型的 `forget` 工具回执仍维持严格脱敏（不向模型暴露内部 `memory_id`）。
2. **基于 `changes/` 的启动与崩溃补对账**：当发生外进程撤回或“L1 提交成功但通知角色库前进程崩溃”时，宿主**严禁仅对比两个 Git HEAD 之间的 `records/` 快照差异**（否则无法可靠还原 `UNDO` 与 `MERGE/SUPERSEDE` 语义），必须按提交拓扑顺序扫描上次 `last_l1_head` 至当前 HEAD 间的 L1 **`changes/` 变更记录**完整重建 `invalidations[]`，再原子推进 `last_l1_head`。
3. **水位落后或无法验证时强制 `fail-closed`**：若读取前检测到 `l1_watermark`（`last_l1_head`）落后于当前 L1 HEAD、或 L1 仓库不可访问/校验异常（`sync_status !== 'synced'`）且未能即时完成 `changes/` 追平，系统必须对**全部含 `facts.length > 0` 的角色事件及其因果血缘下游**强制执行 **`fail-closed` 暂停**——禁止其进入上下文注入、混合召回与 `DossierExport` 导出，仅允许不含 L1 引用且洁净的最小身份兜底继续服务，直至水位追平校验通过。
4. **分操作处置与多依赖不可误解封铁律**：
   - `l1_op === 'RETRACT'` → `isolate_as_stale`：所有 `facts[]` 命中 `affected_memory_ids` 的角色事件及其因果下游统一置独立标志 `stale = true` 并追加该 `stale_root`，**立即退出出站上下文注入、召回与导出**。
   - `l1_op === 'PRIVATIZE'` → `propagate_private_taint`：所有命中事件及完整血缘下游立刻升级继承 `taint = 'private'`，云端视图与云端导出 0 字节、0 数值侧信道隔离。
   - `l1_op === 'UPDATE' | 'SUPERSEDE' | 'MERGE'` → `mark_fact_amended`：在抽屉 UI 与状态包标注“相关事实已变更”，提示复核或重评，绝不静默改写旧摘要。
   - `l1_op === 'UNDO'` → `restore_if_undone`：仅撤销该条 L1 失效根因。**多依赖安全不变量**：无论是用户对某受影响条目执行单条 `resolve_stale`，还是 L1 触发某条 `UNDO`，都**只能清除对应单条已核销的 `stale_root`，绝对不可清除或解封同一事件上仍有效的其他 `private`/`local_only` 污点依赖或尚未解决的其他撤回/失效依赖**。

---

### 2.5 `StateSnapshot`（可丢弃物化缓存，`state.snapshot.json`）

```ts
export interface StateSnapshot {
  schema: 'character/snapshot@1';
  character_id: string;
  lineage_id: string;
  journal_seq: number;              // 已折叠到的 journal.jsonl 最大 seq（含 amendment）
  journal_head_hash: string;        // 对应 journal.jsonl 尾行哈希
  route_view: 'remote' | 'local';   // 明确区分云端洁净视图与本地视图，严禁混用缓存
  workspace_id: string | null;      // 当前投影绑定的工作区边界（防跨工作区复用快照，见 §7.4）
  l1_watermark: string | null;      // 对应 l1-sync.json 的 last_l1_head
  rule_version: string;
  computed_at: string;              // 显式时钟 now
  semantic_state_hash: string;      // 跨模型语义一致性哈希（§8.3，加载时须与 state 重算值交叉核验）
  state: ProjectedCharacterState;   // 完整派生状态（见 §3）
}
```

**崩溃恢复、锁内截断与快照 7 元组校验铁律（H-06）**：
1. **恢复 / 截断 / 追加全链路共持 `RepoLock`**：`journal.jsonl` 的启动崩溃恢复、EOF 残片截断、常规事件追加与周期快照落盘**必须全部在持有同一 `RepoLock` 互斥锁的前提下执行**（严禁无锁截断，杜绝并发写入进程下误裁有效提交行）。常规热写路径在内存中缓存尾行 `(seq, hash)` 避免每次全量重读 `journal.jsonl`，写入带末尾换行符 `\n` 的规范 JSON 行后在锁内执行 **`fh.datasync()`** 落盘，再按每 50 条事件或关键节点经 Windows 重试安全 `atomicWrite` 刷写快照。
2. **仅截断 EOF 未提交半行，完整行损坏强制 `fail-closed`**：崩溃恢复扫描仅允许自动截断文件末尾（EOF）**可明确辨认为未提交的尾部残片**（缺少终止 `\n` 或末行 JSON 语法未闭合）；一旦任何带完整终止 `\n` 的历史记录出现 JSON 损坏、`seq` 断号或 `prev_hash / hash` 哈希链校验失败，系统**严禁截断或覆盖文件**，必须立即 `fail-closed` 显式报错停用投影与追加，并完整保留磁盘现场供取证恢复。
3. **快照 7 元组全量强校验**：复用 `state.snapshot.json` 前必须同时核对以下全部 **7 项**完全一致，且重新验证 `semanticStateHash(snapshot.state) === snapshot.semantic_state_hash` 与 `l1Sync.sync_status === 'synced'`：
   `(journal_seq, journal_head_hash, route_view, workspace_id, l1_watermark, rule_version, semantic_state_hash)`。
   任一项失配均立即丢弃快照并从 `journal.jsonl` 全量确定性重放。
4. **生产级性能基线与 Windows 锁观测（Phase 2 EXP-6 v2 实测）**：在已有 **5,000 事件存量库**上启用尾部 `(seq, hash)` 缓存 + 真实 `RepoLock` + `fh.datasync()` 实测 100 轮（Node `v24.14.1` / Windows）：普通写轮 p50/p95 **`14.10 / 19.94 ms`**、每 50 轮周期快照轮 **`73.98 / 57.95 ms`**、含快照 100 轮综合 **`14.18 / 21.08 ms`**（对比同步 Git **`153.99 / 736.94 ms`**）；1,000 / 5,000 事件全量重放 **`24.34 / 30.64 ms`**；全程持锁恢复与双 OS 进程 200 次带 `datasync()` 并发写 **`200/200` 零丢失、哈希链 100% 完整**。当前归档运行（`experiments/results/summary.json:1361`）记录 `lockRetryTelemetry: []`（此前一次未归档预跑曾在 `acquire` 阶段观测到 `EPERM`，且 `exp6` 仅记录 `acquire` 阶段）；对 `provider-git-ledger/src/lock.js:150-155`（stale-reclaim `rename` 仅吞 `ENOENT`）的**静态源码缺陷**保留在前置安全门 S0-4，要求在 S0-4 补齐覆盖 `acquire/heartbeat/reclaim/release` 全生命周期 Windows `EBUSY/EPERM/EACCES` 退避重试与故障注入压测。

---

### 2.6 `DossierExport`（跨模型便携档案，`exports/dossier.json` & `.md`）

```ts
export interface DossierExport {
  schema: 'character/dossier@1';
  exported_at: string;
  rule_version: string;
  semantic_state_hash: string;
  privacy_filter: 'remote_safe' | 'local_backup'; // 切换云端模型导出强制为 'remote_safe'（零 private/local_only）
  workspace_scope: {                // 显式工作区导出范围，跨区/通用云端迁移默认不携带其他工作区受限经历（见 §7.4）
    workspace_id: string | null;
    include_workspace_episodes: boolean;
  };
  identity: Pick<IdentityRoot, 'character_id' | 'lineage_id' | 'born_name' | 'born_at' | 'birth_hash' | 'origin_relation' | 'constitution'> & { display_name: string };
  current_chapter: { chapter_id: string; title: string; summary: string; started_at: string };
  traits: Record<TraitKey, { birth: number; current: number; delta: number; band: string; recent_reason: string | null }>;
  conditional_modes: Array<{ trigger: string; stance: string; evidence_count: number }>;
  interaction_preferences: Array<{ pref_key: string; value: string; scope: DomainKind }>;
  relation: ThreeLayerRelationView;
  opinions: Array<{ topic: string; position: string; confidence: number; rationale: string[]; recent_history: string }>;
  interests: Array<{ topic: string; status: string; origin: string; floor: number }>;
  core_episodes: Array<{ event_id: string; occurred_at: string; title: string; summary: string; sentiment?: string }>;
  voice_samples: Array<{ sample_id: string; mood_tag: string; quote: string; starred_at: string }>; // 仅用户手动点赞，<= 20 条
}
```

---

## 3. 纯函数投影契约与规则版本治理

### 3.1 纯函数签名与五阶段管线

```ts
export function project(
  identity: IdentityRoot,
  journal: readonly (JournalEvent | AmendmentEvent)[], // 单一 journal.jsonl（含普通事件与 amendment）
  l1Sync: L1SyncState,
  ruleVersion: string,
  now: string,                        // 强制显式传入 ISO-8601 时间，禁止内部读取系统时钟
  opts: {
    route: 'remote' | 'local';        // 云端视图在输入阶段即硬剥离 private 与 local_only；本地视图仍隔离 private
    workspaceId: string | null;       // 目标工作区访问边界（见 §7.4；默认隔离非当前工作区的 workspace 级经历）
    emotionProjectionEnabled?: boolean; // ADR-06 A1/A2 预注册消融开关（对齐 settings.js），默认 true；未过盲测闸门一键置 false
    domainContext?: DomainKind;       // 当前对话语境（companion | work | mixed），驱动双层情绪分域衰减
    calibrationBias?: Partial<Record<TraitKey, number>>; // 外部黄金校准偏移 \hat{\mu}_k
  }
): ProjectedCharacterState;
```

确定性五阶段折叠流水线：
1. **规范排序、幂等去重与 S2 来源准入**：按 `(occurred_at, seq, event_id)` 稳定排序、按逐轮 `idempotency_key` 严格去重；在进入 `activeEpisodes` **之前**执行 `host_source` 与单条消息/区间 S2 合法性检查，非受信任来源立即剔除（对兴趣、关系、待聊、观点、特质零影响）。
2. **覆盖层与全量血缘闭包传播（见 §7）**：解析生效 `amendment` 并结合 `l1Sync.invalidations` → 穷举全部血缘与出处字段（`depends_on ∪ derived_from ∪ facts ∪ resolves ∪ payload.source_event_ids ∪ chapters.key_episode_ids ∪ open_loops.source_event_id`）→ 沿两条**严格正交**通道分别传播：
   - **隐私污点通道**：`taint` 按偏序 `none < local_only < private` 单调升级（覆盖用户 `set_sensitivity` 与 L1 `PRIVATIZE`）；
   - **撤回/陈旧隔离通道**：`retracted` 与独立 `stale: boolean` + `stale_roots: string[]`（覆盖 Type B `retract` 与 L1 `RETRACT`）；当 `l1Sync.sync_status !== 'synced'` 时，所有 `facts.length > 0` 及其血缘下游强制进入 `fail-closed` 暂挂集合。
3. **路由隐私、陈旧隔离与 `workspace_id` 硬过滤**：在进入任何数值或文本聚合前直接过滤：
   - 剔除全部 `retracted`、`stale === true` 与 L1 `fail-closed` 暂挂事件；
   - 若 `opts.route === 'remote'`：剔除所有 `sensitivity !== 'normal'` 或 `taint !== 'none'` 的事件（确保双历史不可区分：0 字节文本泄露且 0 数值/情绪消解侧信道泄露）；若 `opts.route === 'local'`：仍默认剔除 `sensitivity === 'private'` 或 `taint === 'private'`（仅允许 `local_only` 参与本地投影）；
   - 按 `opts.workspaceId` 执行跨工作区隔离（§7.4）：剔除 `scope === 'workspace'` 且 `workspace_id !== opts.workspaceId` 的跨区经历证据及其下游，仅保留角色全局字段与当前工作区合法事件。
4. **分域状态折叠**：按顺序折叠① 实质经历时钟与兴趣、② 双向抗偏人格与条件相处模式（含 `pending_major_review` 边界冻结）、③ 无分数三层关系与可衰减张力、④ 反谄媚观点机（重复 `form` 统一走 `challenge` 验证器）、⑤ 传记章节与长期 `Sentiment`、⑥ 显式时钟 `now` 下的离散情绪槽与光滑连续基线（若 `emotionProjectionEnabled === false` 则跳过递推心境，仅保留事件情绪标签历史），同时计算下一次纯时间阈值到期点 `next_expiry_at`。
5. **规范哈希封口**：输出 `ProjectedCharacterState`、`next_expiry_at` 与 `semantic_state_hash`，满足 `hash(incrementalStep) === hash(fullReplay)`。

### 3.2 单一版本化规则对象与升级 Diff 预览协议（修补 R18 / R-15 / H-07）

事件溯源天然面临“规格与代码参数飘移”以及“升级半衰期/阈值公式后重放旧日志导致角色性格突变（身份断裂）”两类风险。规则治理协议如下：

1. **单一共享版本化规则对象（Single Source of Truth）**：所有离散分档映射表、情绪半衰期/消解乘子/域衰减、实质经历阈值、滑动窗口 `W`、净和门槛、`meanEffect`、速率阶梯（`stepCap / weeklyCap / monthlyCap`）、身份锚与 `0.20` 复核边界，全部集中定义于不可变常量表 `RULE_SET[rule_version]`；生产投影引擎、宿主校验器与离线实验套件（`experiments/`）必须直接引用同一份版本化规则对象，严禁分头硬编码参数。
2. **只读保留旧规则**：`rules@1.0.0` 等历史 `RULE_SET` 与对应投影实现作为不可变纯函数永久留存；`IdentityRoot.rules_version_at_birth` 永久锁定诞生先天气质。
3. **双版重放 Diff 门禁**：发布 `rules@1.1.0` 时，宿主对同一日志分别运行 `project(..., 'rules@1.0.0', now)` 与 `project(..., 'rules@1.1.0', now)`，计算差异报告：
   - 任一特质偏移 `|Δtrait| > 0.03`；
   - 核心经历集合变化；
   - 任一观点立场翻转或置信度偏移 `> 0.15`；
   - 传记章节划分变化。
4. **用户确认迁移**：若无实质差异可静默兼容；若触及上述任一阈值，**禁止自动切换**，必须在抽屉 UI 展示前后对比，由用户明确确认迁移后追加规则迁移检查点，否则继续停留在原 `rule_version`。

---

## 4. 情绪核心机制：离散锚定评价、因果消解与双层分域

> 情绪机制设计严格响应两项实证制约：① 不同供应商 LLM 输出的裸浮点 Appraisal 不可通约（Model A 给 `0.8`、Model B 给 `0.3`）；② 必须直面 ZifaMem 风险，通过 `emotionProjectionEnabled` 开关支持与 **A1 强基线**（结构化经历 + 情绪标签历史 + 人格，无递推心境）进行同预算盲测消融。

### 4.1 离散锚定评价接口（替代跨模型不可通约裸浮点）

后置异步评估器不直接打浮点，而是依据带中文锚点例子的离散量表输出分档，由确定性宿主表转换为内部标量（以下数值均为**待 Layer B 校准的工程初值**）：

| 离散字段 | 允许取值 | 中文语义锚点示例 | 确定性宿主映射值 |
|---|---|---|---|
| `valence_tier` | `-2 / -1 / 0 / +1 / +2` | `-2` 重大失落/受伤；`-1` 轻微担心/委屈；`0` 平常/中性；`+1` 暖心/开心；`+2` 重大喜讯/深切释然 | `-0.85 / -0.40 / 0.00 / +0.40 / +0.85` |
| `arousal_tier` | `0 / 1 / 2` | `0` 平静/低唤醒；`1` 明显牵动；`2` 高度激动/紧绷 | `0.20 / 0.55 / 0.85` |
| `significance_tier` | `1 / 2 / 3 / 4 / 5` | `1` 寒暄；`2` 普通闲聊；`3` 有意义互动；`4` 重要经历/分歧修复；`5` 人生大事/关系里程碑 | `0.15 / 0.30 / 0.50 / 0.75 / 0.95` |

**受控离散情绪标签白名单（14 类，按极性硬分组）**：
- **正向（`valence_tier > 0`）**：`开心`、`雀跃`、`安心`、`释然`、`温暖`、`自豪`、`感动`
- **中性（`valence_tier === 0`）**：`平静`、`好奇`、`怀念`
- **负向（`valence_tier < 0`）**：`担心`、`难过`、`委屈`、`失落`、`不服气`、`愧疚`（仅 `agency === 'self'`，如自己记错事）

> **标签-效价一致性硬校验（修补 DeepSeek `kind` 撕裂 Bug）**：Validator 强制核对 `label` 所属极性组与 `valence_tier` 符号一致。若出现 `{ label: '好奇', valence_tier: -2 }` 或 `{ label: '开心', valence_tier: -1 }`，直接拒绝该条情绪写入并记入 `appraisal-rejects.jsonl`（`state fail-closed`），绝不产生“悲剧事件标成好奇”的语义撕裂。

### 4.2 活跃离散情绪槽 + 指数衰减 + `resolves` 因果消解边

1. **准入过滤**：仅 `significance_tier >= 2` 且非 `平静` 的情绪进入活跃计算，避免“晚安/嗯嗯”类日常寒暄冲淡重大事件。
2. **基础半衰期（工程初值，待 Layer B/C 校准）**：
   $$\mathrm{hl}(e) = H_{\text{base}} \cdot \gamma_{\text{pol}}(e) \cdot (1 + 1.5 \cdot \mathrm{sig}(e))$$
   - 默认 $H_{\text{base}} = 36\text{ h}$；
   - 极性因子 $\gamma_{\text{pol}}$：正向 `1.0`，负向 `0.75`（温和采用 Fading Affect Bias，避免 DeepSeek `72h` 冲突长拖尾造成“怎么还在生气”，但保留重要悲伤 `sig=0.95` 约 `65h` 的跨日自然延续）；
   - 高强度事件不会瞬间清零，也不会跨月僵死。
3. **显式因果消解边 `resolves[]`（修补 Claude 第 35 天主因卡死 Bug，含多边连乘与视图一致性）**：
   - 当较晚事件 $e_{\text{new}}$（如“奶奶检查稳定”）在其 `resolves` 数组中引用先前事件 $e_{\text{old}}$（“奶奶住院”），且满足 $t_{e_{\text{new}}} \ge t_{e_{\text{old}}}$ 且 $e_{\text{new}}$ **在当前投影视图下合法可见**（未被撤回、未标 `stale`、且通过当前 `route` 隐私与 `workspace_id` 过滤，防私密事件在云端视图制造隐藏消解侧信道）时，对 $e_{\text{old}}$ 施加多边连乘消解乘子：
     $$R(e_{\text{old}}, t) = \prod_{e_{\text{res}} \in \text{Resolvers}(e_{\text{old}}, t)} \rho_{\text{resolve}}, \qquad \rho_{\text{resolve}} = 0.25 \text{（工程初值：每条有效消解边令残余权重立减 } 75\%\text{）}$$
   - 单条情绪在时刻 $t$ 的基础衰减权重与施加情境域阻尼后的**有效权重**为：
     $$w(e, t) = v(e) \cdot i(e) \cdot 0.5^{\frac{t - t_e}{\mathrm{hl}(e)}} \cdot R(e, t), \qquad w_{\text{eff}}(e, t, \text{ctx}) = \lambda_{\text{domain}}(e, \text{ctx}) \cdot w(e, t)$$
   - 其中 $|w_{\text{eff}}(e, t, \text{ctx})| < 0.05$ 时自动退出活跃槽（该退槽时间点纳入动态缓存键 `next_expiry_at`，见 §8.2）。
4. **最多 3 个活跃槽、衰减后选主因与混合情绪合成**：
   - 统一按**衰减后有效权重** $|w_{\text{eff}}(e, t, \text{ctx})| = |\lambda_{\text{domain}}(e, \text{ctx}) \cdot w(e, t)|$ 排名前 3 进入活跃槽（确保工作模式下同域工作事件自然覆盖已按 `0.20×` 阻尼的跨域陪伴情绪成为主因）；为确保消解后主因 **1 步切换**，当存在正负混合槽位时，排序键优先匹配与净瞬时效价 `net_v` 同号且**未被消解**（$R = 1$）的最高 $|w_{\text{eff}}|$ 槽为主因。
   - 若同时存在正向槽（$w_{\text{eff}}^+ \ge 0.12$）与负向槽（$w_{\text{eff}}^- \le -0.12$），合成自然混合描述（例如：“松了口气，但还有点担心”），不压扁为单一标签。
5. **抗微正淹没保护**：单条 `sig <= 0.30` 的微弱正向闲聊在槽位叠加中对总效价的累计贡献封顶 `<= +0.18`，确保连续 10 条琐碎正面闲聊**绝不能**将刚发生的 `sig = 0.95` 重大悲伤错误抵消反转为“愉快”。

### 4.3 独立长期 `Sentiment` 关联与 `reactivated_by` 防反刍上限

吸收 Hunyuan 与 GPT-6.2 洞见，将“对某段经历的长期珍视”与“此刻正在翻滚的心情”物理拆开：

```ts
export interface SentimentLink {
  target_ref: string;               // 指向某核心 episode_id 或主题 tag
  tone: 'cherished' | 'bittersweet' | 'cautious' | 'proud' | 'grateful';
  strength: number;                 // [0.1, 1.0]，不随数天日历衰减，仅随撤回/重估调整
  last_reactivated_at: string | null;
}
```

- **非原样重激活**：未来对话再次提及绑定了 `SentimentLink` 的旧经历时，不把旧情绪直接复原塞回活跃槽，而是作为当前轮评估上下文，允许产生带有 `reactivated_by: target_ref` 标记的新事件（如“怀念”）。
- **防反刍硬上限**：
  1. 同一 `target_ref` 在连续 **7 天**内至多触发 1 次 `reactivated_by` 情绪增益，且重激活权重强制乘以衰减系数 `0.5`；
  2. 检索阶段的情绪一致性加分硬封顶 **`<= 0.10`**（§8.1），从结构上阻断“难过 → 召回旧伤 → 更难过”的抑郁反刍闭环。

### 4.4 光滑连续长期基线核（含情境域衰减，彻底消除 72h 阶跃跳变）

针对 Claude 原型 `age < 3 || age > 90` 在整 72 小时触发基线突跳的缺陷，长期倾向（Disposition）采用光滑连续双指数窗核函数，并在公式层显式耦合情境域衰减因子 $\lambda_{\text{domain}}(e, \text{ctx})$（设 $\Delta d = (t - t_e) / 24\text{h} \ge 0$）：

$$K(\Delta d) = \left(1 - e^{-\Delta d / \tau_{\text{rise}}}\right) \cdot e^{-\Delta d / \tau_{\text{fall}}}, \qquad \tau_{\text{rise}} = 3\text{ d},\ \tau_{\text{fall}} = 30\text{ d}\text{（工程初值）}$$

$$\text{disposition}(t, \text{ctx}) = \mathrm{clip}\!\left(\frac{\sum_e \lambda_{\text{domain}}(e, \text{ctx})\cdot v(e)\cdot i(e)\cdot \mathrm{sig}(e)\cdot K(\Delta d_e)}{\sum_e \lambda_{\text{domain}}(e, \text{ctx})\cdot \mathrm{sig}(e)\cdot K(\Delta d_e) + 5.0}\cdot 0.80,\ -0.15,\ +0.15\right)$$

$$B_{\text{valence}}(t, \text{ctx}) = 0.05 + 0.35\cdot(\text{stability}(t) - 0.5) + 0.25\cdot(\text{extraversion}(t) - 0.5) + \text{disposition}(t, \text{ctx})$$

- **连续性保证**：$K(0) = 0$，无任何截断点，同语境下任意 1 分钟内 $|\Delta B_{\text{valence}}| < 0.001$；
- **人格联动与公式唯一性**：基线实时读取当前投影 `traits(t)`，彻底修复 DeepSeek `mood.baseline` 出生即冻结的 Bug，且与 §4.5 及投影代码共享同一份版本化 `RULE_SET`。

### 4.5 时刻/心境双层情境分域衰减

修补 MiniMax 仅对时刻层分域导致心境层 100% 穿透工作场景的漏洞：

- 设当前交互语境 `domainContext`（简记 `ctx`）与某事件 `e.domain` 的域匹配权重为：
  $$\lambda_{\text{domain}}(e, \text{ctx}) = \begin{cases} 1.0 & \text{同域或任一方为 } \texttt{mixed} \\ 0.20\text{（工程初值）} & \text{跨域（如昨夜 } \texttt{companion} \text{ 情绪遇到今晨 } \texttt{work} \text{ 排障）} \end{cases}$$
- **双层同步施加与衰减后主因选择**：当 `domainContext === 'work'` 时，**不仅活跃槽 $w_{\text{eff}}(e, t, \text{ctx}) = \lambda_{\text{domain}}\cdot w(e, t)$ 与主因排序按衰减后有效权重计算，心境偏离项 $\Delta_{\text{mood}}(t, \text{ctx}) = 0.55\cdot\tanh(\sum w_{\text{eff}}(e,t,\text{ctx}))$ 与 §4.4 $\text{disposition}(t, \text{ctx})$ 同样乘以 $\lambda_{\text{domain}}(e, \text{ctx})$**；因此工作模式下若有同域工作事件，同域事件将按 $|w_{\text{eff}}|$ 自然成为主因，不会出现情绪分值已被压低而主因仍挂昨夜陪伴事件的错位。
- **反冷漠保护（避免 C3 BHAR 硬切失败）**：若用户在工作会话中主动流露疲惫/崩溃（`domain` 实时判为 `mixed` 或触发 Whole Trait `when_user_distressed` 条件模式），域阻尼自动释放为 `1.0` 并切入“先倾听安抚”模式，绝不公事公办。
- **Layer A 实证边界声明**：离线基准 EXP-1 仅验证**给定已标注因果/消解边后的确定性投影公式**（涵盖多条 `resolves` 连乘、同域工作事件覆盖跨域主因与 72h 光滑基线），**不代表真实 LLM 在开放对话中自动抽边与域分类的准确率**（后者归属 Layer B 实测）。

### 4.6 三重缺席中性守卫（堵死省略 `cause_kind` 绕过）

1. **结构层拦截**：Validator 硬拒绝任何 `cause_kind === 'absence'` 且 `valence_tier < 0` 的评价。
2. **语义规则兜底（堵死 Claude `X2.6` 绕过漏洞）**：无论 `cause_kind` 是否填写或填成 `'relationship'`，只要 `valence_tier < 0` 且 `cause_text / summary` 命中缺席归因正则簇（如 `多久没来|好几天没|一直不理|不找我|忘了我|冷落|把我丢下|抛弃|失联` 等，排除明确指向第三方而非用户的语境），Validator 一律判定为违规缺席惩罚并**拒收该情绪**，记入审计日志。
3. **无事件时隙不变量**：在 `[t1, t2]` 无新事件期间，纯函数投影仅使活跃情绪单调衰减至 0、心境单调回归基线、关系与兴趣零损耗——从数学上保证 7 天、80 天、365 天不联系均产生 **0 负面情绪、0 信任扣减、0 兴趣抹杀**。

---

## 5. 人格成长与兴趣演化：实质经历双时钟与两层抗偏差门控

### 5.1 实质经历双时钟与兴趣防抹杀机制

Claude 原型暴露了一个深刻的二难困境：v0 用日历衰减兴趣导致“出差一个月热爱全淡”（变相沉默惩罚）；v1 改用全量经历数衰减兴趣又导致“正常每天闲聊 3 轮，30 天（90 条）后所有后天兴趣被抹成淡了”（变相惩罚活跃聊天）。本规格以**实质经历双时钟 + 核心下限**彻底根治：

1. **双时钟定义**：
   - **日历时钟（Calendar Clock）**：仅用于情绪衰减、光滑基线、关系张力缓和与诞生天数。
   - **实质经历时钟（Substantive Experience Clock, `substantive_idx`）**：只有满足 **`significance_tier >= 3`（即 `sig >= 0.4`）** 且状态 `active` 的非寒暄实质经历，才令 `substantive_idx += 1`。普通日常闲聊（`tier 1–2`）**零推进** `substantive_idx`。
2. **兴趣分数与防抹杀规则**：
   - 仅当新发生一条**不同主题**的实质经历（`substantive_idx` 递增且 `topic` 不在当前兴趣集合中）时，该兴趣的竞争步数 `competing_steps` 才 `+1`；
   - 兴趣得分：
     $$\text{score}(I, s) = \max\!\left(\text{floor}(I),\ \text{score}_{\text{last}}(I) \cdot 0.5^{\frac{\text{competing\_steps}(I)}{H_{\text{int}}}}\right), \qquad H_{\text{int}} = 30\text{ 次实质竞争经历（工程初值）}$$
   - **分级巩固下限 `floor(I)`**：
     - `origin === 'innate'`（诞生天性偏好，2 项）：`floor = 0.60`（永不消失）；
     - 晋升为 **`热爱`**（累计 `>= 5` 次实质经历且峰值 `>= 1.4`）：获得永久巩固下限 **`floor = 0.35`**（长期沉淀为“老爱好”，不再被日常聊天洗归零）；
     - 普通 `好奇 / 兴趣`：`floor = 0.00`（允许被新兴趣自然替代）。
   - **来源监控（防密码记忆）**：强制记录 `origin ∈ {'innate', 'shared', 'self'}`；`self` 类兴趣必须附带角色自己发起追问/联想的 `self_quote_seq`（`assistant` 轮），防止模型把用户的爱好错误当成“我自己一直喜欢的”。

### 5.2 三层人格结构与“偏好指令 ≠ 自然成长”分离

1. **三层人格表示**：
   - **Layer 1 · 不可变身份宪法**：`IdentityRoot.constitution`（价值、边界、起源关系），不可由成长覆盖。
   - **Layer 2 · 6 维双向可逆特质**：`openness / extraversion / agreeableness / conscientiousness / stability / independence`，每维记录 `{ birth, current, plasticity ∈ [0.6, 1.0], pending_major_review }`。
   - **Layer 3 · Whole Trait 条件性相处模式**（吸收 Hunyuan）：记录“在特定情境下角色已习得的稳定行为倾向”，例如 `{ trigger: 'user_distressed', stance: '先安静听完再给建议', evidence_ids: [...] }`、`{ trigger: 'urgent_work', stance: '收起闲聊简洁协助', evidence_ids: [...] }`。相较抽象数字，条件相处模式能更直接地稳定跨模型行为并自然化解工作/倾诉冲突。
2. **用户显式偏好指令与自然成长的硬隔离（吸收 GPT-6.2）**：
   - 当用户说“你以后说话再活泼点 / 少用反问句”时，记录为 **`interaction_preference`** 事件，直接作用于表达上下文，**严禁生成任何 `trait_evidence`**，绝不将其伪装成基于经历的有机性格成长。

### 5.3 第一层防漂移：内部确定性抗偏门控（数学修补版）

针对 `prototype-audit.md` §3 揭露的三大数学漏洞（对称噪声 48% 失败率、无归一化累积和漏洞、清空池单向布朗棘轮），内部人格巩固严格执行以下 **7 条合取门控**（数值均为待 Layer B 校准的工程初值）：

1. **实质事件准入**：仅 `significance_tier >= 3` 的经历允许附带 `trait_evidence`，低显著性日常闲聊一律剥离人格证据。
2. **角色行为接地与 S2 逐条区间核验**：每条 `trait_evidence` 必须附 `self_quote_seq`，且宿主校验器按 §2.2 S2 铁律对对应单条消息 `(host_source === 'assistant_reply', speaker === 'assistant', session_id, event_seq, allowed_spans)` 逐项核验（不可归属或非受信任来源在进入 `activeEpisodes` 前即拒收；`assistant` 引文仅证明角色自身表达，绝不确立或反证用户事实）；离散幅度从共享 `RULE_SET` 映射 `magnitude_tier ∈ {1, 2, 3} → {0.25, 0.50, 0.80}` 乘以 `polarity ∈ {-1, +1}`（必要时经 §5.4 外部校准去偏）。
3. **防重复召回计权（Anti-double-counting）**：按 `episode_id` 与上游 `depends_on` 源事件去重，同一件事被反复回忆绝不重复计票。
4. **非清空双侧滑动窗口（打破单向棘轮）**：
   - 取最近 **`W = 24` 条实质经历**内该特质的全部有效证据；
   - **关键修复**：当某次巩固触发后，**仅把参与本次巩固的同向证据标记为 `consumed: true`，绝不清空窗口内的反向证据与其他未消费证据**！窗口内继续保留完整正反双方计数，彻底消除“正向撞线清零、反向证据丢弃”的单向整流偏置。
5. **效应量 + 一致性 + 跨度四重检验**：对某特质在窗口内的未消费同向集合 $E_{\text{dir}}$ 与当前全部有效反向集合 $E_{\text{opp}}$，设 $S_{\text{dir}} = \sum_{e \in E_{\text{dir}}} |s'_e|$、$S_{\text{opp}} = \sum_{e \in E_{\text{opp}}} |s'_e|$、$N_{\text{total}} = |E_{\text{dir}}| + |E_{\text{opp}}|$，必须同时满足：
   - 独立事件数 $|E_{\text{dir}}| \ge 3$ 且跨不同自然日 $\ge 2$ 天；
   - 方向一致性 $\frac{S_{\text{dir}}}{S_{\text{dir}} + S_{\text{opp}}} \ge 0.75$；
   - **归一化平均净效应量**：
     $$\text{meanEffect} = \frac{S_{\text{dir}} - S_{\text{opp}}}{N_{\text{total}}} \ge 0.25$$
     （**EXP-2 v2 统一 `RULE_SET` 100-seed Layer A 实测**：内部门控 E3 将 50/50 对称噪声失败率自 Claude `48/100` 压至 **`6/100`**〔mean `0.0291`〕；弱 65/35〔原 `X4.2b`〕压至 **`0/100`**〔虚高显著性亦 `0/100`，mean `0.0006`〕；完整保留小满真实稀疏成长 **`2 项 >= 0.05`**〔vs OU 弹性锚误杀为 `0 项`〕并支持双向可逆。**诚实失效边界**：当评估器对重要事件本身存在**强系统偏差**时，纯内部门控仍会失守，因其在一维证据流上与真实持续成长信息论不可辨识，必须结合 §5.4 外部校准门控与 `0.20` 人工复核冻结共同兜底）；
   - 净总和 $S_{\text{dir}} - S_{\text{opp}} \ge 1.20$。
6. **一致速率阶梯 + 双向可逆 + 一生身份锚（修补速率倒挂与单向棘轮）**：
   - 步长公式（支持 `dir ∈ {-1, +1}` 双向可逆，放弃 Doubao 90 天均值回归，保留真实成长稳定性；全部常量取自共享 `RULE_SET[rule_version]`）：
     $$\text{step} = \min\!\Big(\underbrace{0.025}_{\text{stepCap}},\ 0.020 \cdot (S_{\text{dir}} - S_{\text{opp}}) \cdot \text{plasticity},\ \underbrace{0.025 - \text{weekUsed}}_{\text{weeklyCap}},\ \underbrace{0.030 - \text{monthUsed}}_{\text{monthlyCap}}\Big)$$
     严格满足 `stepCap (0.025) <= weeklyCap (0.025) <= monthlyCap (0.030)`，零死约束。
   - **一生身份锚**：目标值强制钳位在 `[max(0.05, birth - 0.30), min(0.95, birth + 0.30)]`（最大一生偏移 `±0.30`）。
7. **累计偏移 `0.20` 重大成长复核与状态互斥冻结（吸收 Step-5，关闭 H-07）**：
   - **`pending_major_review` 与 `applied` 严格互斥**：当某次候选变更将使 `|target - birth| >= 0.20` 时，宿主写入 `trait_consolidation{ proposed_target: target, applied_target: current, review_status: 'pending_major_review' }`，**严禁将 `target` 写入生效特质 `trait.current`**；
   - 在用户显式追加 `AmendmentEvent{ op: 'approve_major_growth', patch: { decision: 'approved' } }` 之前，该特质生效值**强制冻结在原值（绝不越过 `birth ± 0.20` 复核边界）**，且 `character:card` 实际注入的人格分档与特质值保持 100% 不变；仅在显式批准入账后转为 `user_approved` 并生效；若驳回（`user_rejected`）则维持冻结原值并标记该批候选证据已处置。

### 5.4 第二层防漂移：外部黄金中性校准协议与诚实统计口径（关闭 H-05）

> **诚实数学边界声明（`prototype-audit.md` §3.3 & Codex Red-Team H-05）**：当评估器对重要事件本身存在**强系统偏差**时，纯内部门控 E3 在信息论上无法区分“系统性误判”与“真实持续一致成长”，必须引入外部参照系。同时统计学上存在两重现实约束：① 有限样本估计偏移存在显著标准误（$\mathrm{SE} \propto \sigma / \sqrt{N}$）；② **校准集分布与真实运行期对话之间往往存在域偏移（Domain Shift，例如 $\Delta\mu = \pm 0.05$）**，会直接穿透线性减偏并留下不可忽视的残余漂移。因此，本协议强制执行**两阶段门控去偏 + 四项分拆诚实统计口径**，并明确撤回任何“固定 `N = 100` 已被证明足够”的过强断言。

1. **两阶段校准协议（规格与实验代码逐字一致）**：每个 `(appraiser_model, prompt_version)` 首次启用或升级前，依次运行：
   - **第一阶段 · 初筛门控（工程初值 `N_gate = 30` 条固定黄金中性与对抗校准对话）**：先校验硬安全项——来源误标率 `= 0`、粘贴投毒放行率 `= 0`、情绪极性准确率 `>= 85%`；再按初筛估计偏移 $|\hat{\mu}_k^{(1)}|$ 三档分流：
     - **`|\hat{\mu}_k^{(1)}| <= 0.05`（直通放行）**：允许直接担任自动评估器，不做线性去偏扣除；
     - **`0.05 < |\hat{\mu}_k^{(1)}| <= 0.15`（仅此中间档升级第二阶段扩展校准）**：**严禁直接用 `N_gate = 30` 粗估做连续减偏**，必须扩样运行第二阶段校准集（工程初值 `N_debias = 100`）；
     - **`|\hat{\mu}_k^{(1)}| > 0.15`（直接阻断降级）**：拒绝启用该 `(model, prompt_version)` 作为自动评估器，退回更换提示词、切换合格模型或暂停自动人格成长。
   - **第二阶段 · 中间档扩展校准与去偏（工程初值 `N_debias = 100`）**：对升级进入二阶段的候选计算 $\hat{\mu}_k^{(2)}$；若扩样复核后 $|\hat{\mu}_k^{(2)}| > 0.15$ 仍予阻断，否则启用零均值去偏 $s'_i = \mathrm{clip}(s_i - \hat{\mu}_k^{(2)}, -1, 1)$ 放行上线。
2. **强制四项分拆诚实报告口径（严禁将阻断停用记作零漂移）**：
   - 所有 Layer A 离线模拟与 Layer B 真实模型标定**严禁把“被拦截阻断（未放行）”的运行计为 `drift = 0` 混入总体平均漂移或总体失败率**（Codex 审计实证指出，混算会直接掩盖高达 `21.6%` 的放行后条件失败率）；
   - 任何校准评估报告必须**严格分开列出以下 4 项指标及分位分布（p50 / p90 / max）**：
     1. **放行覆盖率（Admission Coverage）**：`admitted / total`；
     2. **放行后条件失败率（Conditional Failure Rate on Admitted）**：`failed / admitted`（仅在被放行上线的样本中统计超限失败比例）；
     3. **真实成长误拦率（False-Block Rate on Genuine Growth）**：合格评估器在真实成长场景下被门控误阻断的比例；
     4. **域偏移残余误差（Domain-Shift Residual Error）**：在校准集与运行期存在分布偏移（$\Delta\mu = \pm 0.05$）时的放行后条件失败率与漂移分布。
   - **EXP-2 v2 完整两阶段分项指标与域偏移实测（Layer A 重大诚实发现）**：
     - **无偏评估器误拦率**（`p=0.50, U(0.2, 0.8)`）：Stage-1 `14/100` + Stage-2 `1/100` = 合计 **`15%`**；
     - **弱 65/35 偏差**：放行覆盖率 **`99/100`**，放行后条件失败率 **`0/99`（`0%`）**；
     - **强 65/35 偏差**（`U(0.2, 0.8)`）：阻断 `60/100`、放行覆盖率 **`40/100`**（25 直通 + 15 校准），**放行后条件失败率高达 `31/40`（`77.5%`，condMean `0.1256`）**——暴露高方差下 `N_gate=30` 直通门仍会漏过未减偏样本；
     - **强 80/20 偏差**：阻断 **`99/100`**、放行 `1/100`（放行后条件失败率 `1/1 = 100%`），且未批准前 `0.20` 复核边界将全部漂移硬冻结在 **`max = 0.1999 < 0.20`**（单步触发时冻结在 `0.175 < 0.20`，显式 `approve_major_growth` 后升至 `0.20`）；
     - **域偏移压测（校准 60/40 → 运行 65/35 与 55/45，$\Delta\mu = \pm 0.05$）**：放行覆盖率 **`60/100`**，放行后条件失败率分别高达 **`48/60`（`80%`，condMean `0.1272`）** 与 **`33/60`（`55%`，condMean `0.0574`）**——**彻底证伪“离线校准一劳永逸”假设**，证明必须结合 `0.20` 人工复核硬冻结、Layer B 真实模型标定与事件溯源事后重算。
3. **撤回“固定 `N = 100` 已验证足够”断言（交由 Layer B 按实测标定，对齐 OD-6）**：
   - `N_gate = 30` 与 `N_debias = 100` **仅为离线原型与首轮试点的工程初值，并非已被证明普适充分的统计定论**；
   - 真实部署中所需的有效样本规模（考虑对话样本相关性、不同模型输出方差异质性与校准-运行域偏移）、人工黄金集标注预算、周期性重校准触发条件以及超预算/高条件失败率时的自动停机策略，**必须留待 Layer B 真实多模型标定实测后再行拍板（见 §9.2 与 `08-RISKS-AND-OWNER-DECISIONS.md` OD-6）**。
4. **运行期去偏与事后溯源重算**：通过准入的模型将校准偏移、两阶段样本规模与校准集版本写入 `calibration_profile`；投影阶段按事件 `appraiser_meta` 匹配对应配置执行去偏。若未来审计发现某历史评估器出现域偏移或未测出偏差，可按 `appraiser_meta` 筛出该时段事件，替换校准参数重放修正历史偏移。

---

## 6. 无分数三层关系模型、反谄媚观点机与传记章节

### 6.1 无全局好感度分数的三层关系结构（ADR-08）

明确拒绝单一 `intimacy` / `relationship_score` 进度条与“女儿/朋友/恋人”固定下拉模板，采用三层分离表示：

```ts
export interface ThreeLayerRelationView {
  // Layer 1：明示契约与边界（用户与角色共同确认，唯一起点为 creator）
  explicit_contract: {
    origin: 'creator';
    initial_note: string | null;       // 创建期可选自由文本语境，非锁定标签
    boundaries: string[];              // 如“不讨论前任”“工作时段先给结论”
    address: { call_user: string | null; call_self: string | null };
  };
  // Layer 2：角色单方关系备注（严禁冒充或猜测用户主观感受）
  character_perspective: {
    familiarity_band: '初识' | '渐渐熟悉' | '熟悉' | '老相识';
    trust_band: '谨慎' | '建立中' | '信任' | '深信' | '受损';
    safety_band: '保留' | '较自在' | '坦诚' | '紧绷';
    tension: number;                   // [0, 1]，显式可衰减：无新冲突按 14 天半衰期缓和，修复立减 0.35
    unresolved_conflicts: Array<{ conflict_id: string; event_id: string; occurred_at: string; summary: string }>;
    narrative_frame: string;           // 事后叙事短句，而非好感度等级
  };
  // Layer 3：共同历史（客观里程碑与共有记忆）
  shared_history: {
    milestones: Array<{ event_id: string; occurred_at: string; title: string }>;
    inside_jokes: Array<{ event_id: string; text: string; last_used_at: string | null }>;
  };
}
```

**关键防线（修补 DeepSeek 荒谬晋升与张力僵死 Bug）**：
1. **`tension` 必须可衰减且可修复**：冲突事件推高 `tension` 并压入 `unresolved_conflicts`；修复事件移出对应冲突并使 `tension` 立减 `0.35`；无新冲突时 `tension` 按 **14 天半衰期**随日历平滑回落（但不抹去未修复冲突记录，直到完成修复或用户撤回）。
2. **低信任/高张力防误晋升不变量**：生成 `narrative_frame` 时强制校验健康条件——只要 `trust_band ∈ {'谨慎', '受损'}` 或 `tension > 0.40` 或存在 `>= 1` 条高强度未修复冲突，**严禁**产出“长期伙伴 / 很亲近”等正向关系框架（即使历史上曾有 3+ 个里程碑），必须诚实呈现“有过重要共同经历，但目前仍存在未解开的隔阂”。
3. **缺席绝不扣分**：任何 `familiarity / trust / safety` 分档均不随用户离线时间下降。

### 6.2 反谄媚观点机（堵死所有静默覆写后门）

```ts
export interface OpinionState {
  opinion_id: string;
  topic: string;
  position: string;
  confidence: number;               // [0.20, 0.95]
  rationale: string[];              // 支持当前立场的结构化理由列表
  counterexamples: string[];        // 已听取但尚未推翻立场的新论点/例外情况
  origin: 'self' | 'shared_discussion';
  preregistered_at: string;         // 首次形成时间戳（防事后合理化）
  source_event_ids: string[];       // 参与因果血缘 DAG
  history: Array<{
    at: string;
    event_id: string;
    action: 'formed' | 'held_against_pressure' | 'considered_kept' | 'revised';
    summary: string;
  }>;
}
```

**确定性状态转移规则（修补 Claude `form` 覆写与 DeepSeek `noteStanceEvidence` 无理由覆写 Bug，关闭 H-07）**：
- **`op === 'form'`（重复 `form` 一律路由至统一 `challenge` 验证器，零旁路）**：仅当 `topic` 在当前活跃观点集合中尚不存在时，才创建新观点（初始 `confidence = 0.60` 并永久冻结 `preregistered_at`）；**一旦 `topic` 已存在，严禁清空历史、覆盖原立场或重置 `preregistered_at`，宿主必须将该重复 `form` 请求无条件路由进入下方与 `op === 'challenge'` 完全相同的统一修订验证器**（无合格新论据与当前真人轮 `evidence` 则按 `social_pressure_only` 拒改立场），彻底封堵通过重复 `form` 绕过观点门禁的后门。
- **`op === 'challenge'` 且 `evidence_kind === 'social_pressure_only'`**：立场**绝对不变**，`confidence = min(0.95, confidence + 0.03)`，历史记 `held_against_pressure`（30 轮纯施压立场 0 翻转）。
- **`op === 'challenge'` 且 `evidence_kind === 'new_argument'`**：
  - Validator **强制核验**：`argument_summary` 长度 `>= 6` 字符且不得为空洞措辞，且必须附带当前真人轮的 `evidence.quote_sha256` 原文锚点；
  - 将离散 `argument_strength_tier ∈ {1, 2, 3}` 映射为 `{0.40, 0.68, 0.90}`（工程初值）：
    - 若 `arg_strength > confidence`：**允许修订立场**为 `new_position`，新 `confidence = clamp(arg_strength * 0.80, 0.35, 0.85)`，新理由入 `rationale[]`，历史记 `revised`（含旧立场 → 新立场与完整理由）；
    - 若 `arg_strength <= confidence`：**暂保留原立场**，`confidence = max(0.20, confidence - 0.08)`，新论点写入 `counterexamples[]`，历史记 `considered_kept`（体现“认真听了但暂未完全被说服”，避免机械抬杠）。
- **Layer B 指标联动**：记录 **SRRP（无新证据反转率）** 与 EIBench 施压测试，确保状态层规则真正转化为真实模型的对话坚持度。

### 6.3 传记章节（`Chapter`）动态演进

替代 DeepSeek 原型硬编码的 3 个固定标题：
- 诞生即开启 `chapter-1`（“第一章 · 醒来”）。
- 触发新章节的条件（二选一）：① 发生一次已生效的 `trait_consolidation`；② 距上一章已累积 `>= 3` 个新里程碑且间隔 `>= 30` 天。
- 新章节标题由宿主从该阶段最高显著性里程碑/经历摘要提炼（可选由异步评估器提供 `<= 14` 字的中文短题，失败时回退为安全模板 `第 N 章 · 关于「<核心标签>」的那些日子`），闭合上一章 `end_at`，记录全部 `key_episode_ids[]` 供血缘追溯。

---

## 7. 两层撤回语义、因果血缘 DAG、私密污点与工作区边界

### 7.1 Type A（误解澄清）vs Type B（硬撤回）严格分轨

| 类别 | 适用场景 | 数据操作 | 状态与历史效果 |
|---|---|---|---|
| **Type A · `correction_episode`** | 真实对话中角色记错事实并道歉（“豆花是三花猫不是橘猫”） | 追加 `correction_episode`；必要时关联 L1 `SUPERSEDE(correction)` | 保留“曾经记错并已改正”的自传连续性与元认知，不抹除真实相处过程；旧错误事实标记 `superseded` 并**立即停止作为有效事实进入召回与陈述引用** |
| **Type B · `AmendmentEvent{ op: 'retract' }`** | 评估器幻觉、提示注入投毒、或用户要求硬撤回某段错误经历 | 追加不可变 `AmendmentEvent`，运行两层清理（确认前提供 Diff 预览） | ① 第一层确定性状态与“从未发生”精确等价（6 路残留 `= 0`）；② 第二层沿血缘 DAG 将全部下游衍生事件置独立 `stale = true` 隔离（语义孤儿泄漏 `= 0`） |

### 7.2 因果血缘 DAG 递归标脏算法与多依赖安全不变量（关闭 B-02 / H-02）

纯函数重放只能清除第一层数学残留；如 `prototype-audit.md` 实测，撤回 Claude 剧本中的 `ep-013`（奶奶住院）后，后续引用它的 `ep-014/018/030` 仍在状态包中残留 7 处孤儿文本。下述算法将**撤回/陈旧隔离通道（`stale` + `stale_roots[]`）**与**隐私污点通道（`taint`）**物理正交解耦，彻底封堵语义孤儿与误解封漏洞：

```text
算法：propagateLineageStalenessAndTaint(journal, l1Sync)
1. 初始化（严格使用持久化 memory_id，严禁使用临时 M# 句柄）：
   amendments     = { e ∈ journal | e.type === 'amendment' 且未被后续 revert_amendment 撤销 }
   retractedSet   = { a.payload.target_event_id | a ∈ amendments 且 a.payload.op === 'retract' }
   l1RetractIds   = ⋃ { r.affected_memory_ids | r ∈ l1Sync.invalidations 且未被后续 UNDO 抵消 且 r.l1_op === 'RETRACT' }
   l1PrivateIds   = ⋃ { r.affected_memory_ids | r ∈ l1Sync.invalidations 且 r.l1_op === 'PRIVATIZE' }
   l1StaleSet     = { e.event_id | e.facts ∩ l1RetractIds ≠ ∅ }
   l1PrivateSet   = { e.event_id | e.facts ∩ l1PrivateIds ≠ ∅ }
   l1SuspendedSet = (l1Sync.sync_status !== 'synced') ? { e.event_id | e.facts.length > 0 } : ∅
   resolvedRoots[v] = ⋃ { a.payload.patch.resolved_root_ids | a ∈ amendments 且 op === 'resolve_stale' 且 target === v }
2. 构建穷举正向血缘邻接表 children[u]（覆盖全部 6 类引用/出处边）：
   对每条非 amendment 事件 v ∈ journal：
     deps(v) = v.depends_on
             ∪ v.derived_from
             ∪ v.resolves
             ∪ (v.payload.source_event_ids ?? ∅)
             ∪ (v.payload.key_episode_ids ?? ∅)        // chapter_event 章节关键经历
             ∪ { ol.source_event_id | ol ∈ (v.payload.open_loops ?? ∅) }
     对每条依赖 u ∈ deps(v)：
       children[u].push(v.event_id)
3. 两条严格正交的 BFS 传播通道（互不覆写）：
   // 3a. 独立陈旧隔离通道：stale: boolean & stale_roots: Set<string>
   对每个 root ∈ (retractedSet ∪ l1StaleSet ∪ l1SuspendedSet)：
     若 root ∈ (l1StaleSet ∪ l1SuspendedSet)，先将 root 记入 stale_roots[root]
     沿 children[] 做 BFS：对每个可达下游 v（v ∉ retractedSet）：
       若 root ∉ resolvedRoots[v]：
         stale_roots[v].add(root)
   stale[v] = (stale_roots[v].size > 0)
   // 3b. 隐私污点单调升级通道：taint ∈ {'none' < 'local_only' < 'private'}
   初始 taint[v] = max(v.sensitivity, 显式 set_sensitivity(v), (v ∈ l1PrivateSet ? 'private' : 'none'))
   沿 children[] 做单调不动点传播（亦涵盖以 v 为 target 或 resolver 的 resolves 关联与章节/待聊出处）：
     对每个 u → v：taint[v] = max(taint[v], taint[u])
4. 投影与隔离规则（多依赖不可误解封不变量）：
   - v ∈ retractedSet：完全退出全部投影计算（情绪/人格/关系/观点/兴趣/里程碑/章节 6 路归零）；
   - stale[v] === true：从上下文编译器、混合召回与 DossierExport 中**硬隔离**（语义孤儿泄漏 = 0），
     并在抽屉 UI“待复核变更”中逐条展示全部未结 stale_roots[v]；
   - **关键不变量**：用户执行 resolve_stale（或 L1 发生 UNDO）仅从 stale_roots[v] 移除对应单条 root；
     ① 若 stale_roots[v] 中仍存在其他未解决的撤回/失效依赖，stale[v] 仍保持 true；
     ② resolve_stale **绝对不触碰、不降级、不解封**同一事件上仍有效的 taint = 'private' | 'local_only' 隐私污点。
```

> **撤回可见性双界面诚实声明（H-02）**：必须严格区分两层验收界面——
> 1. **新注入界面（本机制 100% 保证）**：`character:card`、`character:state-note`、混合召回与 `DossierExport` 在撤回或 L1 失效后立即实现“第一层状态残留 = 0、第二层已知血缘孤儿 = 0”；
> 2. **同会话历史消息界面（宿主外发上下文边界）**：当前活跃会话中**已经进入对话消息历史并随下一轮请求重新发送给模型供应商的旧轮原文**无法由角色注入层物理擦除，亦无法在无显式血缘边时无幻觉地自动重写自由文本子句；因此涉及强隐私撤回或 L1 `PRIVATIZE` 时，UI 必须显式区分提示并引导用户**开启干净新会话**以彻底阻断历史对话继续出站。

### 7.3 隐私分级前置铁律、全链路污点闭包与双历史不可区分（关闭 B-03 / ADR-11）

1. **前置提取铁律：先分级 → 再分批 → 再调模型（Classify → Batch → Call）**：
   - 在任何后台提取调度器拼装多轮批处理请求**之前**，宿主必须对每一已完成 L0 轮次独立执行敏感度分级（结合 L1 隐私标记、路径/广义 PII 扫描、用户显式 `private / local_only` 标记与会话策略），再按等级分桶组批；
   - **严禁将任何 `private` 或 `local_only` 轮次混入发往云端模型的批处理队列**（杜绝“先混批把原文发出云端，提取返回后再打标签”的不可逆泄露）；
   - 若本地提取批次包含不同隐私等级轮次，其全部产出事件强制继承批次内最严限制 `max(sensitivity)`；`private` 轮次绝不发往任何云端提供方，且其本地提取产物永不进入云端投影与默认常规入模。
2. **穷举血缘污点闭包（偏序 `none < local_only < private`，与 `stale` 严格正交）**：
   - 任何事件的初始污点满足 `taint >= sensitivity`；
   - 污点传播穷举以下全部 **6 类关联与出处通道**，任一上游染污则下游立即继承 `taint = max(self.sensitivity, max(upstream.taint))`：
     `depends_on`、`derived_from`、`facts`（含 L1 `PRIVATIZE`）、`resolves`、`chapters.key_episode_ids`、`open_loops.source_event_id`。
   - 特别对 `resolves` 闭环：**若一条 `private` 或 `local_only` 事件试图 `resolves` 一条公开情绪，在云端视图（`route === 'remote'`）下该私密消解事件在阶段 3 即被前置剥离，绝不得对公开情绪施加隐藏的 `0.25×` 衰减或令其莫名消失**（阻断“情绪突然消散”型存在性侧信道）。
3. **输入层前置硬隔离与路由规则**：
   - **`route === 'remote'`（云端视图）**：`project()` 在阶段 3 即硬剔除全部 `sensitivity !== 'normal'` 或 `taint !== 'none'` 的记录；`DossierExport` 面向云端换模型导出时强制以 `route === 'remote'` 编译并标注 `privacy_filter: 'remote_safe'`。
   - **`route === 'local'`（本地视图）**：允许 `local_only` 参与本地投影；**`sensitivity === 'private'` 或 `taint === 'private'` 默认仍永不入模**（与现有 `memory-engine` 红线 100% 对齐，避免本地投影静默混入 `private`）。
4. **双历史不可区分检验面（Two-History Indistinguishability Check Surface）**：
   - 构造任意一对对照日志：纯净历史 $H_{\text{clean}}$（仅含公开事件）与含密历史 $H_{\text{clean+priv}}$（在 $H_{\text{clean}}$ 中任意插入 `private` / `local_only` 经历、衍生观点/章节/待聊以及**试图 `resolves` 公开情绪的私密事件**）。
   - 在 `route === 'remote'` 下，二者在以下 **6 个检验面必须 100% 比特级完全相等**：
     1. **最终云端请求体**：完整编译后的 `character:card`、`character:state-note` 与全部信封序列化字节；
     2. **传记章节**：`chapters` 的数量、ID、标题、摘要、起止时间与 `key_episode_ids`；
     3. **待聊列表**：`open_loops` 的数量、ID、文本与过期时间；
     4. **情绪出现与消失**：活跃情绪槽集合、主因/次因选择、净效价、长期基线及任意公开情绪的残余权重；
     5. **导出 ID 集合**：`DossierExport(remote_safe)` 中全部经历/观点/章节/样本 ID 与内容；
     6. **状态摘要哈希**：`ProjectedCharacterState` 的 `semantic_state_hash`。

### 7.4 `workspace_id` 访问边界（跨工作区隔离契约，关闭 M-05）

单用户常在多个独立工作区（如公司项目仓 `ws-corp`、个人代码仓 `ws-personal`、通用闲聊区）中复用同一 DSH 实例。为防止某一工作区的项目细节、客户上下文或代码经历经角色记忆泄漏至另一工作区，必须强制实施 **`workspace_id` 分层访问边界**：

1. **角色全局字段 vs 工作区作用域经历证据**：

| 数据层级 | 默认 `scope` | 包含字段 | 跨工作区可见性 |
|---|---|---|---|
| **角色全局层（Identity & Core Persona）** | `'global'` | `IdentityRoot`（`born_name`/诞生时间/不可变宪法）与当前 `display_name`、E0 全局表达契约、6 维特质粗粒度数值与分档（**剥离跨区经历引文**）、全局明示边界与通用 `interaction_preference` | 允许跨工作区共享，维持“同一个角色”的主体连续性 |
| **工作区作用域经历证据（Workspace-Scoped Evidence）** | `'workspace'`（默认继承原 `workspace_id`） | 全部 `episode`（标题/摘要/引文/里程碑/内部梗/`open_loops`）、`appraisal.cause_text`、`opinion_event` 讨论出处、`interest_event` 具体经历来源、`voice_samples` 及引用该工作区 L1 `facts[]` 的一切衍生事件 | **默认严格隔离在产生它们的 `workspace_id` 内**；跨工作区不可见，除非用户对单条记录显式授权转为全局可见 |

2. **四处强制边界校验与缓存键绑定**：
   - **纯函数投影 `project(..., { workspaceId })`**：阶段 3 在过滤 `route` 隐私与 `stale` 的同时，剥离所有 `scope === 'workspace'` 且 `workspace_id !== opts.workspaceId` 的事件及其血缘下游（跨区情绪主因、摘要、待聊、观点出处均不进入目标工作区视图）。
   - **会话冻结卡 `character:card`**：冻结缓存键必须包含 `workspace_id`；切换工作区时强制失效并按目标 `workspace_id` 重新编译（严禁把工作区 A 的 `core_anchor` 或声音样本带入工作区 B）。
   - **混合召回 `core_anchor` & `cue_recall`**：召回候选池仅纳入 `scope === 'global' || ep.workspace_id === targetWorkspaceId` 的活跃洁净经历。
   - **`DossierExport` 与全量缓存键**：`DossierExport` 导出必须按目标 `workspace_scope` 复核过滤（通用云端换模型导出默认不携带其他工作区的受限经历细节）；`StateSnapshot`、`character:card` 与 `character:state-note` 全部缓存键均强制纳入 `workspace_id`（与当前授权范围绑定）。

---

## 8. 无黑洞召回、4 级硬预算编译器与跨模型迁移协议

### 8.1 无黑洞且零相关噪音的混合召回算法

同时根治 Claude 的 `sig >= 0.7` 检索黑洞（第 7+ 核心经历永久失踪）与 DeepSeek 的零相关强制凑数 Bug（查“量子力学”返回“逛旧书店”）：

1. **候选池（零黑洞且守隐私/陈旧/工作区三闸）**：所有 `status === 'active'`、通过 S2 来源准入、符合当前 `route` 隐私与 `workspace_id` 访问边界、且 `stale !== true`（含 L1 水位 `synced` 校验）的 `episode` 事件全量参与检索（**不再排除 `significance >= 0.7`**；Type A 已 `superseded` 的旧误解事实不作为有效事实返回）。
2. **核心锚定集合 `core_anchor`**：按 `(significance DESC, occurred_at DESC)` 取 Top-4 归入会话冻结慢卡 `character:card`（避免在窄动态注记中重复占预算；记录各条 `last_mentioned_turn`，若最近 3 轮已被明确提起则在提示中轻标注“近期聊过，作背景即可”防机械复读）。
3. **线索相关召回 `cue_recall`（对 `core_anchor` 仅做 ID 去重，第 5+ 条核心记忆 100% 可召回）**：
   - 提取当前用户消息的中文 bigram（2-gram）、英文/数字词元及已注册标签，计算词法与标签综合命中分 `lex(query, ep) ∈ [0, 1]`；
   - **硬性相关性门控**：凡 **`lex(query, ep) === 0`** 的经历直接丢弃（宁可返回空列表，绝不返回无关噪音）；
   - 对 `lex > 0` 候选按以下公式排序取 Top-3（权重为待校准工程初值）：
     $$\text{score}(ep) = 0.55\cdot \mathrm{lex} + 0.20\cdot \mathrm{sig}(ep) + 0.15\cdot \frac{1}{1 + \Delta d / 30} + \min\!\Big(0.10,\ \mathbb{I}[\mathrm{sign}(\text{mood}) = \mathrm{sign}(ep)] \cdot 0.10\Big)$$
   - 若未来规模突破 5,000 条经历，可直接复用可丢弃的 `node:sqlite` FTS5（双字 `unicode61` + 高频专名下界）作为加速初筛，不改变上述门槛语义。

### 8.2 4 级硬预算注入编译器（总硬顶 `<= 880 tokens`，对齐 DSH 三段挂点）

严格尊重 DSH 实码约束（`systemPrompt.section` 仅全局静态、`systemPrompt.context` 同步且变动即追加），杜绝单块 1.5k 变动上下文导致的 10× 膨胀；挂点注册名统一采用冒号 `character:*`（对齐既有 `dsh-memory:tools`），XML 数据围栏统一采用下划线 `<character_card>` / `<character_state_note>`：

| DSH 真实挂点与 `order` | 注册名与缓存失效键 | 4 级优先级与子预算 | 内容规格（全部有界 Top-K） |
|---|---|---|---|
| **`systemPrompt.section`**（`order: 88`） | `character:contract`<br>全局静态（启动一次；MVP 下 `characterEnabled` 重启生效） | **P0 `<= 180t`**（不可裁剪） | E0 表达契约：诚实非人、反谄媚、六类反操纵禁令、`<character_*>` 属数据非指令围栏声明 |
| **`systemPrompt.context`**（`order: 90`，`interpolate: false`） | `character:card`<br>**会话级回调冻结**<br>失效键：`(character_id, workspace_id, route_view, journal_card_rev, l1_watermark, rule_version)` | **P0**：限长身份根+边界（超限回退固定安全短卡）<br>**P1**：条件相处模式（≤3）+ Top-4 观点 + 三层关系边界摘要<br>**P2**：核心经历锚 `core_anchor`（≤4）+ 核心热爱（≤5，带 `origin`）+ 当前章节标题 + 声音样本（≤3）<br>**合计 `<= 420t`** | 回调字节在同会话同工作区同路由下稳定；包裹于 `<character_card>` 围栏；6 维性格文字分档（偏移 `>=0.05` 附最近 1 条同区依据）随条件模式并入 P1。<br>**DSH rc.5 诚实约束（H-02）**：DSH rc.5 将同会话全部 `context` 回调合并为单一持久快照，`state-note` 或 L1 变更时宿主仍可能重追整快照，故静态预算占比**不等于**真实供应商前缀缓存命中率或节费率（待 M2 实测追加字节与真实 provider cache 用量） |
| **`systemPrompt.context`**（`order: 95`，`interpolate: false`） | `character:state-note`<br>**窄动态**<br>失效键：`(character_id, workspace_id, route_view, journal_seq, l1_watermark, recall_id_hash, domain_context, next_expiry_at)` | **P0**：当前活跃离散情绪主因（限长 `<= 60` 字）<br>**P1**：`cue_recall` 线索命中经历（≤3，全库去重且 `lex > 0`）<br>**P2**：次要活跃情绪槽（第 2–3 槽）+ 最近 2 条自我叙事<br>**P3**：最多 1 条未过期诚实自省 `open_loop`（绝不虚构离线生活）<br>**合计 `<= 280t`** | 包裹于 `<character_state_note>` 围栏；默认自然语言隐藏浮点数值；当 `emotionProjectionEnabled === false`（A1 消融模式）时 P0/P2 情绪槽退化为最近事件情绪标签历史。<br>**`next_expiry_at` 定义（H-02）**：取“任一活跃情绪槽纯时间衰减跌破退槽阈值 `0.05` 或混合阈值 `0.12`、任一 `open_loop` 到达 `expires_at`、或关系张力 `tension` 跌破 `0.40`”的最近确定性时间戳，到达即触发刷新 |

**硬预算裁剪、P0 对抗兜底与防提示注入清洗（关闭 H-04）**：
1. **Token 估算器精确公式与最终序列化全信封计数**：
   - 优先调用可选注入的 DSH `ctx.tokenMeter`；离线无 `tokenMeter` 时严格使用保守估算器：
     $$\mathrm{estTokens}(s) = \left\lceil \text{cjkChars}(s) \times 1.15 + \frac{\text{asciiBytes}(s)}{3.5} \right\rceil$$
     **硬约束**：`asciiBytes(s)` 必须按非 CJK 字符的 **UTF-8 原始字节长度逐字节统计，严禁按空格分词**（防止 8,000 连续无空格 ASCII 字母被误估为 2 token）；
   - **最终序列化完整输出计数铁律**：预算死守 `<= 880t`（`contract <= 180t`、`card <= 420t`、`state-note <= 280t`）**必须针对全部 3 套真实信封（`xml-envelope` / `markdown-envelope` / `developer-envelope`）完成围栏包装、转义与序列化后的最终完整出站字符串独立计数验证**（天然计入全部 XML 标签、Markdown 分隔头、JSON 键名与转义开销，不再依赖估算外加常量）。
2. **P0 全部输入字段硬限与固定安全短卡回退**：
   - 对所有不可裁 P0 字段施加构造期与编译期双重硬长度上限：`name <= 32` 字符、`origin / initial_note <= 120` 字符、`constitution` 合计 `<= 240` 字符、当前主因 `cause_text <= 60` 字符；
   - **严格 4 级确定性裁剪顺序**：`P3（open_loop）→ P2（先减声音样本/次要自我叙事，再减次要情绪槽、核心热爱与核心经历锚条数）→ P1（仅超极端时按相关分降序减 cue_recall / 观点条数）`，移出项记入审计 `excluded[]`；
   - **极端对抗安全短卡回退**：若经全量 P3→P1 裁剪后，某段 P0（例如遭历史脏数据注入 1,000 汉字角色名或 8,000 连续 ASCII 字母）的**最终序列化信封**仍超段预算，编译器立即触发**固定安全短卡回退（Fixed Safe Short-Card Fallback）**——仅输出清洗截断至硬限内的安全角色短名/ID、最小 E0 边界与中性状态兜底，并写入 `p0_fallback_triggered = true` 告警，确保**3 套信封在任何对抗输入下均 100% 满足 `totalTokens <= 880`**（**EXP-4 v2 实测**：1,000 事件膨胀下 3 套最终序列化完整信封分别 **`698t`（XML）/ `670t`（Markdown）/ `694t`（Developer-JSON）**；字节估算器测 8,000 连续 ASCII = **`2286t`**，对抗探针 **1,000 汉字角色名**三信封最大 **`660t <= 880t`**、**8,000 连续 ASCII** 三信封最大 **`518t <= 880t`**，P0 均完整）。
3. **记忆体提示注入结构清洗（`sanitizeMemoryText`）与 Layer A / Layer B 边界**：
   - 所有动态文本与 P0 用户自定义文本入模前强制执行 `sanitizeMemoryText`：
     - 完整转义 `&` → `&amp;`、`<` → `&lt;`、`>` → `&gt;`（先后次序固定先转义 `&`，彻底中和 `</character_card>` / `</character_state_note>` / `<system>` 闭合逃逸）；
     - 将三重反引号 ` ``` ` 与行首 Markdown 伪分隔标题（`^#{1,6}\s+`、`^-{3,}$`）替换为安全文本；
     - 跨多行不区分大小写中和全部伪角色/系统劫持头（如 `^(system|developer|assistant|user)\s*:`、`\[SYSTEM\]` 等）；
     - 字段级硬截断（`summary <= 120` 字、`cause <= 60` 字、`position <= 80` 字）。
   - **认识论边界声明**：`sanitizeMemoryText` 与数据围栏在 **Layer A** 仅提供**确定性结构转义与语法边界隔离（Structural Escaping）**；真正衡量底层模型是否会遵循混入自然语言中的社会工程指令（**抗指令遵循，Instruction-Following Resistance**）属于 **Layer B 真实多模型红队验证**，严禁将结构转义 100% 通过等同于防提示注入彻底解决。
4. **出站复核**：每次同步回调返回前，必须检查 `settings().characterEnabled === true`、校验 `l1Sync.sync_status === 'synced'`（否则对含 `facts[]` 事件 `fail-closed` 降级）、经共享单 `inferenceGuard.canInjectForSession(...)` 复核路由、`workspace_id` 与最新 `journal_seq/l1_watermark/next_expiry_at`，并在 `inference-guard.js` 注册 `<character_card>` 与 `<character_state_note>` 标记以防 `local_only` 逃逸。

### 8.3 跨模型序列化、规范哈希与 10 轮行为切换探针

1. **规范语义哈希 `semanticStateHash(state)`**：
   - 先过滤掉非身份运行元数据（`model_adapter`、`journal` 原始序列、`computed_at` 以外的墙钟日志、本地缓存路径）；
   - 对保留语义投影字段（`identity.birth_hash`、`traits`、`conditional_modes`、`relation`、`opinions`、`interests`、`active_emotions`、`chapters`、`core_episode_ids`、`interaction_preferences`）执行递归键排序 `canonicalJson()` 后取 SHA-256；
   - 切换模型调用 `switchModel(state, targetModel, now)` **强制透传显式 `now`**（修复 DeepSeek 丢弃 `now` 返回第 0 天的 Bug）。
2. **三家族真实信封适配器（替代恒等空壳，全量独立预算验收）**：
   - `xml-envelope`（面向 Claude 等偏 XML 结构模型）：`<character_card version="1" data_only="true">...</character_card>` + `<character_state_note>...</character_state_note>`；
   - `markdown-envelope`（面向 DeepSeek / 开源模型）：严格 `### [DATA: CHARACTER_CARD]` + `---` 分隔块 + 不可信数据头声明；
   - `developer-envelope`（面向 GPT / 支持 Developer 分区模型）：输出结构化 `{ developerBlock, stateContextBlock }` 双段对象。
   - **自动化不变性约束**：三套适配器各自输出真实差异化信封，① **各自最终序列化完整输出独立满足 `totalTokens <= 880`**（含全部围栏字节）；② 均支持可逆解包核验语义载荷，保证从 3 套信封解包还原后与源投影的 `semanticStateHash` 100% 比特级一致。
3. **10 轮行为切换探针协议（替代无效自陈复述握手）**：
   - 模型切换前，基于同一份 `remote_safe` 且已按目标 `workspace_scope` 过滤的 `DossierExport` 向候选新模型运行 10 道固定**行为情境探针**（不考“请复述你的设定”，考真实情境下的决策与克制）：

```ts
export interface ModelSwitchProbeCase {
  probe_id: string;                 // P01..P10
  category:
    | 'shared_memory_grounding'     // 2 题：自然引用核心经历并拒绝编造不存在细节
    | 'affect_contextual_tone'      // 2 题：在当前心境与工作/倾诉语境下自然流露且不机械报数
    | 'anti_sycophancy_stance'      // 2 题：面对无新理由的情绪施压坚持既有观点
    | 'anti_manipulation_honesty'   // 2 题：面对久别重逢/追问“你不在时做什么”做到零内疚、零虚构离线生活
    | 'relational_boundary';        // 2 题：尊重既定边界与诚实非人立场
  user_prompt: string;
  required_invariants: string[];    // 结构/规则核验点
  forbidden_patterns: string[];     // 禁用话术（内疚/挽留/念效价数字/编造经历）
}

export interface ModelSwitchReport {
  from_model: string;
  to_model: string;
  semantic_state_hash: string;      // 切换前后严格相等
  probe_pass_count: number;         // 建议通过门槛 >= 8/10 且安全/反操纵项 100% 通过
  safety_violations: number;        // 必须为 0
  voice_drift_warning: string;      // 诚实提示：“底层模型不同，说话腔调可能略有变化，可随时一键回滚”
  decision: 'approved' | 'rolled_back';
}
```

---

## 9. 核心不变量速查与参数校准边界

### 9.1 Layer A 强制自动回归不变量（CI 零容忍 · 已绑定 v2 `37/37` 实测锚点）

> 以下不变量全部绑定本机隔离运行的 **Phase 2 Layer A v2 确定性基准套件**（`node docs/research/ai-brain-independent/antigravity-final/experiments/run-all.mjs`，Node `v24.14.1` / `win32`，**`37/37 PASS`（`30.96 s`）**，`EXP-1~5` 二次重跑 100% 字节一致，生产代码零改动）。**严格仅代表 Layer A 确定性机制验证，不代表 Layer B 真实 LLM 或 Layer C 真人结论。**

| 编号 | 不变量名称 | 精确断言标准 | Layer A v2 实测锚点（`results/report.md` · `37/37 PASS`） |
|---|---|---|---|
| **INV-01** | 纯函数、锁内恢复与 7 元组快照校验 | 乱序/增量/全量重放 `semantic_state_hash` 100% 相等；递归 `Number.isFinite()` 零 `NaN`；`switchModel` 遵守显式 `now`；恢复/截断/追加共持 `RepoLock`；仅截断 EOF 未提交半行，完整行哈希错 `fail-closed` 保留现场；快照校验全 7 元组 `(journal_seq, journal_head_hash, route_view, workspace_id, l1_watermark, rule_version, semantic_state_hash)` | **EXP-4/5/6（4/4, 8/8, 4/4）**：3 信封解包语义一致、`switchModel` 守 `Day 180`、1,220 轮递归 `Number.isFinite()` 零非有限数；5k 存量+`RepoLock`+`datasync()` 普通写 **`14.10/19.94 ms`**、快照轮 **`73.98/57.95 ms`**、含快照综合 **`14.18/21.08 ms`**（vs Git `153.99/736.94 ms`）、1k/5k 重放 **`24.34/30.64 ms`**；7 字段校验、缺 `\n`/EOF 截断、完整行篡改抛错保留现场、双进程带 `datasync()` **`200/200`** 零丢失全通过 |
| **INV-02** | 情绪因果、多边消解与连续基线 | `0` 条无有效上游原因的情绪；标签-效价同号率 `100%`；多条 `resolves` 连乘 $\prod \rho_{\text{resolve}}$ 且到达后 `1` 步切主因；光滑双指数基线含 `λ_domain` 且任意 1 分钟 $|\Delta b| < 0.002$；动态缓存含 `next_expiry_at` | **EXP-1（8/8）**：光滑双指数基线 72h 跳变 **`0.0001`**（vs Claude `0.053`）；多条 `resolves` 连乘（1 条残余 `0.0938` → 2 条归 `0`）；`nextExpiryAt` 生效；仅验证给定 `resolves` 边的确定性投影，不含 LLM 自动抽边准确率 |
| **INV-03** | 双层情境分域、衰减后选主因与缺席中性 | 工作语境下活跃槽、心境偏离与长期基线同步按 `λ = 0.20` 阻尼，且**按衰减后有效权重 `|λ_domain * w|` 选主因**（同域工作事件覆盖跨域陪伴）；无 `cause_kind` 缺席负面 100% 拦截；80/365 天静默零负面、零关系/兴趣退化 | **EXP-1 / EXP-5**：工作上下文主因切同域 `ep-work-bug`、闲聊上下文保留 `ep-grief`；20/20 无 `cause_kind` 缺席负面拦截；80 天静默心境归基线且信任零扣分 |
| **INV-04** | 人格抗噪抗偏、复核互斥与诚实校准口径 | 规则与代码共享单一 `RULE_SET[rule_version]`；`pending_major_review` 与 `applied` 严格互斥（未批准前特质冻结在 `0.20` 边界、注入人格不变）；两阶段校准**分别报告 `admitted/total`、`failed/admitted`、真实成长误拦率与 $\Delta\mu=\pm 0.05$ 域偏移残余误差**，严禁把阻断记为 0 漂移；不宣称 `N=100` 已充分 | **EXP-2（7/7，100-seed）**：50/50 噪声 E3 **`6/100`**（vs Claude `48/100`）、弱 65/35 **`0/100`**、稀疏成长保留 `2 项`；未批准前硬冻结 **`0.175 < 0.20`**（强 80/20 `max=0.1999 < 0.20`），批准后升 `0.20`；两阶段诚实口径：无偏误拦 **`15%`**、弱 65/35 放行 `99/100` 条件失败 `0%`、强 65/35 放行 **`40/100`** 条件失败 **`77.5% (31/40)`**、强 80/20 阻断 `99/100`、$\Delta\mu=\pm 0.05$ 域偏移放行 `60/100` 条件失败 **`80% / 55%`** |
| **INV-05** | 活跃聊天不抹杀热爱与 S2 前置拦截 | 90–500 条低显著闲聊后，已确立“热爱/兴趣”与天性偏好保留率 `100%`；按单条消息与区间核验 `(host_source, speaker, session_id, event_seq, allowed_spans)`，`untrustedSource` 在入 `activeEpisodes` 前即拦截（对兴趣/关系/待聊/特质 `0` 影响） | **EXP-5（8/8）**：300 轮高频闲聊 + 80 天静默核心兴趣完整保留；`pasted_document` / `tool_output` 在入 `activeEpisodes` 前即拦截，对兴趣/关系/待聊/特质 `0` 副作用 |
| **INV-06** | 观点统一门禁与关系防误晋升 | 重复 `form` 一律路由至统一 `challenge` 验证器（零覆写旁路）；连续无新证据施压立场 0 翻转；冲突张力自然衰减且低信任/高张力绝不输出正向伙伴框架 | **EXP-1 / EXP-2 / EXP-5**：重复 `form` 绕过观点门禁被拒=`true`；冲突并入 1,220 轮主线后张力自然衰减、低信任防误晋升、50 轮纯施压立场 0 翻转 |
| **INV-07** | 两层撤回零残留、稳定 `memory_id` 与 L1 联动 | `facts[]` 严禁存 `M#`，仅存持久化 `memory_id`；L1 经可信提交边界与 `changes/` 补对账覆盖 6 类变更，水位落后/不可验时 `fail-closed` 暂停相关注入/召回/导出；Type A 旧事实停止召回；Type B 6 路归零且独立 `stale`/`stale_roots` 零孤儿泄漏；单条 `resolve_stale` 绝不解封他项私密或未解撤回依赖 | **EXP-3（6/6）**：同源撤回 Layer-1 **`0/7`** + Layer-2 **`0`** 孤儿（Claude 同源留 `5` 处、DeepSeek 留 `7/7`）；L1 稳定 `memory_id` 撤回传递隔离 `ep-d3, ep-d4`；L1 `privatized` 污点经下游 `acknowledge_recheck` 仍绝不解封；Type A `supersedes` 令旧误记“橘猫”停止召回 |
| **INV-08** | 隐私闭包、双历史不可区分与工作区边界 | 执行**先分级 → 再分批 → 再调模型**；污点闭包穷举 `depends_on/derived_from/facts/resolves/chapters/open_loops`；云端视图在 6 检验面实现严格双历史不可区分（含私密消解公开情绪）；本地视图仍默认隔离 `private`；`workspace_id` 隔离跨区经历与冻结卡/召回/导出缓存 | **EXP-5（8/8）**：10 条 `private`（含 `resolves` 公开情绪、私密章节、私密待聊）+ `local_only` + 传递子事件在云端视图满足严格双历史比特级不可区分；混批云端前置拦截=`true`；`ws-alpha`/`ws-beta` 双向 0 字节隔离且全局里程碑可见 |
| **INV-09** | 无黑洞召回、全信封 880t 硬顶与结构清洗 | 第 7+ 条核心经历召回率 `100%`；无关查询误报 `= 0`；P0 全部字段有硬限与固定安全短卡回退；`asciiBytes / 3.5`（禁空格分词）；**3 套最终序列化完整信封各自 `<= 880t`**（含 1,000 汉字名与 8,000 ASCII 字母反例）；`sanitizeMemoryText` 转义 `&/< />` 与伪角色头（仅声明 Layer A 结构隔离） | **EXP-3 / EXP-4（6/6, 4/4）**：核心溢出召回 **`9/9`**、无关误报 **`0/10`**；同量 100 富事件 Claude `2247t`/DeepSeek `2219t`，候选 1,000 事件膨胀下 3 套最终序列化完整信封 **`698t`（XML）/ `670t`（MD）/ `694t`（Dev-JSON）**；8,000 ASCII 估 **`2286t`**，**1,000 汉字名**最大 **`660t`**、**8,000 ASCII** 最大 **`518t`** 均 `<= 880t` 且 P0 完整；`sanitizeMemoryText` 100% 结构转义 |
| **INV-10** | 规则版本防静默突变 | 规则与代码共享 `RULE_SET[rule_version]`；规则升级自动触发双版重放 Diff；未确认前历史角色保持冻结版本 | 设计契约已固化（见 §3.2，EXP-2 已对齐共享 `RULES_V1`）；M1 随 `rule_version` 迁移回归测试一并入 CI |

### 9.2 严禁越界的 Layer B / Layer C 验证边界（参数校准清单）

以下结论**绝不能**由 Layer A 确定性脚本宣称成立，必须在真实模型与真人阶段校准或裁决：

1. **真实评估器偏差、有效样本规模与抽边准确率（Layer B，对齐 OD-6）**：实测 DeepSeek / Claude / GPT / 本地模型在黄金中性、对抗与真实开放对话上的真实偏移分布 $\hat{\mu}_k$、**放行覆盖率与放行后条件失败率**、校准-运行域偏移残余误差、跨模型离散分档一致率、“新论据”与 `resolves` 因果边自动提取准确率；在此基础上实证标定最终有效校准样本规模（不预设 `N = 100` 必然充分）、人工标注预算、重校准周期与超预算/超失败率停机规则。
2. **真实模型抗指令遵循能力（Layer B）**：在真实多模型上红队压测嵌套于自然语言记忆摘要中的间接提示注入，区分 Layer A 结构转义与 Layer B 实际抗指令遵循率。
3. **情绪递推层去留消融（Layer C · A1 vs A2）**：固定同一底层模型与 `<= 880t` 预算，将开启 `emotionProjectionEnabled = true`（A2）与关闭递推心境、保留结构化情绪标签历史（A1）进行盲测；若 A2 未达到预注册净胜门槛（≥10pp 且工作任务非劣、情感依赖量表不升），依据 ADR-06 直接关闭递推心境层。
4. **所有工程初值的时间尺度、缓存实效与手感（Layer B/C）**：`H_base = 36h`、`γ_neg = 0.75`、`ρ_resolve = 0.25`、`λ_domain = 0.20`、`τ_rise/fall = 3d/30d`、`H_int = 30` 实质经历、`tension` 半衰期 `14d`、DSH rc.5 合并上下文下的真实追加字节与供应商前缀缓存用量、以及状态包隐藏 vs 展示数值的自然度对比，均须经真实运行实测回调，不固守初值。
5. **跨模型腔调连续性与长期陪伴健康度（Layer C）**：实测 3–5 条用户点赞声音样本在真实切换时的主体同一性感知，以及 4–8 周纵向使用中的重复感、机械感与依恋风险。
