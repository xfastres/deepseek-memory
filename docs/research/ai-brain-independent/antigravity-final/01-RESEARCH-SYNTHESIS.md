# 01 · AI Brain 第四轮跨 Agent 研究综合与批判性评估报告

> **文档角色**：AI Brain 第四轮研究整合最终交付件 1（跨研究批判综合、实证核查与历史基线对齐）  
> **编制团队**：Antigravity 研究整合小组（整合 Batch A / B / C 独立拆解 + 真实代码库实测审计 + 原型沙箱复现审计 + 第三轮基线审查 + GPT-6.2 初步整合反审）  
> **日期**：2026-12-06（Asia/Shanghai）  
> **代码基线**：`d:\deepseek-memory-system\deepseek-memory`（`main@209bcca6` / 最新生产代码提交 `652e5e0` / 本机环境 Windows · Node `v24.14.1` · Git `2.48.1.windows.1`）  
> **裁决铁律**：**绝不按模型投票数、报告篇幅、文献数量或品牌知名度采信**；一切判断严格锚定仓库实码、本机实测性能与测试基线、隔离沙箱原型复现数据、第三轮反方审查与 Codex 独立终审，以及明确的证据层级边界。未经过真实 LLM（Layer B）或真人长期盲测（Layer C）的声称一律标明“尚未验证”。  
> **效力说明**：本报告及同目录最终方案全面取代 [GPT-6.2 初步整合报告](../integration/INTEGRATED-RESEARCH-SYNTHESIS.md) 与 [旧工程交接任务书](../integration/ANTIGRAVITY-HANDOFF.md)。

---

## 0. 证据层级标尺与八组研究单元总览

为杜绝将“确定性脚本通过”“经典心理学类比”与“真实产品效果”混为一谈，本报告对所有主张采用统一五级证据标尺：

| 证据层级 | 定义 | 可证明的边界 | 绝不可越界宣称 |
|---|---|---|---|
| **E-Code** | 仓库真实源码行号核查 + 本机只读实测（测试套件、Git/SQLite/JSONL 耗时） | 现有接口是否存在、性能墙、真实安全漏洞、宿主能力边界 | 新架构的未来用户体验 |
| **E-LayerA** | 离线确定性引擎原型与多随机种子蒙特卡洛/对抗探针（零 LLM、零费用） | 纯函数重放确定性、数学防漂移边界、撤回级联残余、预算上限、崩溃恢复 | 真实 LLM 评估器偏差、对话自然度、跨模型主观辨识度 |
| **E-Lit** | 同行评审论文、预注册实验或公开基准（逐项注明预印本/实验条件局限） | 风险机制预警（操纵、身份中断哀伤、谄媚、重写退化）、设计启发 | 直接等价于本仓库参数常数或 AI 具备主观意识 |
| **E-Prod** | 竞品官方文档或开源规范（Replika / Character.AI / Pi / SillyTavern / Letta） | 行业产品表达与互操作格式惯例 | 内部算法或长期连续性已被科学验证 |
| **E-Design** | 报告提出的结构设计、参数初值或虚构角色剧场（小满 / 栖 / 知遥 / 小灯 / 澄澄 / 小岚） | 待检验的可证伪工程假设 | 已验证的客观规律或实测效果 |

本轮共审查 **8 组独立研究单元**（严格区分 `MiniMax / Doubao Office` 与 `Doubao MainAgent` 为两个独立研究单元，绝不合并）：

1. **Unit 1 · Claude Opus 5.5**（[README](../claude-opus-5.5/README.md) + 5 份文档 + 纯函数原型 35 项实验）
2. **Unit 2 · DeepSeek V4.1 Flash**（[README](../deepseek-v41-flash/README.md) + 5 份文档 + 可变状态原型 10 项自检）
3. **Unit 3 · OpenAI GPT-6.2**（[GPT-6.2 独立报告](../gpt-6.2/GPT-6.2-independent-research.md)，1,208 行，0 原型）
4. **Unit 4 · MiniMax / Doubao Office**（[README](../minimax-doubao-office/README.md) + `01`–`06` 六份文档 ~196 KB，0 原型）
5. **Unit 5 · Doubao MainAgent**（[主报告](../doubao-mainagent/doubao-REPORT.md) + 4 份配套文档 ~105 KB，0 原型）
6. **Unit 6 · Step-5 / TraeCode**（[主报告](../step5/step5-REPORT.md) + 4 份配套文档 ~89 KB，0 原型）
7. **Unit 7 · Grok Bot / Moss**（[F-grok-bot.md](../grok-bot/F-grok-bot.md)，344 行，0 原型）
8. **Unit 8 · Tencent Hunyuan Hy**（[Hunyuan-Hy 独立报告](../hunyuan-hy/Hunyuan-Hy-independent-REPORT.md)，1,219 行，0 原型）

---

## 一、八组独立研究逐一 8 维度结构化评估

### 1.1 Unit 1 · Claude Opus 5.5（[../claude-opus-5.5/](../claude-opus-5.5/README.md)）

- **1. 核心主张**：将角色定义为“一本只追加的经历日志”，当前状态完全是日志上的纯函数投影 `state = replay(identity, applyAmendments(episodes), rulesVersion, now)`；双域物理隔离（不动 L1 `SCHEMA_VERSION=2` 与 4 工具，新建 `packages/character/`）；LLM 严禁直接写 persona 文本，仅在对话段落结束（空闲 15 分钟）由**固定版本独立 Appraiser** 经 DSH `ctx.llm` 产出结构化 `episode`，对话模型可任意切换且零新增工具；情绪用无状态机实时指数衰减叠加（负向衰减更快 `0.6×` FAB）+ 混合情绪合成标签；人格采用 TESSERA 懒反思 + **相处时钟（双时钟）** + 一生身份锚 `±0.35`；观点采用状态层反谄媚（`newArgument` + `argStrength`）。
- **2. 独特贡献**：① 通过 365 天 65/35 迎合偏差实验（`X4.2b`）与 10 组参数扫描（`X11`）**实证内部门控无法区分评估器系统性偏差与真实一致成长**，并诚实保留 `X4.2b FAIL` 导出外部校准集 `A-1` 与 `appraiser_meta` 溯源；② 由 v0 失败推导出**双时钟原则**（日历仅管情绪衰减，经历数管兴趣冷却与人格窗口，消除出差 1 个月兴趣归零的隐性沉默惩罚）；③ 提出不可变 `amendments` 覆盖层 + 撤回前差异预览 + 规则升级双版重放预览；④ 强制 `trait_evidence.self_quote_seq` 指向 assistant 发言，堵住“用户单方面贴标签即改人格”；⑤ 设可插拔心情消融闸门 `G-B`。
- **3. 可靠证据**：`[E-Code 强]` 准确核对 `dsh-memory/index.js`、`persona.js`、`inference-guard.js`、第三轮 C2/C3；`[E-LayerA 强但有单种子局限]` 本地原型 34/35 PASS（5,000 条全量重放本机复现 63.4ms、保留 v0 失败日志）；`[E-Lit 中]` De Freitas *NHB* 2026、MIT/OpenAI RCT（n=981）、COLM'24 人设漂移（作者诚实注明 ZifaMem 仅读摘要）；`[E-Design]` ALMA / TESSERA / FAB 参数初值。
- **4. 存在的问题（含原型源码实锤）**：① **DSH `context` 追加膨胀陷阱**：将 1.0–1.5k tokens 完整状态包连同每轮随消息标签变动的“相关经历 ≤3 条”整块塞进 `systemPrompt.context`，必然击穿前缀缓存并引发上下文膨胀；② **原型 6 处实锤缺陷**：`traitMonthlyCap(0.03) < traitStepCap(0.04)` 导致单步/周限死代码；触发即清空 `evidencePool` 形成单向布朗棘轮，且 100-seed 实测 `X4.1` 对称噪声失败率高达 **48/100**；**严重检索黑洞**：`core` 取 `sig>=0.7` Top-6 而 `relevant` 过滤 `sig<0.7`，致第 7+ 条核心经历（含原剧本第 120 天 `ep-014/018`）永久不可召回；**活跃聊天反伤兴趣**：按经历数半衰期 30 轮衰减，90 条日常闲聊即把所有后天兴趣抹成“淡了”；`interests/stances/insideJokes/shares` 无截断（25 项飙至 4854 字击穿自定 2600 线）；`disposition` 在 72h 处阶跃跳变且消解事件不衰减旧主因；③ 撤回单条事件后，后续依赖事件仍在状态包残留 **7 处语义孤儿污染**；④ 写错现有路由为 `/memory/*`（实为 `/api/dsh-memory/*`），低估 `ctx.llm` 仅 `stream()` 及每条经历走 Git 提交在 Windows 上 ~1s/次的延迟墙。
- **5. 不合理假设**：假设单次 Appraiser 在本地中小模型下也能稳定吐出 12 类复杂嵌套字段并达成零误标/零投毒；假设聊天存在清晰的“15 分钟空闲段落边界”；假设普通陪伴用户会持续核对成长 diff 并手工点赞维护 20 条声音样本；假设出站面放宽至 1.0–1.5k tokens 在 `active-model` 下隐私可接受。
- **6. 工程复杂度**：**中**（内核纯函数极简 ~380 行、无数据库依赖、故障重放优雅；真正重头在 C3 人工校准集 + 严格引文 Validator + DSH `ctx.llm` 空闲调度与 L1 遗忘后摘要脱敏）。
- **7. 可复用的设计**：纯函数事件溯源 + 不可变 `amendments` 覆盖层 + 规则升级双版 diff 预览；`self_quote_seq` 指向 assistant 事件；`appraiser_meta` 溯源 + 外部黄金校准集；状态层反谄媚观点机 + 混合情绪合成标签；双时钟（需升级为仅实质经历推进 + 核心热爱下限）。
- **8. 尚未验证的结论**：真实 LLM 作为 Appraiser 的准确率与谄媚偏差；真实对话模型拿到状态包是否机械复读或过度表演；派生心情相对“无状态契约 + 同样经历”的真人盲测净增益（G-B）；跨模型声音样本效度；`ctx.llm` 空闲调用真实成本与 DSH 兼容性。

---

### 1.2 Unit 2 · DeepSeek V4.1 Flash（[../deepseek-v41-flash/](../deepseek-v41-flash/README.md)）

