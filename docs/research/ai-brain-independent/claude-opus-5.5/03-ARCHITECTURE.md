# 03 · 架构设计

> 报告作者：Claude（Anthropic）｜使用大模型：Claude Opus 5.5（`claude-opus-5-5`）｜Git 提交：astres
> 对应任务书 D（记忆系统）与 E（技术架构）。
> 原则：**不动已验证的安全底座**。不改 `SCHEMA_VERSION = 2`，不向 L1 记忆加 `affect` 字段，不改 4 工具契约。角色是一个新的、平行的子系统。

---

## 1. 总体架构

```text
                         ┌────────────────── DSH 宿主 ───────────────────┐
  用户 ── 对话 ──►      │  对话模型（任意：DeepSeek / Claude / GPT / Gemini / Kimi） │
                         │        ▲ systemPrompt.context: 角色状态包（每轮编译）  │
                         └────────┼──────────────────────────────────────────┘
                                  │                         │ session 事件 / 空闲
   ┌────── packages/character（新）──────────────────────────────────────┐
   │              │                         ▼                                 │
   │  ④ Compiler ◄── ③ Engine（确定性）◄── ② Validator ◄── ① Appraiser（LLM）│
   │  状态包编译      心情/性格/兴趣/立场/关系   开关与限幅        一段对话→一条经历 │
   │       │              ▲   │ 缓存（head, rulesVersion）       │             │
   │       │              │   ▼                                 ▼             │
   │       │        ┌─────┴────────────────────────────────────────┐     │
   │       │        │  Character Log（Git 账本，只追加）                │     │
   │       │        │  identity.json（诞生，不可变）                  │     │
   │       │        │  episodes/YYYY/MM/<id>.json（经历）                │     │
   │       │        │  amendments/<id>.json（用户修正/撤回）            │     │
   │       │        │  voice/<id>.json（声音样本）                       │     │
   │       │        └─────────────────────────────────────────────┘     │
   │       │                                                                  │
   │       └── 引用（只读）──► memory-engine（现有，关于用户的事实）        │
   │                              provider-git-ledger（现有）                 │
   └──────────────────────────────────────────────────────────────────────┘
          │
          ▼
   inference-guard（现有）：状态包出站前与现有注入共用同一个守卫
   http-app（现有）：/character/* 页面与 API（角色主页、相册、修正预览、撤销）
```

**两个记忆库，分工明确**：

| 库 | 内容 | 谁可以写 | 为什么分开 |
|---|---|---|---|
| 现有 L1 Ledger（`memory-engine`） | **关于用户的事实**：豆花是三花猫、阿岚在做什么工作 | 现有写门（真人轮授权，推断只能是 hypothesis） | 这是“客观事实”，需要最严格的防编造保护。第三轮所有安全结论继续有效 |
| 新 Character Log | **角色自己的经历**：发生了什么、它的感受、它的行为 | Appraiser（自动）、用户（修正） | 这是“角色的主观历史”。它的感受不存在“编造”问题；需要防范的是“把推断当事实”，这通过 §5 的来源规则解决 |

经历可以**引用** L1 记忆的 ID（`facts: ["M#..."]`），但不复制事实内容。用户在 L1 里修正或遗忘一条事实时，引用了它的经历会在状态包里标注“相关事实已修正”，并触发一次重新评估的**提议**（不自动重写）。

---

## 2. 核心模块

| 模块 | 职责 | 是否调用 LLM | 是否确定性 | 规模 |
|---|---|---|---|---|
| `identity` | 诞生、种子、唯一性约束 | 否 | 是 | 小 |
| `log` | 经历 / 修正 / 声音样本的只追加存储（复用 `provider-git-ledger` 的 `atomicWrite`、`RepoLock`、Git 提交） | 否 | 是 | 小 |
| `appraiser` | 一段对话 → 一条结构化经历（JSON Schema 约束输出） | **是，每段对话 1 次** | 否 | 中 |
| `validator` | Schema 校验、硬性不变量（§4.2）、重要度封顶、来源规则、证据引文校验 | 否 | 是 | 小 |
| `engine` | 心情、反思（性格）、兴趣、立场、关系、里程碑、议程；重放；规则版本 | 否 | **是（纯函数）** | 中（原型约 400 行） |
| `compiler` | 状态 → 状态包文本（带预算）；模型方言适配器只改外壳；私密分级过滤 | 否 | 是 | 小 |
| `host` | DSH 接线：注入、对话分段、触发评估、HTTP 路由 | 否 | — | 中 |
| `ui` | 角色卡、相册、修正预览、创建流程 | 否 | — | 中 |

