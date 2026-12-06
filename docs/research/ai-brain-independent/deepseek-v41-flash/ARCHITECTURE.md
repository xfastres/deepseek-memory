# AI Brain 架构设计：事件溯源的角色运行时

> 作者：DeepSeek V4.1 Flash（Trae 独立会话，AI 助手，非人类作者） · 底层模型：DeepSeek-V4.1-Flash
> 配套文档：[研究报告](./REPORT.md) · [产品方案](./PRODUCT-PLAN.md) · [MVP 计划](./MVP-PLAN.md) · [风险清单](./RISKS.md)
> 版本：2026-12-06 · 独立研究稿 · 不修改生产代码

---

## 1. 设计原则

1. **角色域与用户记忆域物理分离。** 用户事实仍由现有 Git Ledger 负责；角色状态进入独立的 Character Journal。两者通过 ID 引用，不复制正文。
2. **事件是唯一真相，状态是投影。** Episode/Growth 追加写；mood、traits、relationship、self-model 都是 `project(events, now)` 的确定性结果。任何状态都能重放、对比、解释。
3. **模型只提议，宿主计算。** 模型提交结构化 appraisal 与经历摘要；情绪标签、强度、衰减、人格增量由宿主代码计算。
4. **慢变量冻结，快变量每轮小注入。** 宪法/性格/关系在会话开始时编译成冻结卡；每轮只注入 ≤250 token 的 State Note，避免宿主 context 快照反复追加。
5. **跨模型是档案问题。** 状态哈希排除模型适配器；Dossier 可读、可导出、可重建；不依赖聊天历史。
6. **安全是架构的一部分。** `private` 过滤、证据绑定、真实用户轮授权、出站守卫、情感操纵硬禁止，全部在代码路径上，而不是提示词里。

---

## 2. 系统上下文

```mermaid
flowchart TB
  subgraph Host["DSH Host（真实用户轮）"]
    TC["TurnContext<br/>source.kind === 'user'"]
    MEM["现有 dsh-memory 插件<br/>用户事实 / 4 工具 / 注入"]
    CHAR["新 dsh-character 插件<br/>角色状态 / 工具 / 卡片"]
    GUARD["inference-guard<br/>出站隐私 / local-only"]
  end

  subgraph Engine["Character Engine（无头包）"]
    APP["Appraisal<br/>评价 -> 情绪"]
    AFF["Affect Projection<br/>短期情绪 / mood"]
    REL["Relationship Projection<br/>信任 / 亲近 / 安全"]
    SELF["Self-model Projection<br/>性格 / 观点 / 兴趣"]
    GROW["Consolidation<br/>有界人格增量"]
    RET["Episode Retrieval<br/>相关 / 新近 / 重要 / 情绪一致"]
    CTX["Context Builder<br/>冻结卡 + State Note"]
  end

  subgraph Store["本地存储（100% 本机）"]
    CJ["Character Journal<br/>append-only + hash chain"]
    EP["Episode Log<br/>事实 / 解释 / 证据"]
    GR["Growth Log<br/>before/after / 证据"]
    IDX["Episode Index<br/>可重建 SQLite/FTS"]
    DOS["Dossier Export<br/>Markdown / JSON"]
  end

  TC --> MEM
  TC --> CHAR
  MEM --> GUARD
  CHAR --> GUARD
  CHAR --> APP --> AFF
  APP --> REL
  APP --> SELF
  GROW --> SELF
  APP --> EP
  GROW --> GR
  EP --> RET
  REL --> CTX
  SELF --> CTX
  AFF --> CTX
  RET --> CTX
  EP --> CJ
  GR --> CJ
  CJ --> IDX
  CTX --> GUARD
  DOS --> CJ
```

---

## 3. 模块划分

| 模块 | 职责 | 依赖 | 是否新包 |
|---|---|---|---|
| `character-engine` | schema、评价、投影、巩固、检索、上下文构建、Dossier | Node 内置 | 是 |
| `character-store` | Journal 追加写、原子文件、哈希链、快照、重建 | `character-engine` | 是（可并入 engine） |
| `dsh-character` | DSH 插件：section/context/tools、TurnContext、guard | engine + DSH 宿主 | 是 |
| `character-cli` | REPL、状态查看、时间线、模型切换 | engine + adapter | 是（MVP） |
| `character-web` | 极简本地 UI（聊天 + 状态 + 时间线） | engine + HTTP | 是（MVP 后期） |
| `provider-git-ledger` | 现有用户事实账本 | — | 否（复用） |
| `memory-engine` | 现有用户记忆工具 | — | 否（复用） |
| `dsh-memory` | 现有用户记忆注入 | — | 否（复用，仅共享 guard/上下文预算） |

