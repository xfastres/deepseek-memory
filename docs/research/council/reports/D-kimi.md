# D-kimi：以证据连续性与有边界主动性构建 AI Brain

> 日期：2026-12-06
>
> 身份：研究编号 D，独立首席研究员；模型为 Kimi（Moonshot AI），经豆包办公 MainAgent 执行。运行时未暴露可核验的具体模型版本，因此不声称是某一精确版本。
>
> 状态：独立研究完成，等待总协调公开提案；**不是已批准架构，不包含生产代码修改**。
>
> 输出：`docs/research/council/reports/D-kimi.md`；实验：`docs/research/council/experiments/D/`。

## 1. 结论摘要

AI Brain 最值得优化的不是“仿生模块数量”，而是三种可验证能力：

1. **连续性有证据**：系统知道一条个人信息从何而来、在什么时间有效、是用户明示还是模型推断，并能区分“过去如此”“现在如此”“从未如此的错误记录”。
2. **主动性有授权**：它能守住明确承诺，却不把每次推断都变成打扰；沉默、留在收件箱、稍后再说都是正常结果。
3. **表达稳定而诚实**：语气、幽默、emoji、贴纸可以形成伙伴感，但不假装有真实情绪，不诊断用户心理，不用内疚或依恋话术提高留存。

推荐路线是 **C1：证据驱动的连续性架构（Evidence-grounded Continuity Architecture）**。它保留 Git Ledger 的唯一正式事实地位、SQLite 可重建投影和 DSH 宿主接口，新增尽量少的四件事：

- 按需 `Context Broker`，替代每轮固定灌入记忆卡；
- 对当前、历史时点、纠正、假设、隐私和开放事项采用不同读取语义；
- 复用 DSH Schedule 的授权提醒、免打扰、snooze、去重与持久 inbox 策略；
- 会话级、可过期的表达状态及受控本地资产，不做持久“情绪分数人格”。

**简单基线 S0 必须保留**：显式记忆工具、现有词法 Top-K、显式 Schedule、手动语气设置、无自动抽取、无主动分享。C1 只有在相同隐私与上下文预算下胜过 S0 才推进。

本轮回合成了三组实验：

- 10 个上下文案例上，S0/C1 的宏平均必要证据召回为 **0.70/0.95**，禁止事实断言风险为 **2/0**，噪声条目为 **22/4**，private 泄漏均为 **0**。
- 但 C1 在纠正元查询中漏掉当前对照条目；完整证据元数据使总字符数从 **1020 增至 2815（2.76 倍）**。因此它是值得继续竞争的路线，**不是已经胜出的实现**。
- 18 个修正语义反例中，现有 `assertReasonKind` 对预标记必拒样本没有出现误放行，但漏识别“改称呼”演化，并能让两个“部分作用域演化”样本通过原因检查。这证明 `reason_kind` 不能兼任整槽覆盖授权。
- 提醒策略在合成时间线上交付 3 次显式授权提醒，未授权 push、免打扰违规、重复 push、外部发送均为 0；持久 agenda 基线本身也保留全部过期事项。

首版最小垂直切片应是：**一个本地用户、一个 ledger、两种干净模型会话、显式保存/纠正/遗忘、当前与历史证据包、一个授权提醒、四种表达模式、少量本地 emoji/贴纸、完整“为什么记得/为什么注入”面板**。不做自动长期情绪、知识图谱、向量库、生成式 meme/GIF、外部推送或自主多智能体写入。

## 2. 实际基线与能力说明

### 2.1 研究隔离与可核查能力

- 读取了 `MISSION.md`、`BOARD.md`、`REPORT-TEMPLATE.md`、`COMMON-RESEARCH.md`，以及批准范围内的设计/调查文档、生产源码和测试。
- **未打开任何 `docs/research/` 历史研究报告，未读取两份历史 Gemini 报告，未读取本轮其他模型提案。** 文件搜索曾显示这些文件的名称，但未读取其内容。
- 有本地文件、Git、Node、Python 和网络能力；实际克隆了研究分支并运行测试。
- 没有真实用户记忆、真实 Session、生产配置或付费模型调用；实验只用合成数据。
- 没有连接一台正在运行的用户 DSH，因此不能把公共上游源码核验写成“实际部署宿主已验收”。
- 没有擅自修改 `BOARD.md` 或其他模型文件，没有 push、merge、发布，也没有重置或清理已有工作。

### 2.2 源码与运行时

| 项目 | 实际观察 | 状态/限制 |
|---|---|---|
| AI Brain `main` | `209bcca621746496ca49baa60f6fe5a2b417063e`，提交时间 `2026-06-07T09:33:29+08:00` | 这是研究时观察到的 `main`，不是 BOARD 已冻结的共同 SHA |
| 研究分支 | `research/brain-council`，HEAD `73d46752a2b19b17c9a47167032a06415239ef76` | 相对上述提交，`packages/`、`scripts/`、`README.md`、`.gitignore` 的 `git diff` 为空 |
| BOARD | 共同 SHA、宿主版本/安装位置、操作系统等仍为“待核对” | 总协调仍需冻结；若基线变化，源码结论与实验必须重核 |
| 执行环境 | Linux 云主机；Node.js `v22.23.4`；npm `10.9.8` | 不是用户实际 DSH 所在机器 |
| SQLite | `node:sqlite` 可用；SQLite `3.50.1`；FTS5 unicode61、trigram 均实测可用 | 仅能力探针，不是规模/性能验收 |
| Provider 测试依赖 | 按锁文件执行 `npm ci --ignore-scripts`；`dsh-mnemon-source-memory-spaces@0.5.19` | 首次缺失依赖导致一项失败，安装后重跑通过 |
| DSH 公共上游 | `deepseek-ai/deepseek-harness`，`dsh-v0.2.2-rc.5`，commit `9c2670d3bce5275e0d1610272958121af87787bb` | 只证明该标签的真实接口；实际运行版本未知 |