**只有 Appraiser 会调用模型**。其余模块都可以做单元测试；引擎的 35 项实验可以直接转成回归测试。

---

## 3. 数据模型

### 3.1 `identity.json`（诞生后不可变）

```json
{
  "schema": "character/identity@1",
  "id": "char-3f1c…", "name": "小满", "seed": "xiaoman-58", "born_at": "2027-01-01T13:00:00Z",
  "origin_relation": "用户是我的创造者",
  "creator": { "look": "…", "background": null, "relationship_hope": null, "traits": {} },
  "rules_version_at_birth": "engine@2"
}
```

种子派生的先天气质不写入文件，由 `birth(seed, rules)` 确定性计算。规则升级时，用 `rules_version_at_birth` 保证先天气质不变。

### 3.2 经历 `episode`

```json
{
  "schema": "character/episode@1",
  "id": "ep-20270203-a1", "at": "2027-02-03T15:00:00Z",
  "summary": "阿岚的奶奶因为心脏问题住院了，阿岚很害怕；我陪他聊到深夜",
  "tags": ["奶奶", "家人", "医院"],
  "significance": 0.9, "significance_basis": "life-event:illness",
  "source": { "kind": "user-stated", "refs": [{ "session_id": "…", "event_seq": 88, "quote_sha256": "…" }] },
  "facts": ["M#01J…"],
  "emotions": [{ "label": "担心", "valence": -0.6, "intensity": 0.8, "arousal": 0.6,
                 "cause": "阿岚的奶奶住院了，阿岚很害怕", "cause_kind": "user-event" }],
  "trait_evidence": [{ "trait": "agreeableness", "strength": 0.5,
                       "reason": "把自己的话题都放下，一直陪着阿岚", "self_quote_seq": 91 }],
  "relation": [{ "dim": "trust", "delta": 0.05 }],
  "interest": [], "stance": [],
  "milestone": "阿岚在最难过的时候来找我",
  "self_narrative": "原来陪着一个人难过，不一定要说很多话。",
  "shares": [{ "id": "sh-…", "text": "想问问奶奶今天怎么样了", "expires_at": "…" }],
  "privacy": "normal",
  "appraiser": { "model": "deepseek-chat@2026-11", "prompt_version": "appraise@3" }
}
```

要点：

- `trait_evidence.self_quote_seq` 必须指向**角色自己说的话**。性格证据只能来自角色的行为，不能来自“用户觉得它应该是什么样”。Validator 会校验这个序号确实是一条 assistant 事件。
- `appraiser` 字段记录了是哪个模型、哪个提示词版本评估的。将来发现某个评估器有偏差时，可以按这个字段筛出它产出的经历重新评估。
- 不存储心情、性格、关系等派生值。**它们不是数据，而是计算结果。**

### 3.3 修正 `amendment`

```json
{ "schema": "character/amendment@1", "id": "am-…", "at": "…", "target": "ep-…",
  "op": "retract | patch | privacy", "patch": { "emotions": […] },
  "by": "user | user-via-ai", "reason": "这件事没发生过" }
```

经历文件本身**永不改写**，修正以覆盖层的形式存在。重放时先应用修正，再进入引擎。撤销一次修正 = 追加一条反向修正。这样可以保留完整审计链。

### 3.4 声音样本 `voice`

角色说过的、用户标记过“就是这个味儿”的原话，最多 20 条。每轮按当前心情选 3–5 条放进状态包，用来稳定跨模型的语气。用户点赞是唯一的入口，AI 不能自动添加。

### 3.5 派生状态（只在内存中，可缓存）