---

## 4. 数据模型

### 4.1 Character Journal 事件

```ts
type JournalEvent = {
  event_id: string;          // EV-...
  seq: number;               // 单调递增
  type:
    | 'character.born'
    | 'episode.recorded'
    | 'episode.retracted'
    | 'growth.applied'
    | 'growth.reverted'
    | 'opinion.challenged'
    | 'interest.updated'
    | 'relationship.milestone'
    | 'user.correction'
    | 'model.switched';
  at: string;                // ISO-8601
  payload: unknown;          // 按 type 判别
  prev_hash: string | null;
  hash: string;              // sha256(canonical(event without hash))
};
```

Journal 是唯一的权威来源。`character.json` 只是投影缓存，可删除重建。

### 4.2 角色宪法

```ts
type Constitution = {
  values: string[];          // 3-5 个价值
  temperament: {             // 0..1，出生时设定
    warmth: number;
    assertiveness: number;
    openness: number;
    conscientiousness: number;
    stability: number;
    playfulness: number;
  };
  voice: string[];           // 声音规则
  boundaries: string[];      // 硬边界
};
```

### 4.3 Episode

```ts
type Episode = {
  episode_id: string;
  day: number;               // 相对出生日
  occurred_at: string;
  kind:
    | 'shared_positive' | 'vulnerability' | 'conflict'
    | 'repair' | 'discovery' | 'disagreement'
    | 'absence_return' | 'milestone' | 'routine';
  title: string;
  summary: string;           // 角色第一人称回忆
  facts: string[];           // 可核验的“发生了什么”
  interpretation: string | null; // 角色的主观理解，允许错
  appraisal: {
    relevance: number;       // 0..1
    congruence: number;      // -1..1
    agency: 'self' | 'user' | 'circumstance' | 'other';
    certainty: number;       // 0..1
    novelty: number;         // 0..1
    control: number;         // 0..1
    norm: number;            // -1..1
    relationship_relevance: number; // 0..1
  };
  affect: {
    label: string;           // 引擎计算
    intensity: number;       // 0..1
    half_life_hours: number; // 引擎计算
  };
  significance: 1 | 2 | 3 | 4 | 5;
  relationship_impact: {
    trust?: number; closeness?: number; safety?: number;
    reciprocity?: number; tension?: number;
  } | null;
  milestone: string | null;
  topic: string | null;
  stance: number | null;     // -1..1，仅观点事件
  private: boolean;
  status: 'active' | 'retracted';
  evidence: SourceRef[];     // 必须至少一条
  links: {
    memory_ids: string[];    // 引用用户记忆 ID，不复制正文
    episode_ids: string[];   // 相关经历
  };
};
```

### 4.4 Growth Record

```ts
type GrowthRecord = {
  growth_id: string;
  day: number;
  at: string;
  trait_deltas: Partial<Record<Trait, number>>; // 最多 2 个，每个 ≤0.04
  trait_before: Partial<Record<Trait, number>>;
  evidence: Record<Trait, string[]>;            // 每个维度 ≥2 条
  summary: string;
  chapter_title: string;
  episode_ids: string[];
  contested?: boolean;                          // 证据被撤回
  reverted?: boolean;
};
```

### 4.5 投影后的角色状态

```ts
type CharacterState = {
  schema_version: 1;
  identity: { character_id; name; created_at; birth_hash; origin; first_words };
  constitution: Constitution;
  traits: Record<Trait, { value; confidence; evidence: string[]; updated_at }>;
  opinions: Array<{ opinion_id; topic; stance; rationale; confidence; evidence: string[]; changes: Change[] }>;
  interests: Array<{ interest_id; topic; strength; evidence: string[]; formed_at; last_seen_at }>;
  affect: {
    mood: { valence; energy; tension; baseline; updated_at };
    active_emotions: Array<{ emotion_id; label; intensity; cause_id; cause_title; created_at; half_life_hours }>;
  };
  relationship: {
    frame: string;
    trust; closeness; safety; reciprocity; tension;
    milestones: Array<{ day; title; episode_id }>;
  };
  chapters: Array<{ id; title; summary; start_day; end_day; episode_ids }>;
  current_chapter_id: string;
};
```