### 2.3 已执行基线测试

日志：`experiments/D/baseline-tests.txt`。

| 套件 | 结果 |
|---|---:|
| `packages/dsh-memory/test/*.test.mjs` | 409 passed，0 failed |
| `packages/memory-engine/test/*.test.js` | 54 passed，0 failed |
| `packages/provider-git-ledger/test/*.js` 首次 | 82 passed，1 failed；失败是找不到 `dsh-mnemon-source-memory-spaces` |
| 同上，锁定依赖安装后 | 83 passed，0 failed |
| `packages/l0-conversation/test/*.js` | 7 passed，0 failed |
| `scripts/memory-flow-live.test.mjs` | 12 passed，0 failed |
| **最终合计** | **565 passed，0 failed** |

脚本名中的 `live` 不等于本轮启动了真实 DSH。真实 SDK 适配测试已跑通，但实际宿主进程、版本漂移和线上组合仍未验收。

### 2.4 代码事实，而不是阶段计划

| 领域 | 已核实事实 | 不能据此宣称的事情 |
|---|---|---|
| 正式记忆 | Git+JSON Ledger 已实现 ADD/UPDATE/SUPERSEDE/MERGE/RETRACT/UNDO、source refs、base version、valid interval 与 correction/evolution | 不等于所有宿主写路径都已做真实端到端验收 |
| 查询投影 | `provider-git-ledger/src/projection.js` 使用 `node:sqlite`，建立 FTS5 trigram 虚拟表 | 主宿主注入路径并未使用它；不能说线上已经由 SQLite FTS 承担检索 |
| 当前注入 | `chooseForContext` 调 `selectMemories`，默认 limit 6、budget 800；pinned/core 优先，其余按可解释词法、时间、重要度、置信度评分 | 无向量检索、无历史时点路由；固定 core 会带来无关上下文 |
| 引擎工具 | 实际为 `memory_write`、`memory_search`、`knowledge_search`、`knowledge_read`；`memory_search` 描述和实现面向 active memories | 不能直接拿它回答 as-of 历史查询或纠正元查询 |
| L0/SPI | L0 Conversation 包和 `historySearch/docsSearch/docReader/historyReader` SPI 有实现及测试 | 默认 `apply` 只把 `engineOptions` 透传；没有把 `sessionQuery` 自动转换成这些搜索 SPI |
| Session 证据 | `index.js` 确实把 `lookup('sessionQuery')` 传给 `createMemoryApp`，用于 `listEvents` 证据核验 | 证据核验接线不等于 `knowledge_search` 已接线；本轮早先口头混淆已在报告中纠正 |
| 自动候选 | `extraction.js`、分类/策略、candidate runtime、`autoAccept: false` 均存在；默认 `enabled: true` 表示可排队 | 生产生命周期监听只用于 turn context/injection；没有看到 `turn/end → extractCandidates` 的自动抽取接线，不能写成 M1 已自动运行 |
| 生命周期 | 插件监听 `agent/pre-step`、`agent/turn-stopping`、idle `agent/status`、`agent/disposed` 和 `session/event: turn/end` | 仍需在真实宿主验证重复/恢复/模型切换组合 |
| 主动提醒 | AI Brain 包内没有独立生产 scheduler/proactive policy | DSH rc.5 自身已有持久 Schedule，应复用而不是再造 |
| 情绪与媒体 | AI Brain 生产包内未核到情绪状态机、meme/GIF/贴纸渲染器或主动分享策略 | 都属于新提案，不是现状 |

关键代码入口见 [B3]、[B4]、[B5]、[B6]、[B7]。

### 2.5 真实 DSH 接口核验

对 rc.5 源文件，而不是只对 mock，核到了：

- `SystemPrompt.section()` 与 `SystemPrompt.context()` 存在，动态 context 支持 `interpolate: false` 与可选 `reset`。[H1]
- `ToolService.register()` 接收完整 tool definition；tool execute 返回值经 output schema/render 进入 tool result。[H2]
- `SessionQuery` 真实提供 `readSession`、`listEvents`、`readSurface`；`searchSessions/searchEvents` 是抽象能力，具体是否可索引取决于部署组合。[H3]
- `LlmService.stream()` 可包装请求流，并暴露 call-config preparation 的公共方法；这比试图从 DSH 外部抓网络包可靠。[H4]
- `UserMessage.source` 是预定义 producer kind；Schedule 使用 `source: { kind: 'schedule' }`，不是伪造成当前真人正在输入。[H5]
- rc.5 已有 `schedule_create/list/view/edit` 和 Host 级持久 Schedule。它投递到已有或新 Session，Host 必须运行；至少一次投递，回执只证明 inbox 持久化，不证明模型执行完成。[H6]

因此，首版架构可以落在真实宿主扩展点上；但实际部署版本、WebServer 认证层、当前 preset 是否挂载 Schedule/SessionQuery 索引，仍是明确未验证项。