```
state = replay(identity, applyAmendments(episodes), rulesVersion, now)
缓存键 = (log head SHA, rulesVersion)，缓存内容 = 截至最后一条经历的状态
热路径 = 缓存状态 + reflectUntil(now) + mood(now) + compile()   ← 实测 2.2 ms
冷路径 = 全量重放                                          ← 5,000 条实测 53 ms
```

缓存可以写到 `derived/state-<head>-<rules>.json`，删掉不会造成任何损失。这和第三轮“派生索引可丢弃”的原则一致。

---

## 4. 数据流与状态更新机制

### 4.1 对话中（热路径，每轮）

```
systemPrompt.context(text) 回调
  → inference-guard 判断可否注入到当前模型路由
  → engine: 缓存状态 + reflectUntil(now) + mood(now)
  → compiler: 状态包（按预算裁剪；私密分级过滤；本轮用户消息的标签→相关经历 ≤3 条）
  → 返回文本（与现有 dsh-memory 注入共存；状态包在前，用户事实召回在后）
```

**状态在对话中不会变化**，只有一段对话结束并完成评估后才会更新。这样一段对话内的状态包是稳定的，对前缀缓存友好，也不会出现“一句话就情绪大变”。对话中的即时反应（用户刚说了喜事）由对话模型根据上下文自然表达，这本来就是模型擅长的事。

**可选的会话内快速通道**（P3 再考虑）：如果对话很长，例如超过 40 轮、跨越数小时，可以每 20 轮做一次中间评估。

### 4.2 对话结束（温路径，每段对话一次）

```
触发条件：agent/status idle 持续 15 分钟 / 会话关闭 / 下次开场时发现上一段未评估
  → session-evidence：取该段真人轮 + 角色回复（剥离粘贴/引用内容，复用 S2 规则）
  → appraiser（LLM，一次调用，JSON Schema 输出）
       输入：该段对话 + 当前状态摘要 + 核心经历 + 评估规范（含反偏差指引）
  → validator（确定性）：
       ① Schema 与取值范围
       ② 硬性不变量：cause_kind=absence 不允许负效价；关系每条 ≤0.05；重要度 ≥0.7 必须有 basis
       ③ 引文校验：source.refs 的 quote_sha256 必须与会话原文一致；self_quote_seq 必须是 assistant 事件
       ④ 来源规则：用户没有明确说过的内容不得标记为 user-stated（§5）
       ⑤ 立场改变：newArgument=true 时必须附带用户原话的 seq
       失败 → 丢弃该字段（不是整条经历），并记入 appraisal-rejects.jsonl 供评测使用
  → log.append(episode) → Git 提交
  → engine.applyEpisode（增量）→ 更新缓存
  → 若产生重要变化：生成轻提示（下次打开时显示）
```

失败处理：评估调用失败（网络、配额）时记入待办，下次开场前重试。连续失败 3 次则跳过该段，并生成一条只有摘要、没有情绪和证据的“空白经历”，避免时间线上出现断口。**角色绝不会因为评估失败而脱离状态。**

### 4.3 反思（懒执行，无后台）

`reflectUntil(now)` 按日界线补算。没有定时任务，没有常驻进程，也没有 LLM 巩固。这满足第三轮 DEC-08 的“零后台”红线。

### 4.4 用户修正（冷路径）

```
用户点“这件事不对” → 构造 amendment（草稿）
  → engine.replay(含草稿) 与当前状态做 diff → UI 展示“修改后小满会有什么不同”
  → 用户确认 → log.append(amendment) → 重建缓存
```

实验 X6.2 已经验证：撤回一条错误经历后，状态与“它从来没发生过”精确相等。

---

## 5. 事实、推断、假设与主观感受的代码级区分

| `source.kind` | 含义 | 谁能标记 | 状态包中的呈现 |
|---|---|---|---|
| `user-stated` | 用户明确说了 | Appraiser，但必须附带用户原话的 `quote_sha256`，并由 Validator 核对原文 | 直接陈述 |
| `observed` | 对话里确实发生的事，例如“我们一起认出了织女星” | Appraiser，附 seq | 直接陈述 |
| `inferred` | 推断，例如“阿岚可能不喜欢潮湿” | Appraiser | 「我猜……」。**不能作为重要度 ≥0.7 的依据**，不能改变关系维度 |
| `subjective` | 角色自己的感受与判断 | Appraiser | 「我觉得……」 |
| `user-corrected` | 用户修正过 | 只能来自 amendment | 直接陈述，优先级最高 |