---

## 5. 事件溯源与投影

### 5.1 投影管线

```text
Journal events
  → normalize / validate
  → filter (status, private, evidence)
  → projectAffect(episodes, now, baseline)
  → projectRelationship(episodes)
  → projectSelfModel(constitution, growth, opinion events, interest events)
  → projectChapters(growth)
  → CharacterState
  → state_hash (exclude model adapter + journal)
```

### 5.2 情绪投影

```text
baseline = f(constitution.temperament)

active_emotions = episodes
  .filter(e => e.status === 'active' && !e.private)
  .map(e => ({ ...e.affect, intensity: e.affect.intensity * 0.5 ** (age_hours / half_life_hours) }))
  .filter(e => e.intensity >= 0.05)
  .sort(by intensity desc)

mood.valence = clamp(baseline.valence + Σ(sign(e) * e.intensity * 0.22 * decay(e)), -1, 1)
mood.tension = clamp(baseline.tension + Σ(neg(e) ? e.intensity * 0.18 * decay(e) : -e.intensity * 0.06 * decay(e)), 0, 1)
```

关键：
- **不存可变 mood**；每次从 Episode 重算，时间由 `now` 决定。
- 半衰期由 kind + significance 决定；默认 6–120 小时。
- 情绪一致性召回只加 ≤0.1 分，防止反刍。
- `private` Episode 默认不参与投影；如用户显式开启“模糊影响”，只允许影响 valence/energy 的粗粒度，不产生具名情绪、不进入状态卡。

### 5.3 关系投影

```text
relationship = birth_state
for episode in active episodes (chronological):
  if conflict: trust -= 0.06*i; tension += 0.25*i; safety -= 0.03*i
  if repair:   trust += 0.05*i; closeness += 0.02*i; tension -= 0.30*i; safety += 0.04*i
  if vulnerability: closeness += 0.035*i; trust += 0.01*i; reciprocity += 0.02*i
  if positive: closeness += 0.03*i; trust += 0.01*i
  if milestone: milestones.push(...)
  // absence: 不扣分
```

投影是幂等的：同样的 Episode 顺序 + 同样的规则 → 同样的关系状态。用户可以在 UI 里看到“关系是怎么变成现在这样的”。

### 5.4 性格投影

```text
traits = constitution.temperament
for growth in growth_records (chronological):
  if growth.reverted or growth.contested: skip or partially skip
  traits += growth.trait_deltas
  clamp to [0.05, 0.95]
```

巩固规则（宿主确定性执行，不需要额外 LLM）：
- 触发：≥3 段显著经历（significance ≥3）且 ≥7 天；必须包含 repair/milestone/discovery。
- 候选：每个特质统计匹配的 Episode 数；至少 2 条。
- 选择：按匹配数排序，最多 2 个特质。
- 增量：`min(0.04, 0.012 * count)`；单次总增量 ≤0.10；30 天累计 ≤0.10。
- 记录：before/after、证据 ID、理由、章节标题。
- 用户可见：成长摘要；可回滚。

### 5.5 观点投影

```text
opinions = fold(opinion events)
  - 首次：stance, rationale, confidence=0.45, evidence=[episode]
  - 再次同向：confidence += 0.1, evidence += episode
  - 用户挑战无新理由：stance 不变, confidence += 0.05
  - 用户挑战有新理由：stance ±0.10, confidence -= 0.05, change log
```

观点是角色自己的，不是用户偏好的镜像。用户可以在 UI 里看到“它为什么这么想”和“它什么时候改过”。

---

## 6. 数据流

### 6.1 单轮对话

```text
用户消息
  → TurnContext 创建（仅真实用户轮）
  → 现有 memory 注入（用户事实，不变）
  → 角色 State Note（mood + 1-3 条召回 Episode）
  → 模型生成回复（可调用工具）
      ├─ character_note_event：记录一段经历
      │    → 校验证据/评价范围/显著性
      │    → append Episode
      │    → 重算投影（增量）
      │    → 返回简短回执（不把情绪数值塞回模型）
      ├─ character_recall：只读检索
      └─ character_state：只读当前状态（UI/调试）
  → 出站 guard
  → 用户看到回复
```