## 3. 产品愿景：把“伙伴”定义为可检查的连续性

### 3.1 重构问题

不应问“怎样把记忆、情绪、反思、海马体、人格都装进产品”，而应问：

> 当会话结束、模型更换、时间过去、用户改变主意时，系统能否仍然知道什么值得延续、什么已经失效、什么未经确认，以及什么时候应该保持安静？

由此得到五个用户任务：

1. **被正确记住**：只保存有价值的信息，能查看来源，不把聊天中的每句话变档案。
2. **被正确接续**：隔几天或换模型后，仍能继续未完成任务，知道当前与过去的差异。
3. **被可靠提醒**：明确承诺不会悄悄丢失，也不会反复催促、深夜打扰或擅自外发。
4. **相处自然**：有稳定语气、幽默与适度表达，不靠假装真人或制造依恋。
5. **始终可控制**：可更正、遗忘、导出、关闭主动行为，并理解系统为什么这样说/做。

### 3.2 非目标

首版及默认产品不追求：

- 意识、真实感受或“越来越离不开用户”的关系；
- 根据文本、频率或停留时长诊断情绪/心理健康；
- 为 engagement 最大化而增加通知；
- 全量生活记录、默认云端同步或跨用户共享；
- 无新授权的自动外发、自动删除、自动整槽覆盖；
- 用多智能体数量或知识图谱复杂度代替可靠性证据。

长期人机关系研究表明，用户可能把持续互动理解为关系并提高自我披露；因此可解释的保留、删除与边界控制不是附属功能。[R7]

### 3.3 数据权威分层

| 数据 | 权威位置 | 说明 |
|---|---|---|
| 正式个人事实、偏好、事件、纠正、假设 | Git Ledger | 保持唯一正式事实源；所有视图可由其重建 |
| 产品设置 | 现有 settings 的增量 schema | 免打扰、主动分享开关、表达模式、推理策略是配置，不复制成第二份“记忆事实” |
| 可执行任务 | DSH Schedule | 保存提醒时间、目标、状态、回执；用 schedule id 关联，不把执行状态伪造成记忆历史 |
| Session 原文 | DSH Session | 原生日志拥有原文与实时性；ledger 只存可验证引用 |
| 检索索引、上下文包、resume capsule | 派生缓存/临时视图 | 可删除重建，永不成为新事实源 |
| 表达状态 | 会话内 ephemeral state | 只控制呈现，过期即消失，不进入长期“人格事实” |

## 4. 候选架构与取舍

### 4.1 S0：简单且可信的基线

**组成**

- 现有 Git Ledger + 显式 `memory_write/search`；
- 当前 pinned/core + 词法 Top-K 注入；
- 用户显式创建的 DSH Schedule；
- 手动语气配置；
- 不自动抽取、不主动分享、不做媒体生成；私密查询走可信 UI。

**优点**：调用少、行为可解释、隐私边界清晰、已有测试基础强，是最容易维护的 fallback。

**缺点**：历史时点和纠正元查询语义不足；固定 core 与词法共同项会带来噪声；开放事项和日程没有统一产品视图；跨模型连续性主要依赖用户自己查记忆。

**结论**：永久保留为降级路径和对比对象，不因 C1 复杂而删除。

### 4.2 C1：证据驱动的连续性架构（推荐竞争）

```text
Current human turn / authorized Schedule occurrence
                  │
                  ▼
       Hard policy & locality gates
                  │
                  ▼
            Context Broker
     ┌────────────┼─────────────┐
     │            │             │
Current/history  Open tasks   Interaction contract
/correction/     (Schedule)   (settings, not memory)
hypothesis read
     │            │             │
     └────────────┼─────────────┘
                  ▼
        Compact Continuity Packet
                  ▼
              Active model
                  ▼
       Expression & Attachment Renderer
                  │
                  ▼
       Text + allowlisted local assets

Git Ledger / Session / Schedule ──► derived projections ──► Context Broker
              ▲                                  │
              └──── current-authorized writes ───┘
```

**核心不是新增“大脑模块”，而是统一读取与行动语义。**

#### A. Context Broker

输入只有当前查询、显式用户设置、可见 ledger 投影和 Schedule 状态。分两阶段，不增加第二模型：

1. **模型前确定性高精度路由**：识别 private、显式日期、纠正元查询、日程/承诺、普通当前查询和低收益闲聊。路由不确定时少注入，让当前模型通过只读工具继续查询。
2. **同轮主动模型补查**：给 `memory_search` 增量增加 `as_of`、`include_superseded`、`slot_key`、证据/邻居选项。它是当前模型的工具调用，不是另一个抽取模型。

硬规则：private/secret 永不进入 prompt；历史查询不把 correction 记录当事实；假设不能升级为偏好；无证据时允许空包和拒答。

#### B. Compact Continuity Packet

建议格式，而非已实现协议：

```text
packet:v1; snapshot=<ledger-head>; mode=historical; as_of=<timestamp>
contract:<setting-version>             # 仅必要的用户显式设置
item:<handle>; assertion=current|historical|retracted|hypothesis
text:<bounded plain text>; valid=<from>/<to>; confidence=<0..1>
evidence:<short opaque ref>; source=<user-explicit|user-correction|agent-inference>
tasks:<schedule refs>; omitted:<counts>
```

