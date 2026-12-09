# AI Brain M2.2-R2：成熟 Agent 产品机制借鉴

- 日期：2026-12-09
- 研究整理：ChatGPT（GPT-6.2）
- 审查基线：`b425b4825202b05deaa59a1ffe905db90e279d6a`，Draft PR #16
- 状态：研究建议，尚未实施；不是架构裁决、产品验收或权限授权。
- 方法：公开官方资料与当前项目源码对照。没有实测这些商业产品的内部实现，不使用泄漏的系统提示词或非公开资料。

## 1. 核心判断

AI Brain 的目标是维护单个长期发展的模拟角色，而非单纯的用户信息检索工具。现有 S3 CharacterCore 是权威状态源；L0 是对话证据层；宿主适配器负责真实交互与出站边界。借鉴成熟产品应集中在这三个层的协作，不另建角色内核、记忆数据库或与宿主脱节的沙盒。

当前 R2 已有基于真实宿主完成事件的字面经历写入、显式 fixture 评价、来源依赖、评价意图持久化和基础日记投影；真实 DSH RC.5 的新验收脚本尚未执行，真实云模型评价尚未授权。最新 Linux CI 有一项失败，Windows 无失败且有一个平台跳过。[CI 原始记录](https://github.com/xfastres/deepseek-memory/actions/runs/48255974428)。这些事实不能被产品研究代替。

## 2. 产品事实与可吸收机制

| 产品 | 官方资料可支持的机制 | AI Brain 建议 | 不直接照搬 |
| --- | --- | --- | --- |
| ChatGPT | Dreaming 后台整理历史记忆；记忆随时间变化；摘要可供用户查看、修正和控制后续使用 [1][2] | 基于已有 S3 证据周期性反思，识别矛盾、时效性和过时事实；输出可解释的成长候选与记忆来源 | 不把用户偏好自动当作角色人格；不把摘要当作权威真相；不把停止使用等同于物理删除 |
| Claude Code | 会话上下文管理与自动压缩；自动记忆与会话区分；Hooks 提供生命周期扩展入口 [3][4] | 明确完成、评价、压缩、撤回、恢复、关闭等节点，建立有界任务状态机，固定不可丢失的角色契约与来源引用 | 不复制编码 Agent 的全部工作流；不依赖模型遵守压缩指令来保证隐私 |
| Meta Muse（个人 Agent） | 可查看和编辑记忆、Soul、Identity；活动日志记录操作与权限；实时状态提示 [5][6][7] | 身份、用户信息、情绪、兴趣、关系与人格变化分层；将既有事件日志投影为活动时间线，提供重要变化的解释及可撤回入口 | 商业产品内部实现未公开；不能据此断言其人格算法或真实情绪；不直接将 Markdown 作为第二权威库 |
| Hermes Agent（Nous Research） | 持久记忆与用户资料、历史会话搜索分开；提示词装配区分稳定和易变部分，考虑缓存与临时上下文 [8][9] | 每次出站重新编译当前有效角色状态；区分长期状态、当前轮动态投影、按需召回；可追踪来源及上下文版本 | 不将会话级记忆快照永久冻结；缓存命中不能优先于撤回正确性；不直接引入其记忆存储或全套 Agent 框架 |

这些是架构与交互层面的启发，不是对四款产品能力、隐私保证或内部算法的全面评估。

## 3. 当前架构中的落点

| 领域 | 现有入口 | 建议 |
| --- | --- | --- |
| 角色状态 | `packages/character-core/src/index.js`；S3 identity/journal/project | 保留单一权威源；评价结果先作为可验证候选，不由一次对话固化人格 |
| 后台评价 | `queueCompleted` / `drainHostEvaluations` / extraction cursor | 增加认领、租约、超时、失败分类、有界重试、隔离和 L0 重放；不复制一套队列 |
| 宿主生命周期 | `packages/dsh-memory/host/character-host-adapter.js` | 明确任务启动、关闭、重启、禁用和撤回行为；回调仅触发，不替代持久恢复协议 |
| 出站上下文 | 现有 context compiler、inference guard、宿主发送路径 | 动态编译，跟踪来源与修订版本；历史派生片段必须在实际发送路径检测和移除，无法可靠清理时阻断并提供新会话恢复路径 |
| 角色活动 | S3 事件、评价 cursor、日记投影、host-experience CLI | 先提供只读、按工作区隔离的可解释时间线与任务状态，后续再决定 UI 和通知 |
| 日记 | 现有按日 seal 与 diary projection | 反思只基于当日已验证、可见事件；明确事件与角色主观解读；撤回后重新投影；无证据时不虚构活动 |

### 3.1 建议的生命周期

```mermaid
flowchart TD
  A[真实宿主完成对话] --> B[L0 已验证证据]
  B --> C[S3 owner episode + durable evaluation intent]
  C --> D[认领和有界评价]
  D --> E[候选校验与来源复核]
  E --> F[S3 幂等提交]
  F --> G[角色状态与日记投影]
  G --> H[按轮编译上下文]
  H --> I[最终出站守卫]
  I --> J[授权模型或隔离接收器]
  D --> K[分类失败与恢复]
  K --> D
  L[撤回/更正] --> E
  L --> G
  L --> I
```

此图是建议目标，不表示全部节点已实现。评价可能异步，不要求当前轮阻塞等待。

## 4. 实施优先级与可验证验收

### A：先完成 R2 修复（优先）

- A1：重现 Linux `linux-loopback-lifecycle.test.js` 的 `secret or PII detected`。分类字段和检测类别，使用合成数据定位；若结构化 ID 误报，只在确证的可信字段/生成路径做最小修复；不要放宽自然语言隐私检测。验证随机标识符边界及真实格式合成 PII 拦截。当前根因尚未证实。
- A2：处理暖会话历史的派生角色上下文撤回。建立实际 HTTP 全消息范围的来源标识或安全清理路径；标记须区分原始用户消息、模型输出与生成的角色注入。证明撤回标记不再由派生注入出站，无关标记仍存在；不能只检查最新 context。
- A3：完善评价生命周期。复用既有 cursor，评估跨进程执行认领和租约、调用超时/取消、分类有界重试、终态隔离；即使外部调用已开始也不得在撤回后提交派生事件。测试崩溃恢复、重复启动、超时和关闭。
- A4：处理 intent 已写但 owner episode 未提交的崩溃窗口。从可信 L0 重放恢复，不让 cursor 单独创造经历；不能恢复时明确标记并安全终止，保留诊断。
- A5：在真实 DSH RC.5 隔离环境运行已有 `scripts/ai-brain-m2-1-host-acceptance.mjs` 的 `--growth` 路径，保留全部原有安全断言与原始脱敏 HTTP 证据；跑 Linux/Windows 完整回归。没有真实宿主就如实列为未验收，不能用 mock 通过代替。

### B：R2 之后的体验增量（建议，不自动授权）

| 建议 | 借鉴 | 最小验收 |
| --- | --- | --- |
| 周期性反思与成长候选 | ChatGPT Dreaming | 多条相互支持的经历才产生可解释候选；冲突、过时、撤回证据能使候选失效；没有一次对话强制改写人格 |
| 上下文生命周期契约 | Claude Code / Hermes | 同一角色跨会话、压缩和重启保持身份；动态情绪与撤回立即反映到下一次可控出站；遵守现有 token 预算 |
| 角色活动时间线 | Muse | 只显示真实已提交事件和真实任务状态；用户可查看来源、时间及变化理由；工作区隔离，不公开敏感内容 |
| 角色反思日记 | ChatGPT / Muse（项目自主设计） | 重复 seal 幂等；跨日与冷启动一致；区分事实和模拟主观感受；撤回后不再显示已撤回派生内容 |
| 分层召回与状态解释 | Hermes | 角色契约、当前情绪、长期兴趣、相关经历和用户信息可分辨；与当前话题无关的内容不会全量上传 |
| 真实模型语义评价 | 项目自主设计 | 单独授权后，以合成对话验证结构化经历、情绪变化、长期成长候选与拒绝非法候选；成本、模型、数据、网络、重试边界预先确定 |

### C：明确延后

多角色体系、自由外网自主行动、新的向量数据库、全量用户画像注入、生产模型默认开启、复杂独立调度平台、S0-5。不能把产品调研转化为默认的权限扩大或重构理由。

## 5. 用户可感知的目标

在一次真实对话中形成有依据的经历；下一次对话可以感知与经历相关的情绪、兴趣和关系变化；多次经历才可能形成较稳定的成长候选。换会话、重启、切换模型不应创建新身份。日记与活动时间线解释角色状态为何改变，用户可以纠正或撤回，且后续派生上下文同步失效。

所有情绪、主观反思和人格演化均为系统模拟。角色不得把未经验证的活动描述为真实完成，不应诱导用户形成排他或依赖性关系。

## 6. 执行边界

本研究提交仅新增文档。维持既有授权：生产 M2 默认关闭；不实施 S0-5；不读取真实个人资料、日常会话或凭据；不发起真实云模型调用；不扩大网络和成本权限。任何新增不可逆或权限边界变化需单独批准。P2 体验增量不应成为无期限合并阻塞，但实际出站隐私问题和失败回归必须明确处理。此文档不是新的实施授权。

## 7. 公开参考资料

核对日期：2026-12-09。官方文档可能更新；以下链接是机制依据，不是对其内部实现的证明。

1. OpenAI, [Dreaming: Better memory for a more helpful ChatGPT](https://openai.com/index/chatgpt-memory-dreaming/).
2. OpenAI Help Center, [Memory in ChatGPT](https://help.openai.com/en/articles/8590148-memory-in-chatgpt).
3. Anthropic, [How Claude Code works](https://code.claude.com/docs/en/how-claude-code-works).
4. Anthropic, [Settings files and precedence](https://code.claude.com/docs/en/settings).
5. Meta Help Center, [How to manage your Muse data](https://www.meta.com/help/superintelligence/2225571704857152/).
6. Meta Help Center, [How Muse works with your guidance and approval](https://www.meta.com/gu-in/help/superintelligence/1385290430137537/).
7. Meta Help Center, [How Muse handles your privacy, safety and security](https://www.meta.com/help/superintelligence/1047255454427887/).
8. Nous Research, [Hermes Agent — 持久化记忆](https://hermes-agent.nousresearch.com/docs/zh-Hans/user-guide/features/memory).
9. Nous Research, [Hermes Agent — Prompt Assembly](https://hermes-agent.nousresearch.com/docs/developer-guide/prompt-assembly).