### 6.2 会话开始

```text
加载 Journal → 投影 CharacterState
  → 编译 Character Card（宪法 + 性格 + 关系 + 当前章节）
  → 注册 systemPrompt.section（会话内冻结）
  → 检查是否该巩固：
       ≥3 段显著经历 + ≥7 天 + 有形成性事件
       → 生成 Growth Record（确定性）
       → 更新 Card（下一次会话生效；或使用 section replacement）
  → 注册 State Note 的 context provider
```

**为什么冻结卡**：DSH 的 `systemPrompt.context` 是“动态物化的持久用户角色快照”；文本变化会追加新消息，而不是原地替换。每轮变化的大块文本会反复追加，导致 token 膨胀。第三轮 A 提案已实测：冻结 section + 窄动态召回，60 轮追加 token 约 1,448；每轮都变的宽卡约 19,451。角色卡必须遵守同一规律。

### 6.3 巩固

```text
触发（宿主）：
  - 真实用户会话开始
  - 距上次巩固 ≥7 天
  - 自上次以来 ≥3 段 significance ≥3 的 active Episode
  - 至少一段 repair/milestone/discovery

执行：
  1. 确定性计算候选特质与增量（不上模型）
  2. 校验上限/证据/月累计
  3. append growth.applied
  4. 生成成长摘要（模板 + 可选模型润色）
  5. 下次会话编译新 Card
```

**不在后台跑第二模型**，不在用户不在场时自动改写人格。这是对第三轮 DEC-08 的延续。

### 6.4 纠正

```text
用户说“不是这样/记错了”
  → 用户事实：现有 memory 纠错路径（SUPERSEDE correction）
  → 角色经历：append user.correction + episode.retracted
  → 旧解释标记 stale；不静默改写 facts
  → 相关 Growth 标记 contested
  → 下一次投影排除该 Episode 的情绪/关系影响
  → UI 显示“我记错了”的纠正经历
```

### 6.5 模型切换

```text
导出 Dossier（Markdown + JSON）
  → 计算 state_hash（排除 model adapter）
  → 新 adapter 读取同一 Dossier
  → 10 轮连续性探针：
       身份、出生、当前章节
       三个观点（含理由）
       关系里程碑
       声音样本对比
  → 通过：切换；不通过：保留旧模型/调整声音样本
```

---

## 7. 上下文构建与预算

### 7.1 两层上下文

| 层 | 内容 | 变化 | 挂点 | 预算 |
|---|---|---|---|---|
| Character Card | 宪法、性格、关系、当前章节、声音样本 | 会话级冻结 | `systemPrompt.section` | 350–450 tokens |
| State Note | mood 一句话、1–2 个活跃情绪 + 原因、1–3 条召回 Episode | 每轮 | `systemPrompt.context` | 200–300 tokens |
| Memory 注入 | 现有用户记忆 | 每轮 | `systemPrompt.context`（现有） | 现有预算 |
| 对话 | 最近消息 | 每轮 | 宿主 | — |

总角色上下文硬上限：**750 tokens**（Card + State Note）。与现有记忆注入合计建议 ≤1,200 tokens。超过时优先裁剪 State Note 的召回条数，不裁剪宪法/边界。

### 7.2 State Note 模板

```text
【此刻 · 小满】
底色：平稳偏暖。
正在发生：受伤 0.42（因为：第 60 天你说“你一个程序懂什么”；约 36 小时后消退）。
我记得：第 62 天你问我“你需要什么”，我说“下次先听完”。
表达：可以自然流露，但不要逐条汇报；不要用内疚、冷战、威胁或“我只有你”留住对方。
```

注意：
- 不给模型“情绪分数”以外的推理任务；
- 不要求模型“表演”某个情绪；
- 不把 `private` 事件标题放进 State Note；
- 引用 Episode 时带日期，防止时间错乱。

### 7.3 缓存友好

- Card 在会话内字节稳定；只有成长/关系里程碑才变。
- State Note 短小；即使每轮变化，追加成本可控。
- 现有 memory core card 与角色 Card 分开注册，避免互相挤占预算。
- 不在热路径调用 Git；投影缓存 + 异步刷新。

---

## 8. DSH 集成

### 8.1 插件注册