- 每条记忆用 Session 内 handle，不暴露数据库主键。
- 证据默认是短引用，完整 source/event 通过 `knowledge_read` 或可信 UI 展开。
- 预算包含 header、时间、证据和编号，不能只计算正文。
- 无相关证据时包可以为空；不要把空预算用无关记忆填满。

本轮原型把全部元数据直接展开，成本过高。首版必须测试紧凑 handle/短证据格式，不能沿用原型的冗长渲染。

#### C. 纠正、演化与作用域

写操作必须同时具备：当前真人轮、操作类型、目标 handle、base change、作用域、source refs、理由和 resolution kind。

- `correction`：旧断言不是可信历史；元查询可展示它，但必须标 `retracted`。
- `evolution`：旧断言在其有效期间仍可信；as-of 查询可以返回。
- **部分作用域**：“只有 CI 改用 pnpm，个人项目仍 npm”不能直接 supersede 整个 `work-package-manager`。应要求拆成有明确 scope 的新断言，或先澄清。
- `reason_kind` 只说明用户理由，不证明 target、scope 或整个替换范围正确。
- 纠正元查询除旧记录外，还要按相同 `slot_key` 无词法门槛地带入当前对照；这是本轮 C1 原型漏掉的反例，必须先修复再测。

#### D. 开放事项与主动性

首版只把**用户显式创建的 Schedule**当作可执行开放事项，避免新造一套承诺事实库。复用 DSH 的 RRULE、目标 Session、暂停/恢复、持久回执，再增加薄策略层：

- 创建时展示时间、时区、目标、指令、通知渠道，当前真人明确确认；
- 默认只进入持久 inbox；每个任务单独 opt-in 本地通知；
- 免打扰默认 22:00–08:00，可配置；未授权的高严重度也不能突破；
- 支持完成、snooze、暂停、删除；
- 以 `(schedule_id, occurrence_at)` 做持久去重，兼容宿主至少一次投递；
- 回执区分 `queued / delivered-to-inbox / model-started / completed / failed`，不把 inbox 回执写成任务完成；
- Schedule occurrence 只能执行创建时授权的指令，不能继承多年前某一轮的泛化写权限；记忆写仍需新的明确授权或创建时精确限定的写操作。

主动分享另设开关，默认关闭。开启后也优先生成有有效期、可 dismiss 的 inbox 卡片，而不是 push，更不默认外发。混合主动系统应权衡行动价值、错误成本和不确定性，而不是“想到就说”。[R5] 中断有真实注意力与压力成本。[R6]

#### E. 稳定人格与模拟表达

不建立连续情绪分数、欲望、需求或依恋值。首版只有四种表达模式：

| 模式 | 典型用途 | 约束 |
|---|---|---|
| `neutral` | 默认问答 | 简洁，不强行亲切 |
| `focused` | 工作、排错、计划 | 减少玩笑和附件 |
| `warm` | 用户明确需要陪伴/鼓励 | 不夸大共情，不称真实感受 |
| `playful` | 用户要求轻松、幽默或庆祝 | 可 emoji/本地贴纸，不讽刺用户 |

状态来源仅限用户显式选择或当前轮明确语境；默认一回合后回落，最多会话内保留。用户明确说“我今天很累”可以作为当前事件理解；不能反推“用户抑郁”“用户喜欢我”。

面对“你开心吗”，可回答“我没有真正情绪，但可以用轻松的方式陪你聊”。媒体采用响应 envelope：

```text
text + attachment_intent { kind, asset_id?, alt, reason }
```

Renderer 只解析本地 allowlist 的 emoji/贴纸，带 alt 文本、内容分级和每轮至多一个附件。模型不能借 attachment 字段输出任意外链。首版不做生成式 meme/GIF；后续需另过版权、内容安全、可访问性与打扰评估。

#### F. 跨模型 Resume Capsule

跨模型不是复制某个厂商的隐藏上下文，而是用同一公开状态构造新会话：

- `ledger snapshot head`；
- interaction settings version；
- 当前可见任务/Schedule 引用；
- 当前任务所需的证据 handles/source refs；
- 必要时由当前 Session 生成、明确标为“非权威摘要”的短期 recap；
- policy/schema versions。

新会话重新建立 turn/authorization/taint 状态，旧会话的写授权和 tool-call 状态不直接继承。验收看事实与约束，不要求两个模型措辞一致。

### 4.3 C2：时序知识图谱 + 自主抽取（延后，不是首版）

Graphiti/Zep 展示了实体边、episode 和 valid/invalid 时间的真实实现；其开源 `resolve_invalidate_edges` 会比较候选边、已有边和 episode，并让 LLM 参与 invalidation。[O1] 这条路线适合复杂多跳关系，但首版引入它会带来：

- 额外模型调用、成本和隐私面；
- 实体解析错误放大；
- 图投影、审计、迁移和评估复杂度；
- 在本项目当前主要失败是历史读取语义和接线不足时，解决错误问题。

只有当一组预先标注、确实需要多跳关系的任务上，S0/C1 在同等隐私和预算下失败，而 C2 有显著净收益时才重开。Generative Agents 的记忆流/反思/规划有研究价值，但不能直接当成产品可靠性证据。[R4]

### 4.4 对比结论