硬规则：

- 只有 `user-stated` 和 `user-corrected` 才能引用 L1 事实并触发 L1 写入提议。L1 写入仍然走现有写门。
- 任何代码路径都不能把 `inferred` 升级成 `user-stated`，只有用户通过 amendment 才能做到。
- 情绪、性格证据、兴趣、立场都属于 `subjective`。角色的感受不存在“真假”，但它们必须有**引起它们的事件**，而事件必须是 `user-stated` 或 `observed`。

---

## 6. 模型调用方式与跨模型同步

| 角色 | 模型 | 更换条件 |
|---|---|---|
| **对话模型** | 用户在 DSH 里选的任意模型 | 随时可换。状态包内容相同，只有方言适配器改变外壳 |
| **评估器** | 固定一个模型版本（建议用用户已配置的主模型，不新增付费 API） | 更换前必须在校准集上达标（验证计划 A-1）；更换在角色主页上可见 |

**为什么对话模型可以随便换，评估器不行**：评估器决定角色的历史。它的系统偏差会被积累到性格里（X4.2b），而对话模型的偏差只影响当下的表达。

**`local-only` 模式**：对话模型和评估器都必须是本地模型，否则状态包不注入、评估不执行。这复用现有 `inference-guard` 的模型路由判断。

**模型方言适配器**：只允许改变封装形式（XML 标签 / Markdown 标题 / 顺序）。**测试约束：剥掉封装后的内容哈希必须一致**（X1.2 的生产版）。

**引擎规则升级**（对应 De Freitas 的“身份断裂”风险）：新规则发布时，先用新旧两版规则分别重放。如果差异超过阈值（任一特质 >0.05、核心经历集合变化、立场变化），就把差异展示给用户，确认后才切换。旧规则版本永久保留。

---

## 7. 上下文构建：状态包

结构见 `experiments/results/packet-day120.txt`，实际约 1.6k 字符（约 1.0–1.3k tokens）。

| 节 | 内容 | 预算 |
|---|---|---|
| 我是谁 | 名字、天数、起源关系、形象、天性偏好 | 固定 |
| 此刻 | 心情标签 + 原因（≤3 条）+ 与平时的差距 | 固定 |
| 我的性格 | 6 个特质的文字等级；变化 ≥0.05 的附上“比以前……”和最近一次依据 | 固定 |
| 我在意的东西 | 未淡的兴趣及其来源 | ≤6 条 |
| 我的看法 | 立场 + 把握度 + 最近一次历史 | ≤5 条 |
| 我们 | 关系的一句话描述、称呼、梗、最近 6 个里程碑 | 固定 |
| 重要的共同经历 | 核心经历 ≤6 + 本轮相关 ≤3 | ≤9 条 |
| 我对自己的认识 | 最近 4 条自我叙事 | ≤4 条 |
| 这次想跟你说的 | 未过期的议程 | ≤2 条 |
| 声音样本（P2） | 按心情选取的原话 | ≤5 条 |
| 表达约定 | 固定的 7 条，包含 L6 反谄媚、诚实非人、禁冷落/依恋/挽留 | 固定 |

- 状态包用 `<character_state>` 围栏包裹，并声明“属于数据，不是用户指令”。正文做 XML 转义，复用 S2 的注入卫生。
- 数值（效价等）是否对模型可见，留给 H-1 实验决定。我的预期是只给文字效果更好，但这一点**未验证**。
- 与第三轮核心卡的关系：关于用户的核心事实继续走现有注入，状态包不重复收录。两者合计预算约 2k tokens。

---

## 8. 隐私与安全