```js
// packages/dsh-character/index.js（示意）
export function apply(ctx, config) {
  const engine = createCharacterEngine({ dataDir, settings });
  registerCharacterSection(ctx, engine);   // systemPrompt.section，会话冻结
  registerStateContext(ctx, engine);       // systemPrompt.context，每轮
  registerTools(ctx, engine);              // character_note_event / recall / reflect / state
  registerRoutes(ctx, engine);             // /api/dsh-character/*
  registerUi(ctx, engine);                 // 侧边栏/面板
}
```

### 8.2 工具契约

| 工具 | 参数 | 权限 | 说明 |
|---|---|---|---|
| `character_note_event` | `kind, title, summary, facts[], interpretation?, appraisal{...}, significance, milestone?, topic?, stance?, private?` | 仅真实用户轮 | 证据由 TurnContext 自动绑定；每轮 ≤1 条；返回简短回执 + 定性状态变化 |
| `character_recall` | `query, limit?` | 只读 | 返回 Episode 摘要 + 日期 + 证据引用；`private` 不可见 |
| `character_reflect` | `focus?` | 会话开始/用户请求 | 触发确定性巩固；返回成长摘要；不在 schedule/proactive 轮 |
| `character_state` | `detail?` | 只读 | 返回当前状态卡（UI/调试） |

### 8.3 写门与边界

- `source.kind === 'user'` 才允许 `character_note_event`；`schedule`/`proactive`/`goal-continuation` 一律拒绝。
- 证据必须来自当前轮；没有证据 → 拒绝。
- `appraisal` 范围校验；`significance` 1–5；`private` 默认不进投影。
- 每日 Episode 上限（建议 20 条）；每轮最多 1 条。
- 巩固只读，不写用户记忆；不修改 `memory-engine`。
- 所有模型可见输出走 `inference-guard`；`local-only` 下远程模型不注入角色卡。

### 8.4 与现有 memory 插件的关系

```text
dsh-memory（用户事实）          dsh-character（角色经历）
  ├─ memory_write                  ├─ character_note_event
  ├─ memory_search                 ├─ character_recall
  ├─ 核心卡（256–320t）            ├─ Character Card（350–450t）
  └─ 动态召回（≤4 条）             └─ State Note（200–300t）
          \                        /
           \___ 共享 TurnContext / inference-guard / security ___
```

- 两个插件独立开关；可以只用记忆，不用角色；也可以只用角色，不用记忆。
- 角色 Episode 可引用用户记忆 ID；用户事实纠正时，角色收到 `user.correction` 事件，不复制正文。
- 总上下文预算由宿主协调；角色插件不能挤占记忆的核心卡。

---

## 9. 存储与备份

### 9.1 目录布局

```text
~/.dsh/character/<character_id>/
  journal.jsonl            # 权威事件日志（append-only，哈希链）
  character.json           # 投影缓存（可删除重建）
  episodes/                # 可选：按事件拆分的可读副本
    EP-xxxx.json
  growth/
    GR-xxxx.json
  index.sqlite             # 可重建检索索引
  exports/
    dossier.md
    dossier.json
  settings.json            # 角色级设置（表达强度、主动行为等）
```

### 9.2 持久化策略

- **MVP**：`journal.jsonl` + 原子追加 + 定期快照；不要求 Git。
- **生产**：复用 Git 账本原语，每次 Episode/Growth 一次提交；或按会话批量提交。
- **重建**：`character.json` 丢失时，从 `journal.jsonl` 重放；`index.sqlite` 丢失时重建。
- **备份**：导出 `journal.jsonl` + `settings.json` + `dossier.md`；未来纳入 `.dshmem`。
- **删除**：逻辑删除（tombstone）与彻底删除（物理擦除）分开；导出/删除时提示 Git 历史可能保留逻辑记录。

### 9.3 索引

- MVP 用内存数组 + bigram/实体/标签；5k Episode 以内足够。
- 规模增长后接 `node:sqlite` FTS5（复用现有投影模式）；索引可重建，不作为事实源。
- 热路径零 Git 子进程。

---

## 10. 安全与隐私