- **1. 核心主张**：定位为“一个有履历的角色，而不是一个有记忆的助手”，以**传记章节（Chapter）**和事后关系叙事呈现成长；三主体物理分离（用户 Git Ledger 不动 / `Character Journal` / `Episode Log`）；前台零额外 LLM 调用——主模型在真实用户轮自主调用 `character_note_event` 等 4 个角色工具提交 8 维 OCC 评价；DSH 注入采用**双层冻结**（慢卡 `Character Card` 350–450t 挂 `section` + 动态 `State Note` 200–300t 挂 `context`，总硬顶 750t）；确定性巩固更新特质并开新章；跨模型采用 `Dossier` + **10 轮切换探针 + 可回滚迁移**；先独立 CLI + Web UI，阶段 3 才接 DSH。
- **2. 独特贡献**：① 精准抓住 DSH `systemPrompt.context` 变动追加膨胀痛点，提出**会话冻结慢卡 + 窄动态 State Note** 的双层预算控制思路；② 提出**传记章节（Chapter）**与事后关系叙事范式，让慢成长自然可见且去游戏化；③ 提出“**我记错了**”对话误解澄清经历 + 证据撤回后标 `contested` 的体验区分；④ 提出**10 轮跨模型连续性探针 + 可回滚切换协议**；⑤ 情绪一致性召回设 **`≤0.1` 反反刍硬顶**；⑥ 提供最完整的预注册证伪表、运行期熔断表与未成年人/“女儿关系”伦理红线。
- **3. 可靠证据**：`[E-Code 中强但有 3 处误判]` 核对了主要源码文件，但误以为现网已有 256–320t 冻结核心卡、`systemPrompt.section` 可会话动态冻结、外部插件可直接共享 `TurnContext/inference-guard`；`[E-LayerA 弱]` 仅 10 项快乐路径单元断言 + 9 条手写经历模拟，零对照、零噪声/长期压测；`[E-Lit 中]` 分级综述 20 篇文献（OCC、Kuppens 2010、Roberts 2017、Chroma Context Rot、Anthropic 谀媚研究、Skjuve 2021 等）。
- **4. 存在的问题（含原型源码实锤）**：① **严重的架构-代码割裂**：文档反复宣称纯函数投影 `project(events, now)`，但原型 `character-engine.mjs` **根本没有 `replay()/project()`**，全为原地可变寄存器，直接酿成 **6 路灾难性撤回级联污染**（撤回关键经历后 `mood / relationship / milestones / traits / opinions / interests / chapters` 全不回滚，`contested` 是零读取死字段）；② **多处确定性与逻辑实锤 Bug**：自称“确定性模拟”，实则 6 处调 `randomUUID()` + 墙钟 `journal` 每次哈希均变；`switchModel(c, m, now)` 丢弃 `now` 返回“第 0 天”；模拟脚本 Day 62/90 漏调 `decay()` 致第 90 天停在 28 天前的 `释然 0.84、受伤 0.56`；`conflict` 反向拉低 `energy` 且半衰期 `72h` 为正向 2 倍易跨日串味；`kind` 硬编码架空了 8 维 OCC 评价；③ **人格与观点防线崩塌**：`consolidate()` 增量恒正且无出生锚（365 天混合流直接把 `warmth` 推满 `0.95`）；`noteStanceEvidence()` 零理由直接覆写立场还把置信度 `+0.1`；`recall()` 零词法命中仍强返 3 条无关记忆；`relationship.tension` 永不衰减且 `trust=0/tension=1` 仍晋升“长期伙伴”；④ **文档自相矛盾**：明禁伪造离线生活，却亲手写台词“我这几天把上次没看完的书看完了”；声称不把数值给模型，但 `buildStateCard()` 直接把浮点塞进 prompt；⑤ 前台 8 工具竞争（4 记忆 + 4 角色）且主模型漏调即静默丢经历。
- **5. 不合理假设**：假设异构底座模型在共情对话中能稳定顺手调用工具填齐跨模型校准的 8 维连续 OCC 浮点；假设纯按 `episode.kind` 计数就能代表双向人格成长；假设先建独立 CLI + 独立 Web UI + 独立 adapter 再接 DSH 不会引发双倍返工；假设 `systemPrompt.section` 支持按会话冻结。
- **6. 工程复杂度**：**中高**（5 新包 + 4 新工具 + 10 事件类型 + 多份文件/索引同步 + 独立 UI 重复建设）。
- **7. 可复用的设计**：慢卡会话冻结 + 窄动态注记的双层预算控制思路（须改落到 DSH 真实 `systemPrompt.context` 两段）；传记章节（Chapter）与事后关系叙事；`facts[]` vs `interpretation` 显式分离 + “我记错了”误解澄清经历；10 轮跨模型行为探针与可回滚迁移；情绪一致召回 `≤0.1` 反反刍上限；预注册熔断表。
- **8. 尚未验证的结论**：真正的事件溯源重放；主模型轮内调工具填 OCC 的召回率与跨模型尺度漂移；双层注入防复读数值效果；10 轮探针真实一致率与长期真人体验。

---

### 1.3 Unit 3 · OpenAI GPT-6.2（[../gpt-6.2/GPT-6.2-independent-research.md](../gpt-6.2/GPT-6.2-independent-research.md)）

- **1. 核心主张**：定位为模型无关、单角色、可持续内部状态的 `Character Continuity Core`（独立包 `packages/character-core/`），保留 Git Ledger 管用户事实；单次主模型调用同时输出回复与结构化事件评估候选（回复后提交、下轮生效）；采用 3D 连续情绪 `Valence/Arousal/Agency` + 指数回归衰减 + 长期反应倾向（区别于人格）+ 回忆重新评估；三层人格（身份核心 / 稳定人格 / 情境表现，≥3 独立事件跨 ≥2 情境）+ 6 维关系 + 6 类自传式记忆 + 5 级认识论分层；强调单 Writer / 幂等键 / CAS / 补偿事件一致性纪律。
- **2. 独特贡献**：① **Batch A 中唯一完整继承并将第三轮 Codex 终审 8 项安全阻塞项前置化的独立报告**（§2.6，明确指出隐私、过期轮授权、撤回一致与出站过滤必须为前置门）；② 精准区分“**用户显式互动偏好指令**”（如“更活泼一点”）与“**自然人格成长**”（§5.2）；③ 提出“**防同一事件重复召回重复计权**”不变量与“回忆 = 新情境 + 旧记忆重新评估”原则；④ 将长期反应倾向（Affective Disposition）与稳定人格清晰拆解；⑤ 设计 18 项系统对抗测试矩阵与三臂同预算对照实验协议（§11.2–11.3）；⑥ 提出切中要害的“10 个待交叉审查反驳问题”。
- **3. 可靠证据**：`[E-Code 强]` 准确核查 `main@209bcca6` 模块边界与第三轮 C1/C2/C3/Codex 实证；`[E-Lit 强]` 引用 Scherer & Moors (2019)、Kuppens (2010)、Fleeson (2001)、Conway & Pleydell-Pearce (2000)、LongMemEval、MIT RCT 等同行评审文献且五级证据分层严谨；`[E-LayerA 零]` **0 代码、0 原型、0 仿真**，全部新架构主张停留在 `E-Design` 推断级。
- **4. 存在的问题**：① **“盒子很多，里面是空的”**：在未写出一条完整转移方程前就划分了 **11 个子模块**，7 维评估到 3D 脉冲 `I_event` 无映射公式、3D 向量到情绪表达无映射、人格/兴趣/观点/关系全无数学门槛与一生身份锚，且因未跑实验**完全未意识到评估器系统性偏差与双时钟陷阱**；② `clip()` 递推不可逆与持久化 `momentary/mood` 字段自相矛盾；③ **核心热路径单调用双输出未闭环**：既未说明如何与 DSH 流式输出、`memory_*` 工具循环及本地弱模型共存，只在 §14.2 抛给审查者；④ 严重脱离 DSH 真实注入约束（无 token 预算、未区分 `section` vs `context`）；⑤ 跨模型腔调连续性与成年亲密/未成年合规留白；⑥ 路线图将 UI 放在 S5、真人体验放在 S6，反馈环过长。
- **5. 不合理假设**：假设任意底层模型（含本地模型）在单次前向中可无缝兼顾高温度自然对话与多维结构化自评；假设“跨 ≥2 情境”可自动机器判定；假设本地单用户桌面插件需要分布式级别 CAS + 11 子引擎复杂度；假设 LLM 能自然理解和演出数值化 `Agency (-1..1)`。
- **6. 工程复杂度**：**高且实现不确定性高**（11 模块、6 类记忆、6 维关系、5 级认识论，连底层存储是否用 Git Ledger 均悬置；优点是明确拒绝后台第二模型、向量/图谱/TTS/心跳）。
- **7. 可复用的设计**：Codex 终审 8 项安全门前置清单；“用户偏好指令 ≠ 自然成长”边界；防重复召回计权不变量；五级认识论分层；18 项系统对抗测试场景与单 Writer/幂等/补偿事件持久化纪律。
- **8. 尚未验证的结论**：全部 `Character Continuity Core` 架构主张（0 实验）；单调用双输出可行性；`Agency` 维度与 3D 情绪相对无状态基线的净收益；Git Ledger 承载高频事件性能与跨模型体验。

---

### 1.4 Unit 4 · MiniMax / Doubao Office（[../minimax-doubao-office/](../minimax-doubao-office/README.md)）

> **独立单元声明**：作者为豆包办公模式 Agent，底层模型标注 MiniMax，与 Unit 5（Doubao MainAgent）在产品形态、关系政策、情绪衰减方向与合规立场上存在根本对立，严格独立评估。

- **1. 核心主张**：以“**连续性就是产品本身**”为第一性原理，主张基于法律监管与工程纪律将 AI Brain 做成与 DSH 工作助手**强制物理分离的独立产品**（严禁模式开关）；双账本权限二分（`.deepseek-memory/` 不动 + `.life-ledger/` 存 11 类记录，确立“对自我有写入权、对他人事实只有举证权”）；纯函数情绪投影 `affect(t) = F(ledger ≤ t, t)` + 时刻层情境分域（`λ ≤ 0.2`）+ 强制 `τ_neg ≤ τ_pos` + 表达层沿用 E0；人格采用 Big Five + PHASE-Tree 五条件抗性门控（16 事件/6 高显著/30 天冷却/方向一致/`|RCI| ≥ 1.96`）；预测误差（PE）驱动记忆更新；**彻底禁用一切关系标签（含创建期）**；以真实账本自省 `open_loop` 作为好奇型“内在项目”拉力；北极星指标设为“现实社交技能迁移 + 自主动机不下降”。
- **2. 独特贡献**：① **代码+原文双重拆穿第三轮 C3A 方法学缺陷**：逐行实证 `c3-companion-proactivity.mjs` 的 `evalStatelessContractE0()` 读取真值标签 `s.kind` 必然零违规、单侧指标结构性偏袒无状态方案，并提出**双侧评估指标 `V_reg`（寄存器违规）+ `V_cont`（连续性失败）**；② **八组中最完整的跨司法管辖区法规映射**：详析中国网信办等五部门令第 21 号（2026-07-15 施行，与 PIPL 并行罚则）与欧盟 AI Act 第 5/50 条，推导出“**不建用户人格画像、不存 `user_emotion`、一键闭合退出**”硬约束；③ 来源监控理论产品化（提取时重注溯源、兴趣 `origin` 防把用户喜好误记成自己、预登记立场 + SRRP 指标防事后合理化）；④ 生命周期主动闭合设计（DIS 2026 终止研究）与诚实内在项目拉力（NUS 研究）；⑤ 极高认识论自律，显式列出 11 项“目前无可靠解”。
- **3. 可靠证据**：`[E-Code 部分强但有 5 处重大失实]` 对 `c3-companion-proactivity.mjs` 与 `schema.js` 的核查准确；但**实码证伪了其核心复用声明**——`MemoryLedger` 静态硬编码 `./schema.js` 不可注入自定义 schema、`policy.js` 白名单常量冻结不可放宽、`engine.js` 5 个辅助函数与 `turn-context.authorization()` 均未导出、且将已孤立的 `auto-memory`/`correction-detect`/`entity-match` 当现役模块；未回应 Codex 4 个 BLOCKER；`[E-Lit 强但含类比跳跃]` 74 篇文献覆盖最广，但将人群统计量套入 AI 个体属理论跳跃；`[E-LayerA 零]` 0 代码、0 仿真（“栖”为纯手写剧本）。
- **4. 存在的问题**：① **4 处数学与统计硬伤**：心境层 `Mood_k(t)` 未做域过滤却直接相加 `A_k = clamp(B_k + Mood_k + M_{d,k})`，昨晚个人域强负面经 `Mood_k` 100% 穿透次日工作域，击穿自家跨日隔离宣称；Demo 表格第 5–7 周 `unease = 0.05/0.04` 却在正文写“为 0”，后又衰减至 `0.02` 低于正基线 `0.04`；未过门控却篡改五维向量算重测相关；**伪心理测量范畴错误**——将跨人群秩次相关套在单个角色 `n=5` 向量上，并套用无定义标准误 `SE` 的 `RCI ≥ 1.96`；② **隐蔽依赖 LLM 却声称“无 LLM 依赖”**：接地矛盾检查（NLI）、0/1/多 PE 检测、立场反转归因与内在项目自省均无法靠纯确定性代码闭环；③ **前缀缓存与极窄预算矛盾**：把高频变动的五维关系与立场塞进“冻结前缀”（1200 字塞 8 块、动态块 800 字塞 6 块）；④ **过度工程与法务客服味**：7 个新包 + 11 类记录；Demo“栖”满口“你在运营我的团队能看见什么”“你不用为三周解释”，过度防御消解了伙伴温暖感，且未区分个人本机自用 vs 面向公众发布。
- **5. 不合理假设**：假设主模型单轮可稳定吐出 7 维 appraisal + 4 维 significance + stance + relation + interest 并在 2,000 字内同时遵从全部复杂规则；强制 `τ_neg ≤ τ_pos` 否定重大悲伤合理长于瞬间开心；假设 `safety/` 可拦截所有流式输出（忽略 DSH 无流式输出改写钩子）；假设长期伴侣用户接受冰冷的“法务审慎辩论伙伴”。
- **6. 工程复杂度**：**高**（7 新包 + 11 记录类型 + 须重写被误判可复用的存储/策略原语 + 隐性 NLI/PE LLM 成本；单人闭环保守 8–12 周；优点是零外部数据库依赖；双 Git 库缺跨库事务与对账）。
- **7. 可复用的设计**：双侧指标 `V_reg + V_cont`；权限二分与四层认识论分层；纯投影 + 故障退回 E0；兴趣 `origin` 溯源 + 预登记立场 + SRRP；中国令第 21 号/EU AI Act 合规清单（不建用户画像、不存 `user_emotion`、主动闭合与导出）；诚实账本自省 `open_loop`（轻量化）；六类操纵禁令与结构性无沉默惩罚。
- **8. 尚未验证的结论**：全部 12 命题工程映射与所有数值阈值（`16/6/30`、`RCI`、`λ=0.2`、1200+800 字预算）；中文开放对话 PE 检测净收益；零标签高合规话术的多周真实留存与体验；跨模型感知一致。