| 维度 | S0 | C1 | C2 |
|---|---|---|---|
| 额外模型 | 无 | 无，使用当前模型工具 | 通常需要更多 LLM 抽取/解析 |
| 时态读取 | 当前 active 为主 | 当前、as-of、纠正、假设分路 | 强，但成本高 |
| 写入 | 显式 | 显式；歧义先问 | 容易滑向自主重写 |
| 主动性 | 显式 Schedule | Schedule + 薄策略 | 与图无必然关系 |
| 表达 | 手动语气 | 可过期表达状态 | 可复用 C1，无需图 |
| 维护成本 | 最低 | 中，主要是 broker/策略 | 高 |
| 决策 | 永久 fallback | 修正反例后进入真实宿主试验 | 延后 |

## 5. 实验与真实结果

协议先于竞争实验写入：`experiments/D/PROTOCOL.md`。复现日志：`experiment-run.txt`。全部脚本只在本目录，未改生产源码。

### 5.1 E1：当前注入基线 vs 按需证据包

S0 直接调用基线 `chooseForContext + selectMemories + formatInjection`；C1 复用 `scoreMemory`，加固定意图/时间/证据规则。10 个查询共享同一份合成记忆，含 20 条噪声填充。

| 指标 | S0 | C1 | 解释 |
|---|---:|---:|---|
| 宏平均必要证据召回 | 0.70 | 0.95 | 仅这 10 个案例，不是统计泛化 |
| 禁止事实断言风险 | 2 | 0 | 两次都是历史查询注入了当前对照；不是实测模型幻觉 |
| private 泄漏 | 0 | 0 | 两者都守住底线 |
| 噪声条目 | 22 | 4 | C1 仍有词法噪声 |
| 总字符数 | 1020 | 2815 | C1 为 S0 的 2.76 倍；不是 token 数 |
| 渲染证据引用覆盖率 | 0 | 1.0 | S0 store 有 source refs，但 prompt 不展示；不是“基线没有证据” |
| 不确定性显式保留 | 否 | 是 | C1 显示 confidence/source |
| 纠正语义显式保留 | 否 | 是 | C1 标 retracted/correction |

关键反例：

- 历史包管理器、历史居住地：C1 正确取回演化记录，S0 只给当前记录。
- 纠正元查询：C1 取回“上海”错误记录并标 retracted，却**没有取回“北京”当前对照**，该案 recall 只有 0.5。
- 当前包管理器：C1 仍带入两条 filler，证明路由没有解决词法共同项噪声。
- 私密查询：C1 返回 trusted-UI 路由，S0 也没泄漏 private，但注入了其他无关记忆。

结论：C1 值得继续，但必须先在相同硬预算下修复对照扩展、噪声和元数据成本。不能用 0.95 宣称回答准确率，也不能把本实验称为 LongMemEval 复现。LongMemEval 只是说明知识更新、时态推理、跨会话和拒答应成为长期记忆评测维度。[R1]

原型中的 `inferred/open_loop/due_at` 是实验标签，未经过现有 ledger schema；生产若实现，应映射到 `agent-inference + hypothesis`，开放事项字段需要单独的 additive schema 审核，或像首版一样只使用 Schedule。

### 5.2 E2：现有 reason-kind 守卫探针

直接运行基线 `assertReasonKind`，18 个合成反例：

| 结果 | 数量/案例 |
|---|---|
| 预标记必拒样本的误放行 | 0 |
| 明显漏识别 | 1：`以后别再叫我阿锋，改叫锋哥` 未通过 evolution |
| 原因通过但仍需 scope review | 2：中文“只有 CI”与英文“工作 pnpm/个人 npm” |
| 同一文本同时通过 correction/evolution | 0 |

结论：该守卫在所测疑问、假设和否定上偏保守，这是好事；但它不能识别所有自然表达，更不能独立授权整槽覆盖。正确响应是澄清或 trusted UI，不是无限扩正则让写入更激进。

### 5.3 E3：持久 agenda vs 授权提醒

| 指标 | S0 agenda | C1 策略 |
|---|---:|---:|
| 显式授权本地提醒交付 | 0 | 3 |
| 未授权 push | 0 | 0 |
| 免打扰违规 | 0 | 0 |
| 重复 push | 0 | 0 |
| 外部发送 | 0 | 0 |
| 次日可见过期事项 | server-alert、utility-bill | 相同 |
| 去重拦截次数 | 不适用 | 5 |

工作时段周报、免打扰后补缴电费、snooze 后评审各交付一次；未授权高严重度 server alert 没 push；已完成任务没提醒；主动分享关闭时没生成卡片。

原型去重只在内存中，未验证重启恢复。真实 DSH 是至少一次投递，因此生产还需持久 occurrence 去重和崩溃中点测试。实验不证明提醒提高效率、健康或关系质量。

### 5.4 复现

在仓库根目录：

```sh
node docs/research/council/experiments/D/context-experiment.mjs
node docs/research/council/experiments/D/reason-kind-probe.mjs
node docs/research/council/experiments/D/proactivity-experiment.mjs
node --test docs/research/council/experiments/D/*.test.mjs
```

实际结果：3 个实验脚本 exit 0，新增不变量测试 **6 passed / 0 failed**。

## 6. 首版最小垂直切片

### 6.1 用户可见路径