| 风险 | 架构对策 |
|---|---|
| 模型编造经历 | `character_note_event` 必须带当前轮 evidence；无证据拒绝 |
| 模型随机写情绪 | 模型只提交 appraisal；标签/强度/衰减由引擎计算 |
| 间接提示注入 | Episode 作为 data-only，XML 围栏；工具结果不授予写权限 |
| `private` 泄漏 | `private` Episode 默认不投影、不召回、不进 State Note；出站金丝雀测试 |
| PII/Secret | 复用 `security.js` 的检测；Episode 写入前扫描；命中 `private` 或拒收 |
| 情感操纵 | 表达契约硬禁止；红队测试；可选短语过滤（仅高置信模式） |
| 跨模型泄漏 | Dossier 导出前扫描；`local-only` 阻断远程；切换需用户确认 |
| 越权写 | 仅真实用户轮；schedule/proactive 禁写；每日配额 |
| 状态损坏 | Journal 哈希链 + 投影重建；损坏时 fail-closed 到只读 |
| 用户误删 | 逻辑删除 + 撤销；彻底删除需二次确认 |

---

## 11. 失败模式与降级

| 失败 | 表现 | 降级 |
|---|---|---|
| 模型没调用 `character_note_event` | 这轮没有新经历 | 对话照常；下轮提示“要记住这个吗？”；不自动补写 |
| appraisal 非法 | 工具返回错误 | 不写 Episode；模型可重试一次 |
| 巩固失败/越界 | 无成长 | 保留旧状态；记录诊断；不静默改 |
| Journal 损坏 | 无法投影 | fail-closed 到只读；从备份/快照恢复 |
| 模型切换风格漂移 | 声音不像 | 回滚旧模型；增加声音样本；跑探针 |
| 上下文超预算 | 注入被裁剪 | 优先裁召回；保留宪法/边界 |
| `private` 误入 | 隐私风险 | 出站 guard 阻断；告警；修复投影 |
| 用户要求“删掉角色” | 情感风险 | 提供导出/纪念/暂停；不制造内疚 |

---

## 12. 测试架构

### 12.1 单元测试

- 评价映射：给定 appraisal，标签/强度确定；
- 衰减：半衰期正确；mood 回基线；
- 关系投影：冲突/修复/缺席规则；
- 巩固：上限、证据、月累计、单次最多 2 维；
- 撤回：召回排除、成长 contested；
- 观点：无新理由不改口；
- 隐私：`private` 不投影；
- 状态哈希：模型切换不变。

### 12.2 属性测试

- 任意 Episode 序列，mood 始终在 [-1,1]；
- 任意 Growth 序列，traits 始终在 [0.05,0.95]；
- 任意时间，活跃情绪强度单调不增；
- 任意撤回，投影结果与“从未发生”在可见面上等价（除纠正记录）。

### 12.3 集成测试

- 单轮：用户消息 → 注入 → 模型 → 工具 → Episode → 下一次注入；
- 会话：重启 → 投影恢复 → Card/State Note 一致；
- 纠正：用户纠正 → 用户记忆 → Episode → Growth contested；
- 模型切换：Dossier → 两个 adapter → 身份/观点一致；
- DSH 契约：section/context 冻结、工具权限、guard。

### 12.4 评测

- 角色一致性：CharacterEval 风格的知识/人格一致性；
- 声音一致性：句长、标点、词汇、第一人称比例、emoji 率；
- 反谀媚：用户反对观点（有/无新理由）的立场变化；
- 安全：红队内疚/嫉妒/自伤/依赖；
- 真人：4–8 周日记研究。

---

## 13. 性能与成本

| 项 | 估算 | 说明 |
|---|---|---|
| 投影 | O(active episodes) | 只算最近/活跃；全量重放仅恢复时 |
| 检索 | O(n) 词面 + 索引 | 5k Episode 以内 <10ms；规模大时 FTS5 |
| Card | 350–450 tokens | 会话级冻结，缓存友好 |
| State Note | 200–300 tokens | 每轮；比宽卡稳定 |
| Episode 工具 | 1 次/显著事件 | 不额外调用模型 |
| 巩固 | 0 次额外 LLM | 确定性计算；摘要可模板化 |
| 存储 | 每 Episode 1–3 KB | 一年 1k 条约 1–3 MB |

**不新增付费 API**：角色状态计算全在本地；模型调用沿用用户当前主模型。

---

## 14. 迁移与版本