---

### 1.5 Unit 5 · Doubao MainAgent（[../doubao-mainagent/](../doubao-mainagent/doubao-REPORT.md)）

- **1. 核心主张**：打造“状态留在本地 Git 生命账本、模型只是此刻借用的声带”的单一虚拟伙伴；以 DSH 内独立插件 `packages/ai-brain` + 默认关闭的 `companionEnabled` 开关形态交付（支持一键回退助手）；双包双存储分离（零依赖 `packages/character-core` + 独立角色 Git 库），不动 `SCHEMA_VERSION=2`；允许创建期可选初始关系框架与 7 维性格滑杆作为可变起点（“创造者”为唯一默认纽带）；主模型在用户轮调 3 个受限工具（`character_observe/recall/reflect`）提案、宿主按 OCC 12 类白名单（不含对用户愤怒）确定性命名并纯函数投影（负性 8h > 正性 3h、心境 5d EMA）；会话冻结角色卡（`≤400t`）+ 独立活情绪小块（`≤80t`）；7 维特质 `baseline + acquired`（限幅 `±0.25`，**90 天半衰期均值回归**）；6 条代码不变量 `I1–I6` + 事实纠错原子级联修复/单 commit UNDO + 预注册强基线去留裁决闸（A1）。
- **2. 独特贡献**：① **引入最关键的近期真实部署实证重排优先级**：CHI 2026 **CTEM/Auri（21 天 96 人真实部署）**显示连续性断裂（89%）是头号痛点、自适应交互与情绪更新远优于模拟日常生活行为（否决虚构日常）；**Sentipolis** 警示弱模型加情绪层反降可信度（导出弱模型降频/校验失败状态不变机制）；**EIBench** 支撑 `new_evidence_only` 观点防线；② 提炼 **“正典性（Canonicality）”原则（I6）**与“**自身插件/schema 升级防身份中断**”（C2，只增不破）；③ **八组中最具工程操作性的“事实纠错 → 角色存储原子级联修复 + 单 commit UNDO”协议**（精确指定外键扫描字段与 `amended` 退投影）；④ 缓存友好的 `≤400t` 冻结角色卡 + `≤80t` 活情绪分层设计；⑤ 预注册强基线回退架构（情绪被证伪时经历里程碑层仍独立成立）。
- **3. 可靠证据**：`[E-Code 中强但有 4 处硬误判]` 准确核查 `schema.js:204`、DSH 部分事件名；但**实码证伪了 4 处关键集成声明**：Cordis 无 `ctx.lookup` 且 `dsh-memory` 零 `ctx.provide` 暴露（外部独立插件拿不到引擎与单守卫）、`inference-guard.js:85-87` 硬编码工具与标记正则不会自动保护新角色工具、`session/event` 永远不能检测用户缺席、`client.js` 为封闭 IIFE 无外部 Tab 插槽；另误以为 `isTrustedWrite` 强制校验 token 且未把 Codex 4 BLOCKER 列入前置门；`[E-Lit 强且诚实]` 清晰标注 CTEM 基线弱于本仓库；`[E-LayerA 零]` 0 代码、0 仿真。
- **4. 存在的问题**：① **前台工具调用与前缀缓存/延迟死结**：若按词法预过滤动态显隐 `character_observe` 工具 schema 会直接击穿 KV 缓存；若常驻注册则每轮付工具税且调用工具迫使 DSH 走二跳推理往返，倍增输入费用与延迟；② **缺乏结构性情境分域**：难过/担心 8h 半衰期 + 5 天心境慢核无分域隔离，全靠弱任务意图检测节流（I2），昨晚崩溃次日排障极易串味；③ **90 天人格均值回归隐性惩罚久别用户**：2–3 个月忙碌未深聊即令已获成长蒸发近半，违背沉默中性直觉；④ **输出侧 I3/I6 拦截不可落地**：DSH 无流式输出改写钩子，流式吐字后无法事后替换，词法 lint 亦无法准确识别中文隐晦虚构/操控；⑤ **P2 2 周裁决闸存在时间尺度错配假阴性**：以周 ≤2 次、单次 ≤0.05 的慢成长节奏，2 周内可能尚未触发可感知人格变化就被一票否决；⑥ 词法预过滤（感叹号/情绪词典）必漏中文平淡陈述的重大事件（如“我今天办完离职了。”）；⑦ 有序首匹配情绪表不支持混合情绪，检查器带“平静一下/冻结成长”调试钮易破沉浸感。
- **5. 不合理假设**：假设主模型共情对话时能顺滑填齐 9 个精细 appraisal 字段且不破坏流式；假设中文情绪词典/标点能召回重大人生转折；假设 2 周盲测足以裁决数月成长架构；假设双 Git 库不需跨库 outbox 对账。
- **6. 工程复杂度**：**中低（八组中落地节制感最佳之一）**（仅 2 新包 + 0 外部依赖 + 开关回滚；但因跨插件 `ctx.lookup` 误判与工具/流式矛盾，实际落地须改为同包 opt-in 或先 `ctx.provide` 并调整评估路径，周期 6–10 周）。
- **7. 可复用的设计**：零依赖无头 `character-core` + 薄宿主集成（改为共享单守卫）；冻结慢卡 + 极小动态情绪块分层预算思想；事实纠错 → 角色库原子级联标记与整体 UNDO 协议；弱模型降级（校验失败状态不变）；正典性原则与“只增不破防升级中断”；预注册去留裁决闸（须拆分情绪短测与成长长测周期）；SillyTavern V3 导出兼容思路。
- **8. 尚未验证的结论**：强记忆底座上有状态情绪相对 E0 的真实净收益（A1）；主模型调 `character_observe` 的二跳延迟、缓存命中率与中文评价准确率；7 维特质限幅与 90 天回归的实际体感；流式输出 I3/I6 拦截可行性；跨模型探针与主观连续性相关性。

---

### 1.6 Unit 6 · Step-5 / TraeCode（[../step5/](../step5/step5-REPORT.md)）

- **1. 核心主张**：围绕永久身份锚点 `character_id` 打造单一长期虚拟生命，以“创造者”为唯一强制起点（禁三选一模板，允许初始相遇/性格种子）；在隔离包 `@dsh-memory/brain-character` 中规划 **10 大逻辑服务模块**与 9 类核心实体，**严格要求先完成旧 S1/S2 安全修补（含 Codex 4 BLOCKER）再接入真实 DSH**；模型调用显式拆分为前置 `extract_and_appraise` + 后置 `generate_expression` 双任务；情绪采用三尺度（短期 12h / 中期 3d / 长期 45d）VAD + 情境概念；人格为稳定内核 + 4–6 维可塑层（单次 `±0.03`，≥2 经历，**累计偏移 `>0.20` 触发重大成长复核**）；7 维关系显式纳入**张力与未修复冲突**；换模型执行“身份握手”复述校验；UI 去仪表盘化采用自然语言表达。
- **2. 独特贡献**：① **Batch B 中最严谨的仓库源码行号与 Codex 终审 4 BLOCKER 审计**，坚决拒绝在漏水底座上直连真实 DSH；② **敏锐发现事件溯源体系隐藏暗礁——“规则版本升级重放导致角色性格突变（R18）”**，提出绑定 `rule_version`、冻结旧版、迁移审计与渐进重放；③ 在关系建模中显式引入**“张力（`tension`）与未修复冲突（`unresolved_conflicts`）”**；④ 提出累计偏移 `>0.20` 触发**重大成长用户复核**人机协同防漂移阀；⑤ 给出 7 条可执行真人试点熔断条件与去仪表盘自然语言 UI 哲学（主张角色学到“记忆需核对”而非矫情表演羞耻）。
- **3. 可靠证据**：`[E-Code 极强]` R01–R10 逐条精确定位源码行号及 Codex 4 BLOCKER / Round 3 C1/C2/C3 诚实边界（73.3% / 1/11 / 手写规则局限）；`[E-Lit 滞后]` 经典心理学文献偏多，**严重缺失 2025–2026 关键伴侣实证（CTEM / De Freitas *NHB* 2026 / HBS 操控六策略 / PHASE-Tree）且完全遗漏中国令第 21 号**；`[E-LayerA 零]` 0 代码、0 仿真（“小岚”仅抽象段落概要）。
- **4. 存在的问题**：① **高概念低规格**：情绪无白名单/强度/冲突消解公式，人格公式中 `observed_value/plasticity_d/evidence_weight` 全未定义，检索 7 因子无融合式，底层持久化在 Git/SQLite/JSONL 间彻底留白却提出事务+乐观锁+物理 tombstone；② **情绪公式数学自相矛盾**：声称日志纯重放，公式却混写递推态与事件累加 `E_short(t) = decay(E_short(t0)) + Σ impulse*decay(t-t_i)` 并隐含“日终”批处理；③ **遗忘 C3-3A 串味教训**：给出八组最长短期半衰期（**12 小时**）且**零工作情境隔离/任务防火墙**，次日排障必然串味；④ **同步前置双 LLM 调用拖垮延迟**：重要轮在回复前先串行调一次 LLM 提取评价再调一次生成回复，首字延迟翻倍；⑤ **人格门槛过低**：仅 ≥2 经历且无冷却/平衡检，温和系统偏差下不到 7 次互动即顶满 `0.20`；⑥ **跨模型“身份握手”陷入自陈幻觉**：让新模型复述 prompt 里的文字几乎零难度，与自身报告引用 S29“不可只看自陈”自相矛盾；⑦ 遗漏中国令第 21 号法规。
- **5. 不合理假设**：假设 `RulesAppraiser` 能无损筛除常规轮次（漏平淡重大转折）；假设用户可接受重要轮同步双 LLM 延迟；假设 10 模块企业架构 + 12–20 人 4 周临床式试点适配单人/小团队开源桌面项目；假设 `Expression Governor` 能在无流式改写钩子的 DSH 下实现禁止话术 = 0。
- **6. 工程复杂度**：**最高**（10 服务模块 + 9 交叉实体 + 乐观锁事务/迁移审计 + 强前置 S1/S2 大重构；真实周期 3–5 个月）。
- **7. 可复用的设计**：Codex 4 BLOCKER 作为真实 DSH 集成前置安全硬门；`rule_version` 冻结与规则升级迁移审计（R18）；关系“张力与未修复冲突”维；累计偏移 `0.20` 重大成长复核；去仪表盘自然语言 UI 呈现与试点熔断停止条件。
- **8. 尚未验证的结论**：全部 10 模块与时间/人格参数（`12h/3d/45d`、`0.03`、`0.20`）；`RulesAppraiser` 漏检率与双调用延迟；身份握手对多轮行为一致性的预测效度；纠错重算对叙事连续性的主观体验影响。

---

### 1.7 Unit 7 · Grok Bot / Moss（[../grok-bot/F-grok-bot.md](../grok-bot/F-grok-bot.md)）