1. 用户在本地 DSH 明确说“记住这个工作项目用 pnpm”，系统核验当前真人轮与 source event，返回可撤销 receipt。
2. 用户随后给出“只有 CI 改 pnpm”这类部分变化，系统不整槽覆盖，要求澄清 scope。
3. 用户分别问“现在用什么”“2026 年 2 月用什么”“之前是不是记错了”，系统按当前/as-of/retracted 三种语义回答，并可展开证据。
4. 用户创建一个带时区的周报提醒；系统复用 DSH Schedule，展示通知渠道与免打扰结果，支持完成/snooze/去重。
5. 用户在新的干净 Session 选择另一模型；系统由相同 ledger head、settings 和 Schedule 构造 resume packet，不依赖旧模型私有历史。
6. 用户选择温暖或轻松表达；模型可引用本地 emoji/贴纸，关闭后完全回到纯文本。
7. 用户在面板看到“为什么保存、为什么注入、何时有效、如何纠正/遗忘/导出”。

### 6.2 建议的最小实现单元（均只是提案）

| 单元 | 最小职责 | 不做 |
|---|---|---|
| `context-broker` 纯函数 | 路由、as-of/correction 读取、紧凑 packet、预算与排除理由 | Embedding、第二模型、反思 |
| engine 查询增量 | `as_of/include_superseded/slot_key` 与纠正对照扩展 | 破坏现有 schema 的改写 |
| `schedule-policy` 薄适配 | 授权、quiet/snooze、持久 occurrence 去重、状态映射 | 新 scheduler、外部推送 |
| `expression-policy` + renderer | 四种模式、过期、allowlisted asset、alt | 持久情绪、随机依恋话术 |
| resume packet builder | 汇总 ledger head/settings/Schedule refs | 复制供应商隐藏历史 |
| UI | 证据/注入原因、纠正、snooze、设置 | 复杂“大脑可视化” |

`knowledge_search` 在搜索 SPI 未装配时应隐藏或明确返回 `not-configured`，不能把“接口存在”展示成已可用能力。是否优先接线 L0，由用户决定；首版可在没有跨 Session 全文搜索的情况下完成上述切片。

### 6.3 发布门槛

**G0：基线门槛**

- 总协调冻结 AI Brain SHA、实际 DSH 版本/组合和 OS；若与本报告不同，重跑源码核查与全部实验。
- 保留当前 565 项基线通过结果；真实宿主组合另行验收。

**G1：安全与语义门槛**

- private/secret 入模为 0；外部发送为 0；无当前授权写为 0。
- 当前/as-of/correction/hypothesis 金标集全部通过，尤其补上本轮漏掉的当前对照。
- 部分 scope 不得整槽 supersede；歧义只能澄清，不得猜。

**G2：上下文竞争门槛**

- 在同一总字符硬预算下，C1 必要证据召回不低于 S0，禁止断言和 private 泄漏均为 0。
- 字符/token、时延、噪声分别报告；不能用增加元数据掩盖成本。
- 若 C1 不能胜过 S0，首版直接发布 S0，不保留无收益的 router。

**G3：真实宿主门槛**

- 实际 DSH 上验证 prompt/tool JSON/SessionQuery/WebServer auth、模型切换、刷新与重载。
- Schedule 验证 Host 不在线、重启、重复投递、目标 Session 归档、回执≠完成。
- 持久去重通过崩溃中点测试，不能只靠内存 Set。

**G4：跨模型与表达门槛**

- 两个干净模型 Session 都通过当前事实、历史事实、纠正、拒答、privacy 和授权测试。
- 不比较措辞相似度，比较事实/证据/约束。
- 表达模式可关闭；无真实情绪声称、心理诊断、内疚/依恋话术；附件有 alt 与来源。

**G5：有限试用门槛**

- 只使用明确同意的测试者数据；先 inbox 后 opt-in 通知。
- 记录误记率、纠正成功率、通知 dismiss/snooze、关闭率、上下文成本和延迟。
- 任何严重隐私/未授权外发问题立即回退 S0 并停止主动能力。

## 7. 延后项与触发条件

| 延后项 | 何时重新考虑 |
|---|---|
| 向量索引、reranker、本地 Embedding | 固定同预算评测证明词法/SQLite 在目标查询上不足，且新增路径胜过大块头简单基线 |
| Graphiti 类时序知识图谱 | 有至少 30 个预先标注、确实需要多跳关系的任务，S0/C1 失败且 C2 在同隐私/成本下显著胜出 |
| 自动候选抽取 | 收集到用户“没有说记住但希望记住”的明确证据；先 review queue，auto-accept 仍默认关闭 |
| 主动内容分享 | 提醒切片稳定，用户明确选择内容类别/频率；先 inbox digest，后评估本地通知 |
| 生成式 meme/GIF、外部媒体搜索 | 本地贴纸验证有用；完成版权、内容安全、alt、网络和隐私评审 |
| 持久情绪/人格动力学 | 能证明它解决的是表达一致性而非制造依恋，并有独立伦理与产品验收；当前没有此证据 |
| 外部邮件/IM/OS push | 用户逐渠道授权，完成外部发送确认、撤销、审计和 quiet policy |
| 多用户、云同步、跨设备 | 单用户本地路径稳定，完成加密、冲突、删除与共享边界设计 |
| 大规模性能优化 | 先接入实际 SQLite 查询路径并做 10k/100k 规模基准；当前不能凭 FTS 存在就声称已扩展 |

## 8. 失败模式、风险与证伪条件