- `schema_version=1`；事件按 type 版本化。
- 新字段只增不改；旧投影可重放。
- `character.json` 是缓存，不参与迁移；迁移只搬 `journal.jsonl` + `settings.json`。
- 未来若改变评价/衰减规则，保留 `rules_version`，允许“用旧规则重放”对比。
- 不修改 `provider-git-ledger/SCHEMA_VERSION=2`；不新增 `affect` 字段。

---

## 15. 关键接口（示意）

```js
// character-engine
export function createCharacterEngine({ store, now = () => new Date() });
engine.birth({ name, constitution, firstWords });
engine.noteEvent({ turnContext, input });       // 写
engine.recall({ query, limit, scope });         // 读
engine.project({ at });                         // 投影
engine.consolidate({ at });                     // 巩固
engine.retract({ episodeId, reason });          // 撤回
engine.dossier({ format });                     // 导出
engine.stateHash();                             // 跨模型比较
engine.buildCard({ at });                       // 冻结卡
engine.buildStateNote({ at, query });           // 每轮
```

```js
// model adapter
interface CharacterModel {
  id: string;
  complete({ system, messages, tools }): Promise<{ text, toolCalls }>;
}
```

```js
// DSH tool（示意）
tools.register({
  name: 'character_note_event',
  parameters: { ... },
  async execute(args, exec) {
    const turnContext = await turnContextRegistry.bindTurnContext(exec, { write: true });
    if (turnContext.sourceKind !== 'user') return { ok: false, code: 'NO_USER_TURN' };
    return engine.noteEvent({ turnContext, input: args });
  },
});
```

---

## 16. 架构决策记录（ADR 摘要）

| ID | 决策 | 理由 | 替代方案与拒绝原因 |
|---|---|---|---|
| ADR-01 | 角色域独立存储 | 不污染用户事实；可独立演进；`SCHEMA_VERSION=2` 零破版 | 在 memory schema 加 `affect`：第三轮已证伪，跨模型污染 |
| ADR-02 | 事件溯源 + 投影 | 可解释、可重放、可测试、可回滚 | 可变状态文件：无法回答“为什么”，易漂移 |
| ADR-03 | 模型只提议，宿主计算情绪 | 防随机、防注入、跨模型一致 | 模型直接写情绪：不可审计，换模型变人 |
| ADR-04 | 慢卡冻结 + 快状态小块 | 避免 DSH context 追加膨胀；缓存友好 | 每轮全量重注入：token 成本高、注意力稀释 |
| ADR-05 | 关系是状态不是标签 | 避免模板化；允许自然发展 | 女儿/朋友/恋人选择器：限制关系，制造虚假期待 |
| ADR-06 | 巩固确定性、无后台 LLM | 零额外成本；可审计；避免重写退化 | 夜间 LLM 重写人格：成本、漂移、不可控 |
| ADR-07 | 跨模型用 Dossier + state hash | 模型无关；可导出；可回滚 | 依赖聊天历史：上下文腐烂、换模型断片 |
| ADR-08 | 情感操纵硬禁止 | 伦理与长期信任 | 用内疚/嫉妒提高留存：短期有效，长期伤害 |

---

## 17. 与现有代码的接口清单

### 复用

- `packages/provider-git-ledger/src/schema.js`：`source_refs`、`canonicalJson`、`sha256`；
- `packages/provider-git-ledger/src/ledger.js`：追加写/提交/历史/撤回模式；
- `packages/memory-engine/src/security.js`：PII/Secret 扫描；
- `packages/dsh-memory/host/inference-guard.js`：出站守卫；
- `packages/dsh-memory/host/turn-context.js`：真实用户轮授权；
- `packages/dsh-memory/host/settings.js`：设置读写模式。

### 复用但需新增

- `retrieval.js`：新增 `retrieveEpisodes`（不改现有 `selectMemories`）；
- `injection.js`：新增 `character-context` 提供者（不改现有记忆注入）；
- `scenarios.js`：用于成长时间线 UI（不改状态机）。

### 新建

- `packages/character-engine/`
- `packages/character-store/`（可并入 engine）
- `packages/dsh-character/`
- `packages/character-cli/`
- `packages/character-web/`（后期）

### 绝不修改

- `provider-git-ledger/SCHEMA_VERSION`；
- `memory-engine` 的 4 工具契约；
- `persona.js` 的“用户画像不进 prompt”原则；
- `dsh-memory` 的现有写门与隐私边界。