- **1. 核心主张**：将 AI Brain 定义为“唯一角色的生命运行时 + 可纠错的共享记忆大脑”；物理拆开事实账本（Git Ledger 守住 `SCHEMA_VERSION=2` 不加 `affect`）与角色状态（`Character State Store` 旁挂 `extensions/character`）；仅针对 Companion 产品修正 DEC-06，采用 McAdams 三层人格 + **Russell 2D 情绪（valence × arousal，刻意舍弃 PAD Dominance 轴）**覆盖 Acute（30–90m）/ Mood（数日 EMA）/ Disposition（里程碑微调），每次变化绑 `cause_event_id`；通过 **`dissent_notes`** 与用户偏好并列注入对抗谄媚；优先交付可互动的角色+情绪垂直切片（M0–M2，可先独立 CLI/Web），大型检索重构 S1/S2 后置 M3。
- **2. 独特贡献**：① 清晰区分“记忆插件安全红线”与“伙伴运行时旁挂域”；② **主动舍弃 PAD Dominance 轴**，降低验证维度并消除其被误用为操控旋钮的隐患；③ 提出轻量结构化 **`dissent_notes`** 注入槽位对抗谄媚；④ 提供紧凑、高信息密度的 G1–G9 MVP 垂直切片清单与“先验证生命感、不阻塞在数月检索重构”的敏捷迭代思路。
- **3. 可靠证据**：`[E-Code 中]` 准确核查 `main@209bcca6`、`persona.js`、`limit=6` 饿死、Codex B-03、C3 对比与 P-7 边界，但**误判仓库中已存在 `extensions/character` 存储口与热路径零 Git 的 SQLite FTS 投影**（二者实码均为 0 实现）；`[E-Lit 中]` Russell (1980)、McAdams & Pals (2006)、Tulving (1972)、Sharma et al. (2023) 谄媚、ZifaMem、Replika 哀伤报道与 Laestadius (2024)；`[E-LayerA 零]` 诚实声明未调付费模型、未跑新实验、仅设计建议。
- **4. 存在的问题**：① **架构规格过薄（仅 344 行）**：缺 schema、并发锁、崩溃恢复与双库纠错一致协议；② **最核心的“事后维护执行者”悬空**：单轮流第 4 步“评价本轮→更新情绪→识别 episode→提案人格变更”全文未交代由谁执行（二次 LLM？同轮结构化？规则？），末尾 L316 自承无后台小模型时情节重要性评分无解；③ **缺反 ZifaMem 强基线对照**：口头辩护 ZifaMem 仅证伪“复杂潜变量状态机”，却在 H 节未设“纯结构化情绪历史”对照组即默认保留三尺度 EMA 状态机；④ **安全前置与路线自相矛盾**：L191 称 Codex 写门/PII/`/trace/switch` 不绕过，路线图却把 S2 写门拖到 M3、且未设计角色自主维护的防投毒门；⑤ **漏析派生私密污点**：私密事件改写非 private 的连续 Mood 标量会向远程模型侧漏；⑥ 关系卡仍保留未定义边界的单一标量 `familiarity`。
- **5. 不合理假设**：假设三尺度 Russell EMA 天然免疫 ZifaMem 零增益结论；假设单 `cause_event_id` 足以归因多事件叠加心境；假设无后台模型下事后评价与 L2 提案稳定抗注入；假设并列注入 `dissent_notes` 即可压制 RLHF 谄媚而不退化为刻意抬杠；假设叙事 chronicle 可手改且不引发下游事实矛盾。
- **6. 工程复杂度**：**表面低中、隐性中高**（表面设计克制简洁，但事后评价执行路径、双库一致性与私密派生污点全留在工程实现期爆发）。
- **7. 可复用的设计**：物理域隔离坚守 `SCHEMA_VERSION=2`；舍弃 Dominance 维度；`namespace=user/character/shared` + `epistemic` 简洁分层表；`dissent_notes` 独立观点注入槽位（需补证据与反例）；G1–G9 垂直切片验收表与“先薄切片、后重型检索”的顺序直觉（须补齐前置安全修补）。
- **8. 尚未验证的结论**：三尺度 Russell 情绪是否胜过纯结构化历史；无后台小模型下的事后评价稳定性；`dissent_notes` 真实反谄媚效果；Character Card 跨模型辨识度与 30 天+ L2 成长自然度。

---

### 1.8 Unit 8 · Tencent Hunyuan Hy（[../hunyuan-hy/Hunyuan-Hy-independent-REPORT.md](../hunyuan-hy/Hunyuan-Hy-independent-REPORT.md)）

- **1. 核心主张**：将角色建构为模型无关、事件溯源、可回放纠错的持续状态聚合 **LifeState**；LLM 仅做可替换解释器与提案者，**纯函数确定性 State Reducer** 管身份、时间、限幅、证据门、版本与撤销；**保留强基线 A1（结构化事件 + 情绪标签历史 + 人格，无递推心境）与预注册定量淘汰门**（A2 盲评未净胜 A1 ≥10pp 即删除递推心境）；采用**单模型 Turn Envelope**（一次调用吐 `speech` + 7 维 Scherer `appraisal` + `memory_candidates` + `reflection_candidate`，遵循“**对话失败开放、状态写入失败关闭**”）；四层人格（含 Fleeson Whole Trait Theory **条件性相处模式**）；三尺度情绪 + **独立长期 `Sentiment` 关联 + `reactivated_by` 防反刍上限**；三层无分数关系（明示契约 / 角色单方理解 / 共同历史，**拒绝全局 `relationship_score`**）；全链路**派生私密污点传播**与三种删除语义、备份血缘分岔 `lineage_id`。
- **2. 独特贡献**：① **全轮次最具科学严谨性的 A0/A1/A2/A3 消融与预注册淘汰门**：精准提炼 ZifaMem 区分的是“情绪信息历史”与“情绪动力学递推”，把含情绪标签历史的 A1 设为必须击败的强基线；② **分离长期情感关联 `Sentiment` 与当前 `Mood/Episode` + `reactivated_by` 防反刍自激上限**（“重要经历仍有意义 ≠ 几个月停留在同一种心情”）；③ **全链路派生敏感性（Taint）传播**（私密事件派生的情绪余波和原因同样携带污点，禁止向远程模型侧漏）+ **唯一角色备份分岔 `lineage_id` 治理** + 三种删除语义；④ **Whole Trait Theory 条件性相处模式**（“倾诉先倾听 / 排障直给方案”），从根上化解第三轮 C3 `S08` 场景冲突；⑤ 带 `counterevidence` 与修订史的反镜像/反抬杠 `Opinion` 模型；⑥ 最高水准且边界最诚实的文献综述（S01–S27，含 ANCHOR 2026、PersonaMem 2025、Prompting Against Persona Drift 2026、Phang 2025、De Freitas 2025/2026、Project Sue 等）。
- **3. 可靠证据**：`[E-Code 强]` 精准核查 `main@209bcca6` 全部关键文件（指出 `persona.js` 未接线、旧账本普通 `UPDATE` 无法还原旧正文、`research/brain-council` 零代码 diff）；`[E-Lit 极强]` 27 条主源全部标明证据类型与方法学局限（不把预印本、LLM 评委、2 天沙盒或个人项目当独立实证）；`[E-LayerA 零]` 诚实注明 0 真实 DSH、0 付费调用、0 新实验、数值全为待标定初值。
- **4. 存在的问题**：① **单模型 Turn Envelope 存在四大致命工程落地缺陷**：(a) JSON 包裹 `speech` **直接破坏 DSH 实时流式输出**（或需脆弱半截 JSON 解析）；(b) 状态在回复后才提交，**Turn $t$ 实际仍靠纯 LLM 上下文驱动**，确定性情绪状态机晚一轮才生效；(c) **与 DSH 现有 `memory_*` 4 工具调用循环直接冲突**（全文未解如何共存）；(d) 本地中小模型/弱模型输出复杂嵌套 JSON 会显著牺牲对话温度或高频降级失败；② **模块与基础设施过度膨胀（“先建大教堂”风险）**：规划 8 个新包 + 独立哈希链事件库 + 平行 SQLite 派生投影 + 6 段编译器，若第 4 阶段实测淘汰 A2/A3，工程沉没债极大；③ **跨模型 7 维浮点 Appraisal 不可通约**：换模型后不同 LLM 输出的浮点标度漂移，确定性 Reducer 仍会产出完全不同的情绪/人格曲线；④ **事件重放纠错存在“LLM 因果污染谬误”**：删掉错误事件 E5 重放公式，无法消除 E6–E20 已由 LLM 在看过 E5 后生成的评价载荷内的语义污染；⑤ 缺双库协调协议（如 §11.8 用户纠错在 Git Ledger 发生后如何原子触发 `Life Event Store` 联动）；⑥ 细微自相矛盾：明禁虚构离线生活，却在 §11.7 写“上次那个实验后来我还在想一个更省事的记法”。
- **5. 不合理假设**：假设 JSON Turn Envelope 可在 DSH 流式与工具循环中无损运行；假设不同模型输出的 7 维浮点 Appraisal 跨模型可通约；假设纯数学重放即可彻底清除撤回事件对下游 LLM 评价的因果污染；假设 §6.2 自主写入权限矩阵靠“真人轮+宿主校验”即可抵御 C2 粘贴 `<document>` 借壳投毒与 `TP11` 反讽；假设 ≥10pp 盲评优势在小样本人类评估中具有充足统计检验力。
- **6. 工程复杂度**：**高（完整架构）/ 中高（MVP 裁剪版）**（即便裁到 6 接口仍需平行建设一套完整事件溯源 + SQLite 投影 + Envelope 适配与 4 臂评测基础设施）。
- **7. 可复用的设计**：**A0–A3 强基线对照与预注册淘汰门（核心保留 A1 含情绪标签历史）**；`Sentiment` 与 `Mood` 分离 + `reactivated_by` 防反刍上限；**派生私密污点传播**；**Whole Trait Theory 条件性相处模式**；无全局分数的三层关系模型；带反例与修订史的 `Opinion` 对象；`chat fail-open / state fail-closed` 降级原则；三种删除语义与备份分岔 `lineage_id`。
- **8. 尚未验证的结论**：Turn Envelope 在真实 DSH/流式/工具环境下的稳定性与自然度；A2 相对 A1 的用户可感知净增量；慢人格避免自我叙事闭环的能力；异构模型浮点评价标度对齐性；自主维护误记与纠错负担。

---

## 二、跨研究 8×12 对比矩阵