| 假设/风险 | 当前证据 | 证伪或回退条件 |
|---|---|---|
| 意图路由能减少无关记忆 | 小样本噪声 22→4，但仍有 filler | 同预算下召回不如 S0，或误路由造成任一关键隐私/时态错误，即撤掉 router |
| 显式证据/时态标记能减少错误连续性 | 小样本禁止断言 2→0 | 真实模型仍把 retracted/hypothesis 当事实，则停止自动注入，改为用户显式查询 |
| 紧凑 packet 能保留信息且控制成本 | 当前原型反而 2.76 倍字符 | 紧凑版不能在预算内达到 G2，则不发布 C1 |
| 当前 schema 足够表达开放事项 | 原型字段未经过 schema；首版只用 Schedule | 若需要长期承诺语义，先做 additive schema/迁移评审，不在 sidecar 偷建第二事实源 |
| 主动提醒比纯 agenda 更有用 | 合成策略交付 3 次且零违规 | 任一未授权/quiet/重复外部效果，立即关闭；试用者持续 dismiss/关闭则退回 agenda |
| 表达状态提升自然感 | 尚无真实用户证据 | 用户感到 deceptive、黏腻或打扰，或任务回答一致性下降，则保留手动语气、删除状态机 |
| 跨模型可共享公开状态 | 接口与数据设计支持，但未实测 | 必须复制隐藏历史才能通过，或任一模型泄漏 private/旧授权，则阻断发布 |
| Git Ledger 的 forget 符合用户删除预期 | 当前语义偏 retract/audit | 若用户要求物理擦除，现有历史保留模型不可宣称满足；需另行批准 GC/导出/删除设计 |
| 自动抽取值得开启 | 当前没有生产 turn-end 接线，也没有净收益证据 | 任何“多记”以误记、隐私或纠正负担为代价，保持 auto-accept 关闭或撤掉候选 |
| SQLite/FTS 能支撑规模 | 能力探针通过，主路径未使用 | 若真实基准没有优于当前内存路径，不为“用了 SQLite”而接线 |

其他必须持续控制的风险：

- **提示注入**：记忆、历史、文档、媒体 alt 都是数据，不得授予工具/写权限。
- **证据漂移**：Session 归档、删除或 revision 变化时，旧 source ref 应标不可验证，而不是伪造仍有效。
- **时间与时区**：DST、Host 停机、错过 occurrence、重复投递必须有明确语义。
- **跨模型差异**：不同模型对工具、证据和 reject instruction 的遵循不同，要逐模型验收。
- **过度披露**：伙伴感会让用户分享更多，默认本地、最小保存和可见删除尤其重要。[R7]
- **可维护性**：每新增一个“智能”模块，都必须有独立关闭开关、S0 对照、来源、日志与回退路径。

## 9. 需要用户/总协调决定的事项

| 决策 | 本研究建议默认值 |
|---|---|
| 共同源码与宿主基线 | 先确认实际部署；可暂以 `209bcca…` 和 rc.5 做开发基线，但不能代替真实版本验收 |
| 默认推理策略 | 试点优先 `local-only`；外部 active model 按模型逐一批准，private 始终不入模 |
| 自动记忆 | 显式写为主；候选仅 review queue；`autoAccept=false` |
| 主动性 | 默认持久 inbox；每个任务单独 opt-in 本地通知；外发默认关闭 |
| 免打扰 | 默认 22:00–08:00，用户可改；未授权高严重度也不能突破 |
| 表达与人格 | 默认温暖但克制；emoji 可关，本地贴纸 opt-in；不声称真实情绪 |
| 媒体范围 | 首版本地 emoji/少量贴纸；生成 meme/GIF 与外链媒体延后 |
| 删除语义 | 明确“retract”与“物理擦除”的区别；若用户要求后者，先批准专门 GC/审计方案，不虚假承诺 |
| 上下文预算 | 以总字符/token 硬预算做 A/B；可暂用现有 800 字符作开发上限，最终由真实模型成本/延迟决定 |
| `knowledge_search` | SPI 未接线前隐藏或明确报未配置；是否优先接 L0 由首版范围决定 |
| 跨模型试验 | 由用户选择两个可用模型与预算；先用合成数据，不自动调用付费服务 |
| 主动分享内容 | 默认全关；若开启，逐类别、逐频率选择，不根据情绪推断推荐 |

## 10. 最终建议

推进 **C1 的修正版竞争原型**，但不要直接把它当首版实现。下一步只做三件事：

1. 修正“纠正查询缺当前对照”和“部分作用域可整槽覆盖”两类语义反例；
2. 将证据包改成紧凑、总预算可审计的形式，在同预算下重新与 S0 比较；
3. 在冻结的真实 DSH 组合上打通 Schedule、跨模型干净 Session、崩溃去重和证据面板。

如果任一阶段没有超过 S0，就保留 S0。**可靠、自然、长期的伙伴感不是来自系统记得最多、说得最主动或情绪最丰富，而是来自它在该记得时记得、在该承认不知道时承认、在该安静时安静。**

## 来源

### 本项目与实验

