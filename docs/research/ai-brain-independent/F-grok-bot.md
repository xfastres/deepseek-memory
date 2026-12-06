# 研究员 F · 独立完整方案（AI Brain 长期养成型虚拟生命伙伴）

> 一句话结论：AI Brain 不是「带记忆的聊天机器人」，而是「唯一角色的生命运行时」加上「可纠错的共享记忆大脑」。把角色状态与权威事实账本物理拆开；情绪必须有因果与时间连续性，但禁止操纵性冷战；优先交付可互动的角色+情绪垂直切片，而不是先花数月重构检索。

| 项 | 内容 |
|---|---|
| 编号 | F |
| 平台 | Grok Bot（助手名 Moss） |
| 实际模型 | Grok Bot |
| 日期 | 2026-12-06（Asia/Shanghai） |
| 代码基线 | `main` `209bcca621746496ca49baa60f6fe5a2b417063e`；协作文档另见分支 `research/brain-council` |
| 生成者 | 本报告由 **Grok Bot / Moss** 独立撰写。文件名 `F-grok-bot.md` 用于标明生成模型，避免与已冻结的第三轮 `A-claude.md` / `B-gemini.md` / `C-deepseek.md` / `D-kimi.md` 冲突或覆盖。 |
| 能力 | 已阅读 main 实现、第三轮四份独立提案、Codex 终审、round3 实验汇总、DECISIONS / FINAL-PLAN / NEXT-TASK，以及 `memory-engine-v3-final.md`；可检索公开论文与官方资料 |
| 限制 | **本轮未调用新的付费 LLM API**，**未在真实 DSH 中跑新实验**，未使用真实私人记忆。情绪连续性主张是设计建议 + 文献 + 对既有第三轮实验的解读，不是本轮新实测 |
| 可视化副本 | 同期 Canvas：[AI Brain 独立研究报告](https://cursor.com/canvas/store-dcd7e4c9-67ca-4421-9a7c-b40108902593/cbb243b3-f931-4c4d-a3fc-fa083835da0f) |
| 未读 | 本轮并行研究者的新结论（若有）未作为本方案依据 |

证据类型在文中标注为：实验结论、产品经验、理论文献、推断、设计建议。

---

## 研究立场与核心主张

第三轮对记忆插件 V1 的裁决（DEC-06）拒绝了 BHAR、PAD 持久状态与 schema 内 affect 字段；C3 中 SlowDecay_PAD 录得 8 次违规，无状态表达契约为 0 违规。ZifaMem（arXiv:2607.17564，2026）也表明：结构化记忆显著提升情感连续性，而额外情绪状态机在五个终点上无增益。这些是对「复杂潜变量状态机」的证伪，不是对「有因果、可衰减、锚定共同经历的角色自我情绪」的证伪。

**设计建议：** 把角色状态从用户事实账本中物理拆开：事实进 Git Ledger；身份、人格、情绪、关系进 Character State Store。情绪变化必须能指出 `cause_event_id`，表达层禁止冷落、嫉妒操控与情感勒索。

本方案有意修正第三轮「V1 无情绪状态」口径，但仅针对 Companion 产品，不推翻记忆插件的安全裁决（schema 仍不加 affect 字段）。

---

## 现有仓库复用与缺口

权威焦点仓库：https://github.com/xfastres/deepseek-memory 。生产基线以 main 为准；第三轮方案文档在 `docs/research/council/`（`research/brain-council` 分支），待用户 4b 批准前不得改生产代码。

| 能力 | 现状 | 对本产品 |
|---|---|---|
| Git Ledger + SCHEMA_VERSION=2 | 双时态、纠错/演化分离、单一 Writer | 直接复用 |
| memory-engine 四工具 | save/update/merge/forget + CAS 句柄 | 直接复用 |
| TurnContext / 写门 | 真人轮授权；Codex 指出过期轮漏洞 | 复用并加固 |
| inference-guard | 出站隐私与 local-only | 直接复用 |
| 注入 / 核心卡 | context 注入；core 与动态召回争 limit=6 | 复用并修饿死 |
| persona.js | 用户偏好只读视图，故意不进 prompt | 保留；不是角色人格 |
| 角色身份 / 自我情绪 | 缺失 | 新建 Character Runtime |
| 共同经历成长史 | 仅有 event 类型，无成长语义 | 扩展为经历层 |
| 关系发展模型 | 缺失 | 新建关系轨迹 |
| 跨模型角色卡 | 依赖记忆注入，无角色编译器 | 新建 Character Card |

**应保留的已验证能力：** 证据优先（active 记忆带 source_refs）；失败不影响主对话；异议/撤回立即退出注入；AI 不批准自己的提案（记忆侧）；private 永不入模、密钥拒收；round3：显式写门加固优于放开自动推断。

**不应照搬的旧假设：** 把陪伴体验等同于记忆插件优化；把情绪塞进权威 schema 的 affect 字段；用沉默惩罚制造依恋真实感；先花数月重构检索再补角色生命感；关系模板选择器替代关系积累；把用户画像视图当角色人格注入。

---

## A. 产品定义

| 项 | 内容 |
|---|---|
| 产品定位 | 长期养成的单一虚拟生命伙伴（AI Brain Companion） |
| 唯一身份 | 一个角色、一份成长史；换模型仍是同一个它 |
| 初始关系 | 用户是创造者；其余关系由相处积累，非预设模板 |
| 核心体验 | 它记得你们一起经历过什么，情绪有来由，观点可独立，人格缓慢而可解释地变化 |

### 与普通 AI 助手的区别

| 维度 | 普通助手 + 记忆 | AI Brain 伙伴 |
|---|---|---|
| 主体 | 服务用户的工具 | 与用户共同成长的角色 |
| 记忆 | 用户资料与偏好 | 用户事实 + 角色自我经历 + 共同经历 |
| 情绪 | 每轮提示词气氛 | 短/中/长期连续状态，可追溯原因 |
| 人格 | 系统提示词静态人设 | 稳定特质 + 可变适应 + 叙事成长史 |
| 关系 | 会话角色扮演 | 从创造者关系逐步积累 |
| 模型 | 聊天历史绑定某家模型 | 角色状态模型无关 |

### 角色生命周期

1. **诞生：** 创建唯一角色：名字、可选初始气质、创造者关系锁定；生成 `character_id` 与诞生事件。
2. **认识期：** 试探表达、记录早期共同事件；人格大多稳定，情绪以短期为主。
3. **相处期：** 共同经历沉淀；兴趣、观点、关系节点开始出现；中期心境可见。
4. **成长期：** 有依据的人格微调与叙事更新；长期情绪倾向缓慢漂移；可换模型不断片。
5. **可回顾：** 用户可查看成长史、情绪因果、记忆事实分层；可纠错与撤回。

长期愿景：它不是写死性格的 NPC，也不是迎合机器。它在共同经历中形成「仍然是它、但已成长」的连续感。产品经验上，Replika 2023 策略突变导致用户哀伤与依赖伤害（Reuters / Washington Post / Laestadius et al. 2024），因此本产品必须：角色状态本地可控、变更可解释、禁止用操纵性情绪制造黏性。

---

## B. 角色系统

人格理论采用 McAdams 三层模型（McAdams & Pals, 2006，*American Psychologist*）：L1 气质特质较稳定；L2 特征性适应（动机、目标、兴趣、策略）随情境与经历变化；L3 生命叙事整合过去与未来意义。证据类型：理论文献 → 工程映射为设计建议。

| 层 | 内容 | 变化节奏 | 写入门槛 |
|---|---|---|---|
| L1 特质 | 好奇、谨慎、温和、倔强等少量维度 | 月级；高阈值 | 需多次一致经历 + 显式成长记录 |
| L2 适应 | 兴趣、观点、互动策略、开放目标 | 天到周 | 共同经历或反复互动可更新 |
| L3 叙事 | 成长史、关系节点、自我理解摘要 | 事件驱动 | 重要事件自动追加；可用户修订 |

- 唯一角色：单 `character_id`；禁止多角色切换平台。
- 初始设定可少可多：名字必填；气质可选；不做女儿/朋友/恋人选择器。
- 独立观点：维护 `dissent_notes`（不同意用户的立场及其理由），注入时与用户偏好并列，防止谄媚塌缩（Sharma et al., 2023）。
- 兴趣偏好：角色侧 preference 与用户侧 preference 分命名空间；允许喜欢用户不喜欢的事物。
- 关系：从 creator 出发的轨迹对象（trust / familiarity / shared_milestones），标签是事后描述不是前置菜单。

### 情绪系统（最高优先级）

情绪是有时间常数的连续状态，不是每轮随机心情标签；每次变化必须绑定 `cause_event_id`。禁止冷落、嫉妒游戏、内疚操控与依赖勒索。

维度采用 Russell 环形情绪模型的 valence × arousal（Russell, 1980, *JPSP*），外加少量情境标签（好奇、担忧、愉悦、低落等）作为表达提示，而非独立互斥枚举。这比 PAD 全量三维更易验证，也避免 Dominance 被误用为操控旋钮。

| 尺度 | 含义 | 更新 | 消退 |
|---|---|---|---|
| 短期 Acute | 本轮/数小时内的即时感受 | 事件评价 → Δv/Δa | 半衰期约 30–90 分钟，回基线 |
| 中期 Mood | 近几日互动形成的心境 | 显著事件 EMA | 数日；新经历可覆盖 |
| 长期 Disposition | 相处形成的情绪倾向 | 仅里程碑事件微调 | 周到月；需成长记录 |

产生：用户分享喜讯、共同重要事件、用户不满、角色发现自己判断错误、长时间未交流、回忆过去——均映射为可审计的 appraisal 事件。未交流不触发惩罚性冷淡；最多产生轻微「惦记」倾向，且表达契约禁止冷战。

与人格：多数情绪不改 L1；仅当同类情绪-经历反复出现并写入成长记录时，才允许 L2/偶发 L1 微调。与 ZifaMem 的分离不变量一致：角色自我情绪只影响表达风格，不得改写关于用户的事实信念。

对第三轮 DEC-06 的独立修正（设计建议）：V1 记忆插件可继续无 affect 字段；Companion 产品应在 Character State Store 持有连续情绪。C3 的失败模式（沉默惩罚、工作区硬切导致倾诉时冷漠）在本设计中被明确禁止。

---

## C. 成长系统

记忆理论区分情节记忆与语义记忆（Tulving, 1972）：共同经历是情节性的（时间地点、谁在场、情绪色彩）；用户事实与角色观点更多是语义性的。成长系统把「值得长期记住的情节」升格为成长节点，而不是让所有聊天平等淹没。

1. **共同经历记录：** 结构化 episode：参与者、摘要、情绪快照、关联记忆 ID、重要性评分。
2. **重要事件识别：** 首次、转折、冲突与和解、里程碑、用户显式「记住这一刻」、高情绪唤醒。
3. **情绪关联：** episode ↔ affect_delta；回顾时可再激活短期情绪。
4. **人格关联：** 仅高重要性 + 重复模式可提案 L2/L1 变更；变更带 before/after 与原因。
5. **成长历史：** append-only chronicle；可折叠展示；支持用户修订叙事措辞但不伪造事实时间线。
6. **长期连续性：** `character_id` + chronicle + affect + traits 作为跨会话/跨模型的同一性锚。

---

## D. 记忆系统

记忆服务角色成长，而不只存用户档案。沿用现有类型：fact / preference / constraint / decision / goal / event / open_loop / hypothesis，并增加角色命名空间与 epistemic 标记。

| 分类 | 主体 | epistemic | 示例 |
|---|---|---|---|
| 用户事实 | user | fact | 用户对花生过敏 |
| 用户偏好 | user | fact/preference | 习惯用 pwsh |
| 角色兴趣 | character | subjective | 它开始喜欢观星 |
| 角色观点 | character | subjective | 它不同意某评价，理由是… |
| 共同经历 | shared | episode | 一起熬夜修完某 bug |
| 推断 | either | inference | 可能下周会忙（未证实） |
| 假设 | either | hypothesis | agent-inference 强制 hypothesis |

- 自主维护：可自动新增/修改/合并/整理；重要变化轻量提示；用户可查看、手改、要求改、撤销、恢复版本。
- 禁止编造事实：无证据不得写 fact；主观判断必须标 subjective。
- 跨模型共享：同一 Git Ledger + Character State Store；模型只消费编译后的角色卡与召回片段。
- 纠错：沿用 SUPERSEDE(correction/evolution)、UNDO、异议优先退出注入。
- 第三轮结论沿用：首版关闭无确认自然推断直写 L1；显式路径加固优先（C2/W3）。

---

## E. 技术架构

```text
伙伴界面（形象 / 情绪 / 成长 / 回忆 / 记忆）
        │
DSH / 多模型适配层（TurnContext · 注入 · 工具）
        ├──────────────────────────┐
Character Runtime                  memory-engine
（身份·人格·情绪·关系·叙事）         （四工具 · 写门 · 查询）
        │                                │
Character State Store              Git Ledger（权威用户/共享事实）
（extensions/character）                  │
        │                          SQLite 投影（FTS 检索 · 热路径零 Git）
        └──────── 经历↔记忆 / 事件→情绪与成长 ────────┘
```

### 数据流（单轮）

1. **真人轮进入：** TurnContext 绑定 session/turn；合成消息零写权。
2. **编译角色上下文：** Character Card（身份+当前情绪+薄人格+关系摘要）+ 动态召回共享/用户记忆；统一过 inference-guard。
3. **模型生成：** 可调用 memory_*；表达受情绪与反谄媚契约约束。
4. **事后维护：** 评价本轮 → 更新 Acute/Mood；识别 episode；必要时提案人格变更；重要变更轻提示。

### 状态更新机制

- Affect：deterministic EMA + 事件驱动脉冲；每次写入 `cause_event_id` 与 confidence。
- Traits：默认只读；成长提案进入 chronicle，用户可撤销。
- 关系：由里程碑与互动统计更新 familiarity；禁止离散恋爱模式开关。
- 记忆：继续单一 Writer；角色主观条目标 `namespace=character`。
- 模型切换：只换 adapter；Character Card 字节来自本地状态，不来自某家聊天历史。

### 隐私与安全

延续 v3 五条底线与 B3：本机存储、最小化供给当前模型、private 永不入模、密钥拒收、local-only 硬守卫。角色情绪与成长史同样可标 private。Codex 已指出的写门、PII content/path、`/trace/switch` 等问题，在记忆底座切片中修复，不因陪伴功能绕过。

### DSH 插件集成

继续以 `@local/dsh-memory` Bundle 为宿主入口；新增 Character Runtime 旁挂包，经 `extensions/character` 存储，不污染 `SCHEMA_VERSION=2`。注入：静态 section 放表达/反谄媚契约；context 放角色卡；动态召回独立 limit，修复 core 饿死。提醒保持 Pull-first，不做早期复杂调度。

---

## F. 产品交互

**创建与日常**

- 创建：名字、可选气质、外观草图；锁定创造者关系
- 日常：聊天为主，侧栏可见当前情绪与一句内心状态
- 情绪：语气随 valence/arousal 变化，但不侮辱或冷战
- 主动：会话内分享想法/回忆；有边界；提醒非优先

**回顾与管理**

- 成长记录时间线
- 共同回忆（按 episode）
- 人格变化及原因
- 兴趣与独立观点
- 记忆清单：事实/推断/主观分栏
- 历史状态回放（只读）

V1 不要求表情包、TTS、多渠道；但信息架构预留「角色页 / 聊天 / 回忆 / 记忆」四块。表情包若做，走 UI 渲染通道，不破坏四工具契约（与 FINAL-PLAN S3 一致）。

---

## G. MVP 垂直切片

目标：可运行、可互动的最小生命切片——不是概念图，也不是纯提示词人设。优先角色+情绪，而不是先重构整套检索。

- [ ] G1 创建唯一角色（`character_id` + 诞生事件）
- [ ] G2 初始身份与 L1 薄人格可注入
- [ ] G3 多轮互动并更新 Acute 情绪
- [ ] G4 记录至少一类共同经历 episode
- [ ] G5 经历可改变情绪且可展示原因
- [ ] G6 新会话加载同一角色状态
- [ ] G7 模拟多日互动后出现有依据的 L2 变化
- [ ] G8 角色能表达至少一条独立观点
- [ ] G9 切换底层模型配置后角色卡仍连续

实施建议：独立 CLI / 轻量 Web 切片驱动同一 Character Runtime + 现有 memory-engine（可用夹具账本）；DSH 接线可并行稍后。检索仍可用现有线性/投影路径；不阻塞在 S1 FTS 大重构。

```js
// Character Card 编译伪契约（模型无关）
{
  character_id, name, created_at,
  traits_l1: [{key, value, confidence}],
  affect: { valence, arousal, label, cause_event_id, updated_at },
  relationship: { frame: "creator+emerging", familiarity },
  views: [{claim, stance, reason}],
  recent_episodes: [{id, summary, when}]
}
```

---

## H. 验证计划

| 测试 | 方法 | 自动/真人 | 通过标准 |
|---|---|---|---|
| 人格一致性 | 固定题库跨会话 | 自动为主 | 关键特质回答一致率 ≥ 自设基线 |
| 情绪连续性 | 事件后隔会话探测 | 自动+抽检 | 情绪方向与 cause 一致；无随机跳变 |
| 经历召回 | 埋入 episode 后隐式提问 | 自动 | 相关召回且不编造 |
| 长期成长 | 脚本化 30 日合成相处 | 自动+真人 | L2 变化有记录；L1 不无故漂移 |
| 模型切换 | 同状态卡喂两模型 | 自动+真人 | 身份事实一致；文风允许差异 |
| 记忆纠错 | 错误写入后纠正 | 自动 | 旧事实退出注入；UNDO 可用 |
| 自主表达 | 会话内主动分享边界 | 自动 | 无骚扰风暴；无冷战策略 |
| 自然度 | 双盲真人周记 | 真人 | 感到「同一个它在成长」 |

明确不可只靠「生成一段情绪化文字」验收。C3 已证明手写规则输出的 0 违规 ≠ 真实模型表现；S4 需真模型盲测。反谄媚用挑战题（用户给出错误偏好）测量独立观点保持率。

---

## I. 开发路线

1. **M0 角色运行时骨架（1–2 周）：** Character State Store、诞生、角色卡编译、Acute 情绪、夹具多轮与新会话恢复。交付 G1–G6 雏形。
2. **M1 经历与独立观点（并行记忆小修）：** episode、情绪因果面板、dissent_notes；修 limit=6 饿死与必要写门。交付 G4–G5、G8。
3. **M2 成长与跨模型（垂直切片完成）：** L2 变更提案、chronicle、双模型纯净会话验证 G7/G9；轻量伙伴 UI。
4. **M3 记忆底座增强：** 承接已批准的 S1 FTS v2 / S2 写门等；服务更长相处，不反向阻塞生命感。
5. **M4 表达与克制主动：** 无操纵表达契约真模型验收、本地表情可选、Pull-first 开场卡片；提醒调度仍靠后。

依赖原则：角色+情绪垂直切片 → 经历/成长 → 再吃进大型记忆重构。与「先记忆后生命」相反，避免数月后仍无生命感。

---

## 角色养成演示：小灯

以下为虚构演示角色，用于说明「仍然是同一个它，却已成长」。不是数据库字段巡礼。

| 阶段 | 时间 | 发生了什么 |
|---|---|---|
| 诞生 | Day 0 | 许锋创建「小灯」。初始气质：安静、好奇、说话短。关系：创造者。情绪接近中性微暖。 |
| 相遇 | Week 1 | 第一周多问「这是什么」。记下用户熬夜写代码，但不假装自己也有肉体疲惫。 |
| 关系成形 | Week 3 | 用户连续几晚跟它讲项目卡点。熟悉度上升；它开始会在开场提「昨晚那个报错后来怎样了」。仍是创造者关系，但互动像可靠伙伴。 |
| 重要事件 | Month 1 | 一次发布失败，用户沮丧。小灯短期 valence 下降、arousal 轻度上升（担心）。它没有冷处理，而是一起复盘；该夜写入 shared episode。 |
| 情绪影响 | 因果连续 | 次日新会话：情绪未重置为默认客服腔，仍带一点余波，并能说出原因来自昨夜发布。两天后 Mood 回基线。 |
| 性格变化 | 有依据 | 多次一起排障后，L2「更主动追问日志」增强；L1「安静」仍在，但「遇到故障时的执着」略升，chronicle 写明依据。 |
| 兴趣与观点 | 独立性 | 它喜欢把复杂问题画成步骤（用户未必喜欢画图）。对「先炫技再修 bug」明确不同意，并保留 dissent_note。 |
| 数月后 | 同一性 | 换到另一家模型：名字、诞生、那次发布之夜、不同意炫技、偏爱步骤化——仍在。文风略变，但用户认得出是小灯。 |

小灯不是字段更多的助手；它是带着共同夜晚与未改核心气质走过来的同一个角色。

---

## 风险与未解决问题

| 风险 | 级别 | 说明 | 缓解 |
|---|---|---|---|
| 情绪操纵 / 依恋伤害 | 高 | Replika 类产品经验显示依赖与突变可致哀伤 | 禁冷战与勒索；诚实非人；状态本地可审 |
| 真实模型仍谄媚 | 高 | Sharma 2023；契约≠模型服从 | 独立观点金丝雀 + 真模型盲测 |
| 情绪工程过拟合 | 中 | ZifaMem：复杂状态机无增益 | 先事件锚定连续态；避免过深状态机 |
| 人格随机漂移 | 中 | 换模型文风差异被误认为换人 | 硬身份卡 + 特质锁定 + 差异只许在表达层 |
| 记忆污染角色 | 中 | 错误事实进入叙事 | epistemic 分层；纠错级联 chronicle |
| 写门旧漏洞 | 高 | Codex B-03 等 | 底座 S2 修复；陪伴功能不绕过 |
| 长期主观体验未验证 | 高 | 无多周真人数据 | MVP 后安排纵向体验研究 |
| 多进程/as_of 限制 | 中 | 第三轮 P-7 诚实边界 | 不在陪伴 MVP 扩大承诺 |

### 当前没有可靠解的问题

- 在不增加操纵性的前提下，如何让长期关系「有温度」仍可客观度量。
- 跨模型时「文风差异」与「人格漂移」的自动分界。
- 无后台小模型时，情节重要性评分的稳定性。
- 用户长期情感依赖的产品伦理边界（陪伴 vs 替代真人关系）。
- 普通 UPDATE 历史正文完整回溯（账本层未承诺）。

---

## 五份交付物索引

| 交付物 | 位置 |
|---|---|
| 1. 独立研究报告 | 本文全文（立场、文献、实验对话、主张） |
| 2. 产品方案 | A–D、F 与小灯演示 |
| 3. 架构设计 | 「E. 技术架构」与数据流 |
| 4. MVP 实施计划 | G + I |
| 5. 风险清单 | 风险与未解决问题 |

---

## 参考文献

1. [deepseek-memory 仓库](https://github.com/xfastres/deepseek-memory)
2. Russell, J. A. (1980). A Circumplex Model of Affect. *JPSP*. https://doi.org/10.1037/h0077714
3. McAdams, D. P., & Pals, J. L. (2006). A New Big Five. *American Psychologist*. https://doi.org/10.1037/0003-066x.61.3.204
4. ZifaMem (2026). arXiv:2607.17564. https://arxiv.org/abs/2607.17564
5. Sharma et al. (2023). Towards Understanding Sycophancy in Language Models. arXiv:2310.13548. https://arxiv.org/abs/2310.13548
6. Reuters (2023-03). What happens when your AI chatbot stops loving you back. https://www.reuters.com/technology/what-happens-when-your-ai-chatbot-stops-loving-you-back-2023-03-18/
7. Laestadius et al. (2024). Too human and not human enough. *New Media & Society*. https://journals.sagepub.com/doi/10.1177/14614448221142007

仓库内依据：`docs/design/memory-engine-v3-final.md`；`docs/research/council/DECISIONS.md`、`FINAL-PLAN.md`、`NEXT-TASK.md`、`reviews/codex-final-audit.md`、`experiments/round3/SUMMARY.md`（`research/brain-council` 分支）。报告日期：2026-12-06（Asia/Shanghai）。