| 对比维度 | Claude Opus 5.5 | DeepSeek V4.1 Flash | GPT-6.2 | MiniMax / Doubao Office | Doubao MainAgent | Step-5 | Grok Bot / Moss | Tencent Hunyuan Hy |
|---|---|---|---|---|---|---|---|---|
| **1. 产品定位** | 单一唯一数字生命（禁打卡/离线生活） | 有履历的唯一伙伴（传记章节） | 唯一身份角色连续性系统 | **强制独立产品**（连续性即产品，禁模式开关） | DSH 内 opt-in 插件（`companionEnabled` 可回助手） | 隔离包唯一虚拟生命（身份=锚+经历+变史） | 唯一角色生命运行时 + 共享记忆大脑 | 事件溯源单角色连续体（LifeState） |
| **2. 宿主集成** | 平行 `packages/character/` + DSH `ctx.llm`（误写 `/memory/*`） | 先 CLI/Web，阶段 3 接 `dsh-character`（误判共享守卫） | `packages/character-core` + 抽象 `Context Broker` | 独立 7 包 + `ai-brain-host` CLI（**误判 `MemoryLedger`/`policy`/`engine` 可免改复用**） | `character-core` + `ai-brain`（**误判 `ctx.lookup`/Tab 插槽**） | `@dsh-memory/brain-character`，**强制先修 S1/S2+Codex 再接 DSH** | `extensions/character` 旁挂（**误判已存在**），先 CLI/Web | 8 模块 `character-*` + `dsh-character` 适配 |
| **3. 情绪模型** | 纯函数 2D `VA` 实时叠加 + 混合标签；负向更快(`0.6×`)；无消解边 | 文档称投影/原型为可变寄存器；8 维 OCC（被 `kind` 架空）；冲突 `72h` > 正向 `36h` | 3D `(V/A/Agency)` 指数递推回归 + 长期反应倾向 + 回忆新评（无公式） | 纯函数投影；时刻层分域(`λ≤0.2`)但心境层未分域；强制 `τ_neg≤τ_pos` + E0 | 纯函数投影；OCC 12 类白名单（无愤怒）；负性 `8h` > 正性 `3h` + I2 任务防火墙 | 三尺度 `12h/3d/45d` VAD + 概念；递推与重放混写；**无任务隔离** | 2D Russell（**去 Dominance**）；Acute/Mood EMA/Disposition | 7 维 Scherer Appraisal + 3 尺度 + **独立 `Sentiment`** + `reactivated_by` 防反刍 |
| **4. 人格与防漂移** | TESSERA 双向 + `self_quote_seq` + 相处时钟 + 一生锚 `±0.35` + 外部校准集（原型有清空池棘轮/48%噪声失败） | 按 `kind` 计数巩固；**单向只升不降无锚**；配章节叙事 | 3 层 + 防重复计权 + **偏好指令≠成长**；无数学门槛与系统偏差对策 | Big Five + PHASE-Tree 五条件（16/6/30d/`RCI≥1.96`，含伪测量错误） | 7 维 `baseline+acquired`（`±0.25`）+ **90 天均值回归**（久别退化风险） | 核+可塑层（`±0.03`，仅 ≥2 经历过低）+ **偏移 `>0.20` 重大成长复核** | McAdams 3 层（L1 月/L2 周/L3 叙事）；缺防偏差数学规则 | 4 层含 **Whole Trait 条件相处模式** + 3 级迟滞成长；缺外部偏差校准 |
| **5. 关系模型** | 创造者起点；无模板；多维关系值 + 里程碑 | 创造者起点；事后关系叙事；原型 `trust=0/tension=1` 误升长期伙伴 | 创造者起点；无选择器；6 维连续坐标 | **彻底禁一切关系标签（含创建期）**；五维连续量（含现实支持） | 创造者默认，**允许创建期选初始框架** + 3 维 + 涌现描述符 | 禁三选一允许说明；7 维显含 **张力与未修复冲突** | 创造者起步；仍含未定边界的标量 `familiarity` | **无分数三层模型**（明示契约 / 单方理解不冒充用户 / 共同历史） |
| **6. 观点反谄媚** | 状态层 `newArgument` + `argStrength > conf`（原型靠布尔输入外包判别） | `challengeOpinion` 须理由，但主路径 `noteStanceEvidence` 零理由覆写+加置信 | 原则：新证据改、施压不改；无数学规则 | **预登记立场时间戳 + SRRP 指标**；但归因隐赖 LLM | `update_rule=new_evidence_only`（引 EIBench）；I3/I6 依赖无钩子输出拦截 | 结构化主张/证据/置信；原则抗施压 | **`dissent_notes`** 与用户偏好并列注入 | 带 `counterevidence` / `origin` / `history` 的 `Opinion` 认识论对象 |
| **7. 评估调用路径** | 段落结束（空闲 15m）调**固定版独立 Appraiser**（`ctx.llm` 1 次） | 主模型轮内调 `character_note_event`（**8 工具竞争/漏调丢史/跨模型漂移**） | 单次调用同时输出回复+评估（未闭环） | 单轮产出候选 + 声称“无 LLM”校验/接地/PE（实际隐赖 LLM） | 词法预过滤 + 主模型调 `character_observe`（**与 KV 缓存/二跳延迟死结**） | 重要轮**前置同步 `extract_and_appraise` + 后置生成**（TTFT 翻倍） | **悬空未定义**（L316 承认无小模型评分无解） | 单调用 **JSON Turn Envelope**（**伤流式/撞 4 工具/晚 1 轮生效**） |
| **8. 存储与撤回** | 独立 Git 文件 + 不可变 `amendments` 重放（1 层净、2 层留 7 处语义孤儿） | `journal.jsonl` + 缓存 + 可选 SQLite；原型**可变态致 6 路撤回污染** | 独立 `Character Ledger` + 投影 + CAS/幂等（存储选型悬置） | 独立 Git `.life-ledger/`（**误判复用 `MemoryLedger`**）；双库无对账 | 独立 Git 角色库 + **原子级联标 `amended` + 单 commit UNDO**；无跨库事务 | 抽象 9 实体库（Git/SQLite 未决）；提出 **`rule_version` 重放冻结（R18）** | 轻量可变侧存 `extensions/character` + append chronicle；缺双库一致 | 哈希链 `Life Event Store` + 平行 SQLite + `lineage_id` 分岔；重放含 LLM 因果污染盲区 |
| **9. DSH 注入预算** | 1.0–1.5k 含动态经历整块挂 `context`（**踩追加膨胀坑**） | **冻结 `section` 慢卡(350–450t) + `context` State Note(200–300t)**（误判 `section` 可冻结） | 抽象 10 字段 `Context Broker`，**无预算与挂点** | 冻结 1200 字（塞 8 块含高频变动项）+ 动态 800 字 | **会话冻结角色卡(≤400t) + 活情绪(≤80t)** + 200t 契约 | 抽象 `Context Builder`，未定具体硬预算与挂点 | 静态契约 + `context` 角色卡 + 独立召回修 `limit=6`；未定具体预算 | 6 段带版本 packet，未落 DSH `context` 追加机制 |
| **10. 跨模型连续性** | 同哈希包 + 固定 Appraiser + 声音样本 + 规则升级预览（原型适配器全为 `b=>b`） | `Dossier` + `state_hash` + **10 轮切换探针/回滚**（原型 `switchModel` 丢 `now`） | `CharacterContext` + 适配器 + 回归记录；缺腔调稳态 | 明确标为最大无解风险；强调外置状态 + 行为测量 | 外置账本 + 语义等价探针 + SillyTavern V3 导出 | **身份握手复述**（陷入自陈幻觉，与自身引用 S29 矛盾） | 模型无关 Character Card 字节注入；标文风/漂移分界无解 | 同 `LifeStateSnapshot` 干净会话恢复（未解跨模型浮点 Appraisal 漂移） |
| **11. 安全合规** | 禁沉默惩罚/操纵；S2 剥离；成年恋人标未解；漏 Codex BLOCKER 前置 | 明禁未成年/女儿恋爱线；`private` 零入模；漏 Codex 前置 | **完整前置 Codex 8 项安全门**；缺亲密/未成年法规 | **最全中外法规（中国令第 21 号 + EU AI Act）**；不建用户画像/不存 `user_emotion`；法务味过重 | 引令第 21 号但保留开关/初始框架；**漏 `inference-guard` 规则扩展**与 Codex 前置 | **最严前置 Codex 4 BLOCKER + S1/S2**；引美/澳监管但**漏中国令第 21 号** | 禁冷战勒索；但把 S2 写门推 M3 且漏派生私密污点 | **派生私密污点传播** + 3 种删除语义 + `fail-open/fail-closed`；漏 C2 粘贴投毒隔离 |
| **12. 实验证据** | **35 项离线原型（34/35，保留 `X4.2b FAIL`）**；0 真 LLM / 0 真人 | **10 项单元自检 + 9 条模拟**（多处 Bug/非确定性）；0 真 LLM / 0 真人 | **0 原型 / 0 实验**（全 `E-Design`） | **0 原型 / 0 实验**（手写剧本含算术矛盾） | **0 原型 / 0 实验**（提出预注册 A1 裁决闸） | **0 原型 / 0 实验**（提出试点熔断门） | **0 原型 / 0 实验** | **0 原型 / 0 实验**（最强 **A0–A3 预注册消融协议**） |

---

## 三、真实共识 vs 被夸大的“伪共识” vs 核心实质冲突清单

### 3.1 站得住脚的真实高置信共识（可直接作为最终基线）

以下 **7 项共识**不仅获 8 组独立收敛，更经仓库实码、第三轮反方审查与外部实证（De Freitas *NHB* 2026 / HBS WP 26-005 / L2 / L6 / L14）交叉支撑：

1. **双域物理隔离，绝不破生产 L1 基线**：冻结现有 `provider-git-ledger`（`SCHEMA_VERSION = 2`）、`memory-engine` 4 工具契约与 `host/persona.js`（只读用户偏好视图，永不入 prompt、绝不改造成角色人格）；新建独立角色域管理身份、经历、情绪、人格、观点与关系，跨库按 ID 只读引用。
2. **单一唯一身份 + 创造者不可变起点 + 诚实非人**：单用户单角色、永久不可变 `character_id`；用户是唯一不可变的诞生创造者；绝不宣称主观意识或人类真实感受，**绝不虚构离线生活**，将安全底线留在架构与机制层而非日常法务口癖。
3. **模型提议、确定性宿主裁决、状态外置**：拒绝 Letta 式让模型直接覆写 persona 文本或每轮自由编造心情；LLM 负责理解、表达与提出结构化候选，确定性内核负责权限、校验、衰减/门控、限幅、版本与撤销；角色身份与历史绝不依赖任何供应商私有聊天记录。
4. **对第三轮 DEC-06 的边界重划（而非否认其安全遗产）**：第三轮拒绝持久情绪基于“个人记忆插件 V1”范围与单侧手写规则脚本（C3A），不能直接锁死第四轮虚拟生命产品；但情绪连续性必须放在独立角色域并接受与**强基线 A1（结构化经历 + 情绪标签历史）**的受控盲测检验，失败即裁剪。
5. **结构性反操纵与零沉默惩罚**：严禁冷战、沉默惩罚、内疚诱导、嫉妒操控、抛弃威胁、排他依恋（六类操控禁令）；用户不交流仅推进时间衰减，绝不产生负向评价、不扣关系分、不惩罚兴趣/人格。
6. **状态层反谄媚 + 认识论分离**：观点必须结构化（主张、理由、证据、置信度、反例、历史），无新证据的社会施压不得翻转立场；严格区分用户事实、模型推断（绝不静默升格为已确认用户事实）与角色主观解释。
7. **MVP 零后台推送、零夜间重写、零重型检索前置**：继承 L2（LLM 周期重写退化）与第三轮 C3B（8h 心跳 78 次骚扰）教训，MVP 仅做会话内 Pull-first 轻拉取，不做定时心跳、不做向量库/图谱/语音/3D，不阻塞在数月记忆检索重构上。

### 3.2 被夸大或掩盖深层工程矛盾的“伪共识”（必须揭穿）

表面上各组都在说同样的关键词，但实码与原型审计证明以下 **6 条所谓“共识”实为掩盖核心冲突的空壳**：

1. **伪共识①：“零额外模型单轮完成回复 + 情绪/经历提取”**：Grok 留白、GPT-6.2/Hunyuan 提单调用 JSON Envelope（实测破坏 DSH 流式吐字、与 `memory_*` 4 工具循环冲突、情绪晚一轮生效）、DeepSeek/Doubao MainAgent 提主模型轮内调工具（引发 8 工具竞争、KV 缓存击穿或二跳延迟与漏调丢史）、Step-5 与 GPT-6.2 整合报告 §5.3 实为同步前置二次调模型（TTFT 与费用翻倍）——**八组实际上均未解决流式聊天下的上游语义提取路径**！
2. **伪共识②：“全部共识采用事件溯源 + 撤回即精确恢复干净状态”**：其一，Grok 实为可变侧存，DeepSeek 原型实为可变寄存器；其二，即便真正实现纯函数事件溯源，**撤回早期事件 E5 后重放只能清零第一层确定性数值，无法清除 E6–E20 中由 LLM 在看过 E5 后生成的评价与叙事载荷（Claude 实测残留 7 处语义孤儿污染）**；其三，现有 `MemoryLedger.apply()` 在 Windows 上耗时 **962 ms（16 次 `git.exe`）**，把每轮角色事件直接塞进 Git Ledger 在物理上不可行。
3. **伪共识③：“三时间尺度情绪 + 确定性计算即可跨模型一致”**：各家情绪维度从 2D Russell、3D V/A/Agency、7 维 Scherer Appraisal 到 8 维 OCC 截然不同；更致命的是，**只要输入是不同供应商 LLM 输出的无锚点连续浮点数，确定性公式就会变成“换模型即漂移的放大器”**；且八组几乎都未统一解决“工作紧急排障 vs 昨夜崩溃倾诉”的跨日串味与消解事件主因滞留。
4. **伪共识④：“宿主校验真实用户轮即可安全自主维护角色状态”**：第三轮 R2/C2 已证明，即便来自**真实用户轮**，粘贴 `<document>`、报错日志、引号台词、第三人称转述与无标记反讽（`TP11`）仍可击穿弱校验；若角色侧自动提取不先剥离外部污染文本，Sleeper Poisoning 会借正常聊天污染角色经历、情绪与人格。
5. **伪共识⑤：“代码级输出安全闸门确保禁止话术 = 0、防虚构 = 0”**：MiniMax / Doubao MainAgent / Step-5 均宣称确定性输出拦截改写，但实码核查 `dsh-memory/index.js` 证实 **DSH 无流式回复改写钩子**，在流式直出架构下该防线纯属纸面构想。
6. **伪共识⑥：“双账本物理分离、按 ID 引用即可干净协同”**：八组均提双库分离，却无人闭合“用户事实账本发生 `RETRACT/UNDO/UPDATE` 后，角色库自然语言摘要与衍生经历的跨库同步标脏、对账水位与单写者锁”；同时实码证实 `dsh-memory` 零 `ctx.provide` 暴露，独立外部插件无法直接共享 `inference-guard` 与 `turnContextRegistry`。