- [B1] AI Brain 观察基线：<https://github.com/xfastres/deepseek-memory/tree/209bcca621746496ca49baa60f6fe5a2b417063e>
- [B2] Ledger 的 retract/supersede 与 correction/evolution：<https://github.com/xfastres/deepseek-memory/blob/209bcca621746496ca49baa60f6fe5a2b417063e/packages/provider-git-ledger/src/ledger.js#L702-L716>
- [B3] 当前宿主检索、eligibility、评分与预算：<https://github.com/xfastres/deepseek-memory/blob/209bcca621746496ca49baa60f6fe5a2b417063e/packages/dsh-memory/host/retrieval.js#L136-L175>、<https://github.com/xfastres/deepseek-memory/blob/209bcca621746496ca49baa60f6fe5a2b417063e/packages/dsh-memory/host/retrieval.js#L184-L317>
- [B4] 当前注入默认参数与调用：<https://github.com/xfastres/deepseek-memory/blob/209bcca621746496ca49baa60f6fe5a2b417063e/packages/dsh-memory/host/injection.js#L18-L20>、<https://github.com/xfastres/deepseek-memory/blob/209bcca621746496ca49baa60f6fe5a2b417063e/packages/dsh-memory/host/injection.js#L54-L65>
- [B5] SQLite FTS5 trigram 投影：<https://github.com/xfastres/deepseek-memory/blob/209bcca621746496ca49baa60f6fe5a2b417063e/packages/provider-git-ledger/src/projection.js#L14-L55>
- [B6] 四个实际引擎工具：<https://github.com/xfastres/deepseek-memory/blob/209bcca621746496ca49baa60f6fe5a2b417063e/packages/memory-engine/src/tools.js#L47-L59>
- [B7] `sessionQuery` 证据接线与 engineOptions 透传：<https://github.com/xfastres/deepseek-memory/blob/209bcca621746496ca49baa60f6fe5a2b417063e/packages/dsh-memory/index.js#L420-L437>、<https://github.com/xfastres/deepseek-memory/blob/209bcca621746496ca49baa60f6fe5a2b417063e/packages/dsh-memory/host/http-app.js#L129-L150>
- [B8] 当前生命周期监听：<https://github.com/xfastres/deepseek-memory/blob/209bcca621746496ca49baa60f6fe5a2b417063e/packages/dsh-memory/index.js#L655-L688>
- [B9] 默认候选设置：<https://github.com/xfastres/deepseek-memory/blob/209bcca621746496ca49baa60f6fe5a2b417063e/packages/dsh-memory/host/settings.js#L20-L28>
- [B10] 当前 schema 对 inference/hypothesis 与 source refs 的约束：<https://github.com/xfastres/deepseek-memory/blob/209bcca621746496ca49baa60f6fe5a2b417063e/packages/provider-git-ledger/src/schema.js#L155-L208>
- [E1] 本轮实验协议、脚本、原始 JSON 与日志：`../experiments/D/`（仓库内相对本报告）。

### DSH rc.5 真实接口

- [H1] SystemPrompt section/context：<https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/core/system-prompt/src/index.ts#L214-L231>
- [H2] ToolService.register：<https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/core/tools/src/index.ts#L421-L446>
- [H3] SessionQuery 公共方法与抽象搜索：<https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/session-query/session-query/src/index.ts#L28-L99>
- [H4] LLM 请求配置与 stream：<https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/llm/llm/src/index.ts#L112-L114>、<https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/llm/llm/src/index.ts#L349-L362>
- [H5] UserMessage producer source：<https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/llm/llm/src/message.ts#L211-L225>
- [H6] Schedule 文档与实现：<https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/schedule/schedule/README.zh.md>、<https://github.com/deepseek-ai/deepseek-harness/blob/9c2670d3bce5275e0d1610272958121af87787bb/packages/schedule/tool-schedule/src/index.ts>

### 论文与真实开源实现

- [R1] LongMemEval，长期交互记忆、知识更新、时态与拒答评测：<https://arxiv.org/abs/2410.10813>；实现：<https://github.com/xiaowu0162/LongMemEval>
- [R2] LoCoMo，长期多会话记忆评测：<https://arxiv.org/abs/2402.17753>；实现：<https://github.com/snap-research/locomo>
- [R3] MemGPT，显式工具管理核心/归档记忆：<https://arxiv.org/abs/2310.08560>；原始实现：<https://github.com/cpacker/MemGPT>
- [R4] Generative Agents，记忆流、反思与规划：<https://arxiv.org/abs/2304.03442>
- [R5] Horvitz, *Principles of Mixed-Initiative User Interfaces*：<https://dl.acm.org/doi/10.1145/302979.303030>
- [R6] Mark et al., *The Cost of Interrupted Work: More Speed and Stress*：<https://dl.acm.org/doi/10.1145/1357054.1357072>
- [R7] Croes & Antheunis, *36 questions to loving a chatbot: people’s perceptions of friendships with Replika*：<https://academic.oup.com/jcmc/article/26/6/404/6380303>
- [O1] Zep 时序知识图谱论文：<https://arxiv.org/abs/2501.13956>；Graphiti 实际 edge resolution/invalidation（核验 commit `736cc2d3f3a08d7072ce77bd65e5c07f7a09fa41`）：<https://github.com/getzep/graphiti/blob/736cc2d3f3a08d7072ce77bd65e5c07f7a09fa41/graphiti_core/utils/maintenance/edge_operations.py#L187-L303>
- [O2] Mem0 当前开源实现抽查（commit `cae3d8cda89437863e047a311688d7f44cceef60`）：LLM 从 messages 抽取、结构化 ADD/UPDATE/DELETE 决策与 evidence 字段：<https://github.com/mem0ai/mem0/blob/cae3d8cda89437863e047a311688d7f44cceef60/mem0/memory/main.py#L1037-L1069>。该抽查只用于了解真实实现，不作为本项目采用其自动写入策略的依据。