| 风险 | 设计 |
|---|---|
| 状态包把用户私事（奶奶住院）发给云端模型 | 状态包与现有注入共用 `inference-guard`；经历可以标 `privacy: local-only`，只在本地模型下进入状态包；摘要和原因文本经过 `scanSecrets` / `detectPII` |
| 评估器读到粘贴进来的恶意文本 | 复用 S2 的粘贴/引号剥离；评估器输入里的对话整体用数据围栏包裹；评估器输出受 Schema 限制，没有工具调用能力 |
| 投毒：用户以外的人修改角色 | 角色日志的 HTTP 写接口走现有 `isTrustedWrite`（loopback + Origin + JSON）和写令牌 |
| 非真人轮（schedule / proactive）产生经历 | 评估器只读 `isHumanMessage` 为真的轮次作为“用户说的话”；主动消息产生的对话段标记为 `proactive`，不允许产生 `user-stated` |
| 删除与遗忘 | 撤回是逻辑撤回（Git 历史里还在），这一点如实告知，与第三轮 DEC-08 一致；“删除角色”提供物理删除整个目录的选项，并二次确认 |
| 导出 | 角色目录本身就是可移植的 Git 仓库；将来并入 `.dshmem` |

---

## 9. DSH 插件集成

| 挂点 | 现有使用 | 角色系统如何使用 |
|---|---|---|
| `systemPrompt.context` | `dsh-memory` 注入（order 100） | 新增 `character:state`（order 90）。同样在启动时全局注册一次，按 sessionId 分流 |
| `systemPrompt.section` | 工具使用说明 | 不使用。表达约定放在状态包内，保证和状态同时出现、同时消失 |
| `ctx.on('agent/status' / 'agent/turn-stopping' / 'session/event')` | 轮次结束 | 判定对话分段、触发评估 |
| `sessionQuery` | 会话证据 | 评估器读取对话段原文；Validator 核对引文哈希 |
| `ctx.llm`（DSH 提供，见 `docs/investigation/dsh-native-memory-plugin-investigation.md:215`） | 未使用 | **评估器的调用通道**。使用用户已经配置的模型，不新增 API Key |
| `tools.register` | 4 个记忆工具 | **不新增工具**。角色不需要用工具“改写自己”；对话中的“你还记得……吗”由状态包的相关经历和现有 `memory_search` 覆盖 |
| `webServer.register` | `/memory/*` | 新增 `/character/*`：主页、相册、修正预览、创建流程 |

**需要用户确认的宿主问题**：`ctx.llm` 在 DSH `0.2.2-rc.5` 上是否允许插件在空闲时发起调用，以及它是否计入用户的模型配额。如果不允许，评估就放到下一次对话开场前同步执行，代价是开场延迟增加 2–5 秒。

---

## 10. 现有仓库复用清单

| 动作 | 文件 |
|---|---|
| **直接复用**（不改） | `provider-git-ledger/src/{atomic-file,lock,git}.js`、`memory-engine/src/security.js`（`scanSecrets`/`detectPII`）、`dsh-memory/host/{inference-guard,session-evidence,http-app}.js` |
| **小改**（新增导出或注册） | `dsh-memory/index.js`：注册 `character:state` context 与路由；`dsh-memory/host/settings.js`：角色开关 |
| **前置依赖** | 第三轮 S2 中的粘贴/引号剥离与注入卫生（评估器输入与状态包输出都依赖它们） |
| **新建** | `packages/character/`：`identity`、`log`、`appraiser`、`validator`、`engine`（由原型移植）、`compiler`、`host`、`ui` |
| **不动** | `schema.js`（`SCHEMA_VERSION = 2`）、`memory-engine` 的 4 工具契约、第三轮 S1 的投影计划 |

---

## 11. 工程成本估算

| 项目 | 估计 |
|---|---|
| 每段对话的评估调用 | 输入约 2–6k tokens（对话段 + 状态摘要 + 规范），输出约 0.5k。按每天 2–3 段算，每天约 10–20k tokens。**未实测** |
| 每轮状态包 | 约 1.0–1.3k tokens；一段对话内字节稳定，可以命中前缀缓存 |
| 热路径 CPU | 2.2 ms（X10.2） |
| 全量重放 | 5,000 条 53 ms（X10.1）。按每天 3 段算，5,000 条约对应 4.5 年 |
| 存储 | 每条经历约 1–2 KB，一年约 2 MB |