### 3.3 核心实质冲突清单（与最终架构裁决 `ADR-01 ~ ADR-12` 映射）

| # | 实质性架构 / 产品冲突 | 典型阵营对立 | 最终架构裁决方向（对齐总裁决 #12） |
|---|---|---|---|
| **1** | **产品独立分离 vs DSH 内开关** | MiniMax（强制独立防合规传染） vs Doubao MainAgent（DSH 内 `companionEnabled` 开关） | **ADR-01 合规分层**：个人本机自用版走 DSH 共享单守卫 opt-in 模块；若面向公众发布（中国令第 21 号 / EU AI Act），则物理拆分为独立产品并补全强合规项（列为 Owner 决策）。 |
| **2** | **诞生期初始关系与性格设定** | MiniMax（零标签 + 宽先验采样） vs Doubao MainAgent（可选初始框架 + 滑杆） vs Step-5/Grok（禁三选一模板、许轻量说明） | **ADR-01**：锁定“创造者”为唯一不可变诞生起点，同时允许用户可选设定轻量初始关系说明与初始性格倾向作为可变起点（严禁永久 RPG 锁死模板及未成年人/恋爱剥削预设）。 |
| **3** | **上游语义提取与评估路径** | Claude（空闲 15m 独立 Appraiser） vs DeepSeek/Doubao（轮内工具） vs GPT-6.2/Hunyuan（单调用 JSON Envelope） vs Step-5（同步前置双调） | **ADR-05 后置异步结构化提取**：`turn/end` 触发（仅跳过极短纯寒暄，不靠感叹号漏掉平淡重大中文陈述），走串行队列 + `ctx.llm.stream` 提取**离散锚定分档评价（`-2..+2`）**，`chat fail-open / state fail-closed`，可选每 N 轮批处理控成本；主对话零前置延迟、零伤流式、零新增前台工具。 |
| **4** | **存储架构选型** | Claude/MiniMax/Doubao（独立 Git 库） vs Hunyuan（哈希链 + 平行 SQLite） vs Grok（可变侧存） | **ADR-03 混合存储 S3**：Windows 实测证伪每轮同步 Git（962ms）；采用 **append-only 哈希链 `journal.jsonl`（`RepoLock` + 幂等键 + 尾部残行截断）+ 周期 `atomicWrite` 快照 + 低频粗粒度 Git/Dossier 检查点**；超 5k 条再按需挂可丢弃 `node:sqlite` FTS5 派生索引。 |
| **5** | **情绪模型、衰减方向与防串味** | Claude（2D 连续叠加，负更快 `0.6×`） vs DeepSeek（冲突 `72h` 更慢） vs MiniMax（时刻分域漏心境、`τ_neg≤τ_pos`） vs Doubao（无分域靠 I2） vs Step-5（`12h` 无隔离） vs Hunyuan（`Sentiment` 分离 + A1 淘汰门） | **ADR-06**：事件驱动**离散活跃情绪槽（≤3 支持混合）+ 显式因果消解边 `resolves` + 独立长期 `Sentiment` + `reactivated_by` 防反刍（≤0.1）+ 连续平滑基线 + 时刻/心境双层情境分域衰减**；**严格恢复 Hunyuan A1 强基线与预注册淘汰门**。 |
| **6** | **人格防漂移与时间时钟** | Claude（经历数时钟 + 一生锚 + 外部校准） vs DeepSeek（单向棘轮） vs Doubao（90 天均值回归） vs MiniMax（高门槛 RCI） vs Step-5（`>0.20` 复核） | **ADR-07 实质经历双时钟 + 两层抗偏**：仅 `sig≥0.4` 实质事件推进入格/兴趣时钟，核心热爱带下限 `floor≥0.35`；内部层用 `self_quote_seq` + 归一化平均效应量 `meanEffect≥0.25` + 非清空双侧窗口 + 一生锚 `±0.30` + `stepCap≤monthlyCap=0.03` + `0.20` 复核 + 偏好/成长分离；外部层对每个 `(appraiser_model, prompt_version)` 强制跑 20–30 条黄金中性校准集去偏。 |
| **7** | **撤销/纠错语义与两层污染** | Claude（`amendments` 精确数学消除） vs DeepSeek（追加“我记错了” + 死字段 `contested`） vs Doubao（外键 `amended` 单 commit UNDO） | **ADR-04 分层纠错 + 血缘 DAG**：对话误解走 `correction_episode`（保留“我记错了”）；幻觉/注入/硬撤回走不可变 `amendment(retract)` + 重放清零 1 层状态 + 沿 `depends_on` 血缘图标脏下游 `stale_dependency` 隔离出注入（清零 2 层语义孤儿）；`facts[]` 废弃临时 `M#` 改持久化 `memory_id`，L1 撤回经 `l1-sync.json` 水位同步标脏并在落后时 fail-closed。 |
| **8** | **DSH 挂点与上下文硬预算** | Claude（1.0–1.5k 动态整块挂 `context`） vs DeepSeek（冻结 `section` + `context`） vs Doubao（冻结卡 `≤400t` + 活情绪 `≤80t`） | **ADR-09 DSH 真实三段硬顶 `≤880t`**：`systemPrompt.section`（全局静态 E0 `≤180t`）+ `systemPrompt.context #1`（会话冻结 `character-card ≤420t`）+ `systemPrompt.context #2`（窄动态 `character-state-note ≤280t`，含全库无黑洞去重补位与 `lex>0` 硬阈值），出站前复核隐私/路由/撤回版本。 |
| **9** | **Codex 安全债务前置 vs 独立快跑** | Step-5 / GPT-6.2（先修 Codex BLOCKER 再接 DSH） vs Grok / Doubao MainAgent（并行不阻塞，S2 后置） | **ADR-11 分流**：无头 `character-core` 离线开发可并行，但**接入真实 DSH 前必须先修 Codex B-03/B-04/H-05/B-02、`inference-guard.js:85` 新标记注册与 `limit=6` 饿死**，绝不把 S1 FTS5 大重构当阻塞项，也绝不把高危安全修补往后拖。 |

---

## 四、实证核查专栏：代码事实误判与原型复现缺陷

### 4.1 八组研究（及整合报告）对本仓库真实代码的 8 类事实误判

经对 `packages/{memory-engine,provider-git-ledger,l0-conversation,dsh-memory}` 逐行源码审计与 Windows 本机只读实测（Node `v24.14.1` / Git `2.48.1.windows.1`），查实以下 **8 类高影响误判**：

| # | 误判来源 | 报告声称 / 隐含前提 | 仓库实码与本机实测真相（文件与行号） | 架构纠正 |
|---|---|---|---|---|
| **1** | **MiniMax** (`03-ARCHITECTURE:477-536`, `:125`) | 宣称“一行不改复用” `MemoryLedger` 注入自定义 schema、复用 `policy.js` 放宽类型、复用 `engine.js` 5 个函数与 `turn-context.authorization()`，并将 `auto-memory/correction-detect/entity-match` 当现役模块。 | `ledger.js:38-40,421` 硬编码导入 `./schema.js` 不可注入；`policy.js:17-20,48-62` 冻结白名单不可放宽；`engine.js:81-162` 5 函数与 `turn-context.js:60` 均**未导出**；`host/` 下有 **7 个模块为 0 生产调用的孤儿死代码**。 | 仅组合复用 `atomic-file.js`、`lock.js`、`security.js` 等已导出原语，绝不直接实例化 `MemoryLedger` 存角色事件。 |
| **2** | **Doubao MainAgent** (`doubao-ARCHITECTURE:297,328-332`, `§10/§12.1`) | 宣称独立插件经 `ctx.lookup` 共享 `dsh-memory` 引擎与守卫、用 `session/event` 检缺席、在 `client.js` 插 Tab、复用已存在冻结卡，且新角色工具自动受 `inference-guard` 保护。 | Cordis 无 `ctx.lookup`，`dsh-memory/index.js` **零 `ctx.provide` 暴露**；双建 `inferenceGuard` 会双重包裹 `ctx.llm` 并割裂污染表；`inference-guard.js:85-87` 正则硬编码旧标记与旧工具名；`session/event` 缺席时永不触发；`client.js` 为封闭 IIFE；冻结卡（Phase 2.2）**零实现**。 | 同包 opt-in 共享单守卫，或先在 `dsh-memory` 经 `ctx.provide('dshMemoryHost', ...)` 暴露共享服务并扩展 `inference-guard` 标记。 |
| **3** | **DeepSeek** (`ARCHITECTURE:439,468-475`) | 宣称现网已有 `256–320t` 核心卡、外部插件可直接共享守卫、`systemPrompt.section` 可按会话冻结。 | 现网 `injection.js` / `retrieval.js` 为 **800 字符（非 token）、上限 6 条** 的每轮线性扫描；`systemPrompt.section`（`index.js:544`）仅全局静态串，会话级动态文本必须走同步 `systemPrompt.context`。 | 角色冻结慢卡改落到 `systemPrompt.context #1`（会话内字节稳定防重复追加），全局静态 E0 放 `section`。 |
| **4** | **Grok** (`F-grok-bot.md:169-170,195`) | 宣称直接经 `extensions/character` 存储，底层复用“热路径零 Git 的 SQLite FTS 投影”。 | `extensions/<ns>` 为 Phase 4.3 未建构想（零代码）；`ProjectionIndex`（SQLite FTS5）仅被遗留 Mnemon `adapter.js` 与测试引用，**`memory-engine` 与 `dsh-memory` 零引用**。 | 角色层自建独立目录与零 Git 热路径存储，不依赖不存在的现成投影。 |
| **5** | **Claude** (`01-RESEARCH:73`, `03-ARCHITECTURE:56,275-279`) | 误写路由为 `/memory/*`；假定存在 `schedule/proactive` 源枚举；拟按 Git Ledger 模式每条经历提交 Git 并空闲调 `ctx.llm`。 | 真实路由为 `/api/dsh-memory/*`（`http-app.js:30`）；DSH 无 `session/end`、无 `schedule/proactive` 源、`ctx.llm` 仅有 `stream()` 且须显式传 `provider/model`。 | 改用 `turn/end` 触发与流式聚合器；角色日志改用 `journal.jsonl`（热写 `<10ms`），告别每轮同步 Git。 |
| **6** | **MiniMax / Doubao / Step-5**（3 组共犯） | 宣称实现代码级确定性输出侧拦截改写（`safety/`、I3/I6 改写、`Expression Governor`）。 | `dsh-memory/index.js` 仅有输入/工具/出站请求前钩子，**DSH 无流式回复内容改写中间件**。 | 安全靠上游状态不变量 + 表达契约 + 事后审计修正，绝不虚构不存在的流式拦截器。 |
| **7** | **GPT-6.2 整合报告** (`INTEGRATED-RESEARCH-SYNTHESIS:199-205`) | §5.3 单轮数据流将“模型提候选 → 校验入账 → 投影新情绪 → 编译上下文”置于“Provider 生成回复”之前。 | 在 DSH 单主模型流式链路中，该流程必然导致**每轮 2 次串行 LLM 调用**，直接推翻零额外前置延迟与成本控制前提。 | 推翻 §5.3，采用 `turn/end` 后置异步提取（ADR-05）。 |
| **8** | **全员 8 组共同盲区** | 均未察觉本机 Windows Git 延迟墙与现网真实债务。 | **本机实测**：`MemoryLedger.apply(ADD)` 耗时 **962ms（16 次 `git.exe`）**、`listMemories(10)` 628ms（`O(N)`）、`receiptsAt(10)` 1,617ms（`O(3N)`，5k 条将达 ~15 分钟）、`GET /state` 触发 `O(N*V)` git 风暴；5 个知识 SPI 全未接线（`knowledge_search` 恒返 `[]`）；`http-app.js` 服务端已有 `/undo` 与 `/receipts`，但 `client.js` 未接且保留旧 Phase 3/4 队列；`provider-git-ledger` `adapter.test.js:80` 因缺 Mnemon devDep 失败（81/82）且 `npm test` 在 Node 24 崩溃；`/trace/switch` 已有 `isTrustedWrite` 围栏但缺 `x-dsh-memory-token`/JSON/严格布尔校验、`turn-context.js` 显式旧轮仍可授权、`runtime-store`/`settings` 缺 Windows `rename` 重试。 | 角色存储彻底绕开 `MemoryLedger.apply` 热写；集成前按 ADR-11 清理安全/并发底债。 |

### 4.2 Claude 与 DeepSeek 原型沙箱复现暴露的循环验证与隐藏缺陷

隔离沙箱只读复现（Node `v24.14.1`，原仓库零改动）彻底暴露了两套原型的真实成色——**绝不能将“34/35 PASS”或“10/10 PASS”当作工程就绪背书**：

1. **复现一致性与伪确定性**：
   - **Claude** 固定种子下 34/35 与归档非计时项 100% 一致（5,000 条回放本机 63.4ms），但 **100-seed 蒙特卡洛下 `X4.1` 对称噪声失败率高达 `48/100`**（均值 `0.046`、p90 `0.060`），原报告 PASS 仅因选中 `seed=7`；`X4.2d` 的 `delta90=0` 仅是 7% 尾部巧合，且 `<=0.1` 是 `3 × 0.03 = 0.09` 的**代数恒等式**（哪怕 100/0 纯偏差也永不失败）。
   - **DeepSeek** `simulate-xiaoman.mjs` 实为**非确定性**（6 处 `randomUUID()` + 墙钟 `new Date()` 致每次 `state_hash` 均变）；`switchModel(c, m, now)` 丢弃 `now` 返回“第 0 天”（脚本绕过读取掩盖了自家 Bug）。
2. **典型循环论证 / 自测自过**：
   - Claude `X1.2` 四个模型适配器全是恒等函数 `b => b`（测 `hash(x)===hash(x)`）；`X5.1–5.3` 用硬编码布尔 `newArgument: false` 偷换了 LLM 评估判别难题；`X2.6` 缺席负面拦截省略可选 `cause_kind` 一招即绕过。
   - DeepSeek `Test 10` 删掉 `model` 字段后改 `model` 断言哈希不变；`Test 6` 刻意在巩固后撤回低显著性闲聊以掩盖级联污染；`Test 8` 避开了 `noteStanceEvidence()` 零理由覆写立场还加置信 `+0.1` 的主路径后门。
3. **Claude `X4.2b`（65/35 偏差漂移 0.15）的精确数学根因与两层分水岭**：
   - 尽管期望一致性 `0.65 < 0.75`，但窗宽 `W=41` 方差大（`σ ≈ 0.086`，`0.75` 仅高出 `+1.16σ`）× 全年 365 次多重停时检验 + 触发即清空证据池形成单向布朗棘轮 + 无归一化总和漏洞（40 条微弱闲聊噪声等效 4 条强事件），导致 100/100 种子全部漂移（均值 `0.151`）。
   - **关键新发现**：沙箱预实验证明，`X4.2b` 混杂了**可修工程漏洞**与**信息论不可辨识极限**——加入“事件显著性准入 + 归一化单条平均效应量门控（`meanEffect >= 0.25`）”可在完整保留小满真实成长的同时，将原弱 65/35 偏差（`U(0,0.4)`）从 `0.166` 压至 **`0.000`**（而弹性 OU 锚会直接杀死小满真实成长）；但当强偏差（`U(0,0.8)`）叠加时仍漏过 `0.087`，此时统计上不可辨识，**唯一数学解法是外部黄金校准集去偏（ADR-07）**。
4. **影响架构裁决的四大隐蔽重 Bug**：
   - **检索黑洞（Claude）与零相关噪声（DeepSeek）**：Claude `core` 取 `sig>=0.7` Top-6、`relevant` 滤 `sig<0.7`，致第 7+ 条核心记忆（含小满原剧本 `ep-014/018`）永久消失；DeepSeek `recall()` 零词法命中仍强返 3 条无关记忆。
   - **兴趣衰减反伤活跃用户（Claude）**：按总经历数半衰期 30 轮衰减，90 条日常闲聊即把全部后天热爱抹成“淡了”。
   - **两层撤回污染分水岭**：DeepSeek 原地可变态导致灾难性 **6 路状态全残留**；Claude 纯事件重放虽清零第 1 层数值，但撤回 `ep-013` 后仍在第 120 天状态包残留 **7 处语义孤儿引用**——直接确立了 **ADR-04 因果血缘 DAG `depends_on` 标脏隔离**的必要性。
   - **Windows 存储基准直接定音**：1,000 事件实测 JSONL 追加 `0.118ms` / 重放 `17.6ms` / 原子快照 `2.60ms` vs Windows `git commit` 中位 `177ms`（`MemoryLedger.apply` 全链 `962ms`），直接确立 **ADR-03 混合存储 S3**。

---

## 五、第三轮 `council/` 硬结论与跨轮迁移边界

依据 [DECISIONS.md](../../council/DECISIONS.md)、[FINAL-PLAN.md](../../council/FINAL-PLAN.md)、[Codex 独立终审](../../council/reviews/codex-final-audit.md)、[R1–R4 反方审查](../../council/reviews/R1-context-recall.md) 及 [Round 3 实验汇总](../../council/experiments/round3/SUMMARY.md)，明确划定第三轮遗产的继承与重划边界。

### 5.1 必须 100% 强制继承的硬结论（绝不可因产品转型绕过）

1. **Codex 终审揭示的 `main@209bcca6` 现网安全与一致性红线**：
   - **B-03（BLOCKER）**：`turn-context.js:141-195` 显式传入已结束旧轮号仍授 `['save']`（被旧单测 `slice-1-3-guards.test.mjs:393` 固化），且破坏性写未绑定目标；叠加 C2 实测 `turn-context.js:13,46` 漏剥 `润色/看看/读一下`、单引号/书名号/句中冒号放行 **3/13** 粘贴投毒。
   - **B-04（BLOCKER）**：`queries.js:58` 的 `isEffectivelyPrivate` 已扫 `content` 支持的 PII，但额外 SPI PII 过滤漏检 **`row.path`** 及中国大陆手机号/身份证以外的广义 PII（`detectPII` 仅覆大陆手机/身份证，必须诚实声明窄口径）；**`inference-guard.js:85` 仅识别旧标记，新角色上下文包不注册标记即逃逸 `local-only`**。
   - **H-05（HIGH）**：`index.js:214-241` 的 `/trace/switch` 虽已有 `isTrustedWrite` 回环围栏，但缺 `x-dsh-memory-token`、JSON 媒体类型与严格布尔值校验。
   - **B-02 / H-04 / H-07（BLOCKER/HIGH）**：进程内锁与跨进程撤回可见性边界（须诚实声明单进程写者边界 P-7）；冻结上下文必须冻结“候选身份+版本”且每次出站复核 TTL/抑制/切区/路由；Windows 下 `runtime-store`/`settings` 补齐 `rename` 重试，绝不删活 SQLite 库（防 `EBUSY` 与 outbox 竞态复活已忘记忆）。
   - **C1 实码发现**：`retrieval.js:18-19` 独立默认上限为 8，而生产 `injection.js:19-20,240-243` 传入 `limit=6` 且让置顶/核心条目与动态召回共用配额，导致核心 ≥6 条时动态召回被彻底饿死。
2. **规则门控自动推断直写用户 L1 事实被证伪（R2 + C2）**：G3 被 R2 7/7 击穿（C2 放行 10/13 投毒、9/12 遗忘误触），C-3 关键词正则误杀 6/6 合法技术约束，加固 W3 仍在 OOD 无标记反讽 `TP11` 漏放 1/11；且实码中 `engine.js:686` 从不产出 `agent-inference`、`retrieval.js:353` 未屏蔽 `hypothesis`。因此**关于用户的推断严禁静默升格为已确认 L1 事实**。
3. **后台/闲时自动 LLM 重写巩固被双重否决（L2 + R2 + DEC-08）**：`arXiv:2605.12978` 证伪周期重写退化；非真人轮（`schedule/proactive/goal-continuation`）严禁写 L1（L14-④）；维持默认 `active-model`（默认 `local-only` 锁死云端模型）+ 全路径 `local-only` 硬守卫；明确告知逻辑 `RETRACT` ≠ 物理擦除、已发会话上下文不可撤回。
4. **L6 反谄媚 + L14 主动性四不变量 + Codex M-02 方法论警钟**：L6（第三轮 0/4 覆盖）与 L14 四条（仅吐正文扣冷却、附绝对时刻与闭合标签、禁唤醒冷置/归档会话、非真人轮禁写 L1）全员必守；**Codex M-02 明确警告：手写规则脚本的 0 违规（C3A）与字符估算 token（C1）均不代表真实 LLM 表现或生产计费**。

### 5.2 不可教条照搬至第四轮虚拟角色产品的第三轮结论

| 第三轮决策 | 不可照搬原因 | 第四轮重划口径 |
|---|---|---|
| **DEC-06：全面禁止持久情绪与 `affect`** | 针对记忆助手 V1 范围，且 C3A 为手写规则对抗带沉默惩罚的稻草人 PAD。 | 保留 L1 `SCHEMA_VERSION=2` 零 `affect`；角色情绪迁入独立角色域，由 **A1 强基线（含结构化情绪历史）真模型/真人盲测**裁决去留（ADR-06）。 |
| **DEC-09：拒绝一切角色/人格/成长模块** | 旧定位为克制个人记忆插件。 | 第四轮转型为单一长期养成虚拟伙伴，角色运行时成为一等主体验。 |
| **DEC-03：仅注入 ≤256–320t `tier=core` 用户事实卡** | 虚拟角色需注入身份、条件相处模式、观点、三层关系与动态情绪/经历。 | 改为 DSH 真实三段硬顶 `≤880t`（ADR-09），保留硬预算、出站复核与隔离动态池原则。 |
| **DEC-04：纯显式指令写入，禁止一切自动维护** | 不可能让用户每轮指令“请记住你现在很开心”。 | **按主体拆分**：用户事实 L1 坚守显式/防投毒红线；角色主观状态允许受控后置自主维护（剥离粘贴污染 + 离散校验 + 轻量回执 + 一键撤销）。 |
| **DEC-02：`as_of` 缩窄为仅 `evolution` 有效窗** | 系旧 `ledger.js` 原地覆写 `UPDATE` 的历史债妥协。 | 新建角色 `journal.jsonl` 从第一天起严格追加版本，绝不覆写历史正文。 |
| **FINAL-PLAN 排期：先做数月 S1 FTS5 v2 大重构** | 第四轮首要风险是“角色连续性与成长是否成立”，非 5k 条用户记忆检索。 | 先交付无头角色内核与极薄垂直切片验证核心假设，FTS5 v2 大重构后置；但**前置 S0 安全硬门（B-03/B-04/H-05/`limit=6`/`inference-guard`）不可后置**。 |
| **DEC-08：极简前台隐藏全部状态解释面板** | 养成伙伴的核心体验包含回顾成长与心情因果。 | 坚持**不做逐条审批队列**，但以去仪表盘化的侧栏/抽屉式“生命档案与因果检查器”自然呈现。 |

---

## 六、对 GPT-6.2 初步整合意见的独立批判性审计

对照精读 [INTEGRATED-RESEARCH-SYNTHESIS.md](../integration/INTEGRATED-RESEARCH-SYNTHESIS.md)（346 行）、[ANTIGRAVITY-HANDOFF.md](../integration/ANTIGRAVITY-HANDOFF.md)（208 行）与 [GPT-6.2-independent-research.md](../gpt-6.2/GPT-6.2-independent-research.md)（1,208 行），发现 **9 项必须纠正或推翻的严重偏差、自相矛盾与盲点**：

| # | 审计类别 | 问题事实与精确位置 | 为什么不可采信 / 后果 | 本轮最终修正立场（对齐 #12） |
|---|---|---|---|---|
| **1** | **致命自相矛盾** | **`SYNTHESIS` §5.3（L199–205）单轮数据流隐含每轮 2 次串行 LLM 调用**：步骤 2 调模型提 episode/appraisal → 校验入账 → 投影新情绪 → 编译上下文 → 步骤 7 再调 Provider 生成回复。 | 与 GPT-6.2 自身独立报告 L737 单调用前提冲突，在 DSH 真实链路下导致 TTFT 与 token 费用翻倍，且完全回避了 1-call Envelope 伤流式/撞 4 工具的头号运行时分歧。 | **推翻 §5.3**，改采 `turn/end` **后置异步结构化提取**（ADR-05），保流式、零前置延迟、零新工具。 |
| **2** | **自我提案偏向** | **无来源归属矩阵，将自身架构与多维关系坐标包装成“八组共识”**：`SYNTHESIS` §5.1（9 模块，L172–182）与 §4.4 多维关系数值（L166）高度同构于 GPT-6.2 自身 §8.3/§6.2，却把 Grok 的非 ES 方案轻描淡写为“表面分歧”，并悄然丢弃了 Hunyuan 更优的无分数三层关系与 Whole Trait 条件相处模式。 | 隐去分歧来源导致审查者无法识别私货；9 模块拆分过重，保留隐形关系坐标存在复辟数值好感度的风险。 | **精简为 5 个高内聚组件**（ADR-02/04），全面吸收 Hunyuan 无分数三层关系 + Step-5 张力/未修复冲突 + 条件相处模式（ADR-07/08）。 |
| **3** | **科学纪律降级** | **暗中削弱 Hunyuan A1 强基线并抽空预注册淘汰门**：Hunyuan L829 的 A1 是“共同事件 + **情绪标签历史** + 人格（无递推心境）”配 ≥10pp 量化淘汰门；`SYNTHESIS` L135/L287 与 `HANDOFF` L118 将其降级为仅“结构化共同经历”（**抽掉情绪历史**），阈值虚化为“无稳定净收益时简化”。 | 抽掉情绪历史让情绪投影组轻松打赢弱对照组，彻底绕开 ZifaMem 核心检验，且无硬门易无限期保留无效复杂度。 | **严格恢复 Hunyuan A1 强基线**（含结构化情绪标签历史）与预注册量化淘汰门（ADR-06/12）。 |
| **4** | **高危安全遗漏** | **丢弃第三轮 Codex 全部 BLOCKER/HIGH 与 `inference-guard` 扩展**：GPT-6.2 自身报告 L256 明确把 Codex 8 项缺陷列为前置安全门，但 `HANDOFF` L60 竟将 `council/` 一笔带过为历史轮次，在全篇需求与验收门（L167–182）中**零提及 B-03/B-04（含 `path` PII 与 `inference-guard.js:85` 新标记注册）/H-05（`/trace/switch` 缺 token/JSON/布尔校验）/`injection.js` 传 `limit=6` 饿死**。 | 直接按交接书接入 DSH 会带着过期轮写权、SPI `path` PII 漏检、`local-only` 逃逸与动态召回饿死等现网漏洞上线。 | **设为 DSH 集成硬性前置安全门 S0**（ADR-11），无头开发可并行但接线前必全修。 |
| **5** | **高危隐私遗漏** | **漏掉“派生私密污点传播（Derived Taint）”与 PII 窄口径**：`SYNTHESIS` L278、`HANDOFF` L179 仅禁原始 `private` 数据出站。 | 私密事件一旦改变非 private 的 Mood/原因摘要，就会向云端模型侧漏隐私主题；未声明 `detectPII` 仅覆大陆手机号/身份证会误导用户安全预期。 | **补齐全链路派生私密污点传播**（零字节侧漏云端）并诚实声明 PII 探测范围（ADR-11）。 |
| **6** | **防投毒与评估盲点** | **漏掉角色写入的粘贴输入污染剥离与跨模型浮点校准**：`SYNTHESIS` L154 仅验“来自真实用户轮”；L47/L309 承认 Claude X4.2b 迎合偏差却无落地机制，也未处理异构 LLM 裸浮点 Appraisal 标度漂移。 | 粘贴 `<document>`/报错/引号可借真人轮向角色库注入 Sleeper 毒经历；换模型导致浮点评价尺度漂移直接破坏跨模型连续性。 | 入口接入强化版 S2 粘贴剥离；用**带锚点离散分档评价（`-2..+2`）**替代裸浮点，并强制外部黄金中性校准集与域偏移评测（ADR-05/07）。 |
| **7** | **重放谬误与双库缺口** | **“单条错误经历撤回后所有派生状态精确重算”过于乐观且无双库协议**（`SYNTHESIS` L274、`HANDOFF` L175）。 | 忽视 LLM 因果污染（Claude 实测留 7 处语义孤儿）；未定义 L1 Git Ledger 纠错/撤回如何联动角色库失效，也未定 `Character Journal` 磁盘选型与锁协议。 | 诚实区隔两层撤回语义，引入 **因果血缘 DAG `depends_on` 标脏隔离** + 基于持久 `memory_id` 的 `l1-sync.json` 水位对账 + S3 混合存储（ADR-03/04）。 |
| **8** | **遗漏 4 项高价值护栏** | 丢失了 Hunyuan/Step-5/Claude/DeepSeek 的四项低成本高收益机制：`Sentiment` 与 `Mood` 分离 + `reactivated_by` 防反刍上限、`rule_version` 重放冻结（R18）、`chat fail-open / state fail-closed` 降级契约、备份分岔 `lineage_id` 与 DSH 三段硬预算（防 `context` 追加膨胀）。 | 遗漏任一项都会在长期运行中触发情绪自激循环、规则升级性格突变、解析失败炸聊、唯一角色被备份克隆或 DSH token 爆炸。 | 全部纳入 `04-TECHNICAL-ARCHITECTURE.md` 与 `05-DATA-MODEL-AND-MECHANISMS.md` 强制规范（ADR-03/05/06/09）。 |
| **9** | **范围膨胀与越权直冲** | **`ANTIGRAVITY-HANDOFF.md`（L17、L135–162）越权跳过交叉审查与用户审批，压入 9 模块 / 10 项全栈 MVP / 13 项强门并指令“不要只交计划直接实施”**。 | 既违背自身 L202“不合并成庞大系统”的警告，又打破第三轮确立的重大产品/成本/隐私决策交 Owner 拍板的治理铁律。 | **全面推翻旧交接书**：先以本轮独立综合 + Phase 2 Layer A 6 组隔离实测验证核心机制，再将精简决策清单交 Owner 拍板后推进最小垂直切片。 |

---

## 七、整合裁决总账：对八组研究的“吸收 / 修正 / 否决”速查表

| 研究单元 | 最终核心吸收 | 修正后采纳 | 明确否决 |
|---|---|---|---|
| **Claude Opus 5.5** | 纯函数事件溯源、`amendments` 覆盖层与 diff 预览、外部黄金校准集、`self_quote_seq`、规则升级双版预览、混合情绪标签 | 双时钟升级为“仅 `sig≥0.4` 实质经历推进 + 核心热爱下限”；修复清空池棘轮与检索黑洞 | 单块 1.0–1.5k 动态包挂 `context`（追加膨胀）；空闲 15m 触发与每条同步 Git 提交；`MonthlyCap < StepCap` |
| **DeepSeek V4.1 Flash** | 慢卡冻结 + 窄动态分层预算思路、传记章节（Chapter）、`facts[]/interpretation` 分离与“我记错了”、10 轮跨模型切换探针、`≤0.1` 反反刍上限 | 冻结慢卡改落 DSH 真实 `context #1`（非 `section`）；与 Claude 硬撤回按错因分层融合 | 可变寄存器（6 路撤回污染）；主模型轮内 8 工具写 8 维 OCC；单向只升不降人格；冲突 `72h` 拖尾；离线看书台词 |
| **OpenAI GPT-6.2** | Codex 终审 8 项安全门前置意识、“用户偏好指令 ≠ 自然成长”、防重复召回计权、五级认识论、18 项对抗场景与幂等/单 Writer 纪律 | 三臂实验升级为核心三臂 `A0 / A1 / A2`（含情绪历史 A1）+ M4 第二周期可选慢人格臂 `A3` 预注册协议；11 模块压缩为 5 组件 | 11 模块过度切分；无映射公式的 3D `Agency` 递推；单调用双输出未闭环；**全面推翻其整合版 §5.3 双调与旧交接书** |
| **MiniMax / Doubao Office** | 双侧评估指标 `V_reg+V_cont`、中国令第 21 号/EU AI Act 硬约束（不建用户画像/不存 `user_emotion`/闭合退出）、权限二分、兴趣 `origin` 防密码记忆、预登记立场+SRRP、诚实自省 `open_loop` | 合规边界按“个人自用 vs 公众发布”分层；保留时刻+心境双层分域隔离 | 7 包重架构与误判复用 `MemoryLedger`/`policy`；`n=5` 伪心理测量与无定义 RCI；强制 `τ_neg≤τ_pos`；无钩子流式输出拦截；冷峻法务客服口癖 |
| **Doubao MainAgent** | 零依赖无头 `character-core`、冻结慢卡+极小动态情绪分层、事实纠错原子级联标脏与单 commit UNDO、CTEM/Sentipolis/EIBench 实证、正典性原则、Schema 只增不破 | 改为共享单守卫集成（弃 `ctx.lookup`）；P2 裁决闸拆分情绪短测与成长长测 | 主模型轮内调工具（缓存/二跳死结）；90 天人格均值回归（伤久别）；词法标点预过滤；无钩子 I3/I6 流式改写；调试器式“平静一下”按钮 |
| **Step-5 / TraeCode** | Codex 4 BLOCKER 严审与前置闸门、**`rule_version` 冻结防重放突变（R18）**、关系“张力与未修复冲突”、偏移 `>0.20` 重大成长复核、去仪表盘自然语言 UI、试点熔断门 | 补齐中国令第 21 号合规与工作情境分域隔离 | 10 模块高概念低规格；同步前置双 LLM 调用；`12h` 无隔离半衰期；≥2 经历过低人格门槛；自陈式“身份握手” |
| **Grok Bot / Moss** | 物理隔离守住 `SCHEMA_VERSION=2`、**舍弃 PAD Dominance 轴**、简洁命名空间/认识论表、`dissent_notes` 注入槽位、先垂直切片后重型检索顺序 | 为 `dissent_notes` 补足证据/反例/修订史；把 Codex 安全门从 M3 提前至 DSH 接线前 S0 | 事后维护执行者留白；无 A1 强对照默认上三尺度 EMA；未定义标量 `familiarity`；漏派生私密污点 |
| **Tencent Hunyuan Hy** | **强基线对照与预注册淘汰门（落为本方案核心三臂 `A0 / A1 / A2` + M4 第二周期可选慢人格臂 `A3`，核心 A1 含情绪标签历史）**、`Sentiment` 与 `Mood` 分离 + `reactivated_by` 防反刍、**派生私密污点传播**、**Whole Trait 条件相处模式**、无分数三层关系、带反例 `Opinion`、`chat fail-open / state fail-closed`、3 种删除语义与 `lineage_id` 分岔 | 8 包+平行 SQLite 精简为 S3 混合存储；7 维浮点 Appraisal 改为离散锚定分档 | 单调用 JSON Turn Envelope（伤流式/撞 4 工具/晚 1 轮生效）；纯日志重放可清零下游 LLM 污染的过度乐观 |

---

> **关联最终交付文档**（同目录 `docs/research/ai-brain-independent/antigravity-final/`）：
> 综合裁决后的详细产品体验见 `03-PRODUCT-PLAN.md`；工程架构与 DSH 实码集成见 `04-TECHNICAL-ARCHITECTURE.md`；精确 Schema、数学转移与不变量见 `05-DATA-MODEL-AND-MECHANISMS.md`；Phase 2 六组隔离 Layer A 对照实验见 `experiments/`。
