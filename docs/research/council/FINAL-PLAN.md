# AI Brain 最终实施方案（FINAL-PLAN · 经 Codex 终审一轮修订，待用户 4b 批准）

> **文档状态**：**已完成本地 Codex MCP 只读独立终审（`reviews/codex-final-audit.md`：`CHANGES_REQUIRED`）并完成 1 轮关键修订；处于 `READY_FOR_USER_4B_APPROVAL`，未经用户按 `PROMPTS.md` 4b 批准前，严禁修改任何生产代码**
> **总协调**：E（Antigravity / Gemini 4 Neon） | **日期**：2026-12-06
> **唯一生产源码基线 SHA**：`main` `209bcca621746496ca49baa60f6fe5a2b417063e`
> **独立提案冻结快照 SHA**：`ecdc4dadfb94598a5f767c0f8b7771d4100b2724`（标签 `council-r3-proposals-freeze`）
> **上游依据**：`reports/{A,B,C,D}-*.md`、`reviews/legacy-evidence.md`、`reviews/R1..R4-*.md`、`reviews/codex-final-audit.md`、`experiments/PROTOCOL.md`、`experiments/round3/SUMMARY.md`、`DECISIONS.md`。

---

## 1. 目标与明确非目标

### 1.1 目标（可在真实 DSH 中逐切片验证）
在既有 Slice 1.1–1.3 安全底座之上，以最小、可逆、可单测的工程增量，交付一个**记得准、改得掉、跨模型不断片、不泄密、有克制伙伴感与守诺提醒**的本地个人 AI 大脑：
1. **高速、可恢复、零侧信道的本地检索投影**：用版本化 SQLite FTS5 v2 替换热路径线性扫描，修复中文混合自然句召回、核心卡与动态召回池互抢 `limit=6` 饿死缺陷，及 `queries.js:58` SPI `content/path` PII 过滤缺口，保持热路径 Git 子进程 = 0 与 `SCHEMA_VERSION = 2` 零破版。
2. **严谨的双时态与纠错链语义**：支持显式 `SUPERSEDE(evolution)` 有效窗回溯（`as_of`）与沿 `superseded_by_id` 链表逐跳鉴权的纠错现行对照（`include_superseded`），绝不因粗槽 `slot_key` 误杀并行约束，绝不经历史句柄引入可写入口或存在性侧信道。
3. **无过期漏洞的显式写门与注入卫生**：封堵 `turn-context.js` 已结束显式轮号仍可授权、粘贴/引号/任务词漏剥与 `/trace/switch` 脱离写令牌等安全缺口；在真实 `memory_write` 入口保护 `UPDATE`/`MERGE` 免遭部分作用域整槽覆盖；读时采用转义 XML 数据围栏与可信核验日期/来源标。
4. **跨模型连续性、无状态伙伴表达与守诺提醒**：基于唯一权威 Git Ledger + 设置，以“冻结候选身份+版本、出站前复核 TTL/抑制/切区/路由”的极薄核心卡与无状态静态表达契约（含 L6 反谄媚、诚实非人、禁冷落依恋、正向示例）承接跨模型连续性；首版以零后台、仅真实人类开场触发的临期 `open_loop` 轻卡片起步，定时推送待真机核验 DSH `packages/schedule` 与进程强杀恢复后再上。

### 1.2 明确非目标（不进入首版 V1）
- **不做**持久连续情绪状态机（BHAR / PAD / `affect` 字段）与僵硬的 `work/companion` 双模式开关；
- **不做**后台第二模型、闲时自动 LLM 巩固重写、周期性心跳问候或未授权对外自动发送；
- **不做**重型知识图谱/PPR、ACT-R/FSRS 闭式衰减、新增 `retrieval_cues` 破版 schema 或强制下载本地向量权重；
- **不做**自动默认放开无确认的自然推断直写 L1（C2 实测确定性门控在 OOD 无标记反讽仍录得 1/11 放行）；
- **不做**普通原地 `UPDATE` 改写前正文的完整事务历史回溯（S1 `as_of` 显式限定为 `SUPERSEDE(evolution)` 有效窗，见 P-7）；
- **不做**同 `dataDir` 多进程并发写入保障（S1 明确限定单进程写者 + `covered_head` 核验回退，见 P-7）；
- **不做**前台审批队列/异议工单、自我生活日记、语音 TTS、IM/直播多渠道接入。

---

## 2. 当前真实源码基线与已核实缺口（`main@209bcca6`）

| 源码文件 | 核实事实与缺口（含 Codex 终审定位） | 对应切片与修复 |
|---|---|---|
| `packages/provider-git-ledger/src/schema.js` | `SCHEMA_VERSION = 2` 含完整双时态与链表字段；无独立 `due_at` 字段（`valid_to` 为可见性截止）；`agent-inference` 强制 `type='hypothesis'` | **保持 `SCHEMA_VERSION = 2` 零破版**；P1 仅扫描未过期临期 `valid_to` |
| `packages/provider-git-ledger/src/projection.js` & `adapter.js` & `git.js` | `projection.js` 为 v1 `trigram` 缺 8 列，对版本不符直接抛错（`adapter.js:46-57` 直接打开 `projection.sqlite`）；`rebuild()` 在活库 `DELETE` 后无条件 ack 全部 outbox，且逐条调用未固定 HEAD 的 `git log -1`（`git.js:207-209`） | **S1**：独立版本化 `catalog.sqlite` + `index-v2-<gen>.sqlite`（不撞旧 `projection.sqlite`），固定 `head` 批量 Git 树与 provenance 读取，仅 ack `covered_head` 祖先提交 |
| `packages/memory-engine/src/queries.js` & `tools.js` & `engine.js` | `searchMemories` 为线性扫且写死仅查 `active`；`queries.js:58` SPI 额外 PII 检查漏掉 `row.content` 与 `row.path`；`searchKnowledge` 全无 SPI 时静默返 `{ok:true,results:[]}`；`tools.js:80-103` 缺 `boolean` 校验；`engine.js` `#epoch`/锁属进程内，私有新增推进可观察 epoch 会破 `engine-adversarial.test.js:845` | **S1**：补齐 `row.content`/`row.path` PII 过滤；只读接入 v2 投影（校验 `engineHead === covered_head` 否则退回同步 `#records`）；私有新增/重复**不**推可观察 epoch；`as_of` 限定 `evolution`、`include_superseded` 逐跳鉴权+只读历史摘要+隐尾同形；`tools.js` 补 `boolean`；`knowledge_search` 仅在全部请求源均无 SPI 时返 `KNOWLEDGE_UNAVAILABLE` |
| `packages/dsh-memory/host/turn-context.js` & `slice-1-3-guards.test.mjs:393` | 仅隐式轮号验 `inFlightTurn`，显式旧轮号仍授 `['save']`（被旧单测 `:393` 固化）；`chineseTask` 漏 `润色/看看/读一下`，单引号/书名号/句中冒号粘贴放行 3/13 投毒；`assertReasonKind` 与无 `reason_kind` 的 `UPDATE`/`MERGE` 可绕过部分作用域保护 | **S2**：显式/隐式轮号统一活跃校验（有意更新 `:393` 断言）+ 破坏性写目标绑定；修补粘贴/引号/任务词 + 收窄遗忘；真实 `memory_write` 入口按效果保护 `UPDATE`/`MERGE` |
| `packages/dsh-memory/host/retrieval.js` & `injection.js` & `index.js` & `inference-guard.js` | `selectMemories` 让 `core` 与动态召回共用 `limit=6`（核心 ≥6 条即饿死动态召回）；无日期/XML 围栏；`index.js:214-241` `/trace/switch` 脱离写令牌与 JSON 门；`inference-guard.js:85` 需覆盖新增卡片/提醒挂点 | **S2**：冻结核心卡候选身份+版本（出站前重核 TTL/抑制/切区/路由），与动态召回池物理分离，协同现有约束池，保护核心卡句柄防 512 LRU 驱逐；XML 转义围栏 + 可信日期/来源标；`/trace/switch` 接入统一写门与显式布尔校验；所有模型可见输出统一走 `inference-guard` |

---

## 3. 总体架构、数据流与核心契约

```text
[DSH Host / 真实人类轮次]
   │
   ├─ 写路径（仅当前活跃真人轮 source.kind === 'user'，显式/隐式轮号统一存活校验）
   │    turn-context.js (粘贴/引号/任务词剥离 + 收窄遗忘 + 活跃轮与目标绑定)
   │      └─► memory-engine (4 工具不变 · UPDATE/MERGE 部分作用域保护 · CAS 句柄 · Secret 拒收 · PII→private)
   │             ├─► Git Ledger 原子提交（单进程写者 + RepoLock）
   │             ├─► 仅对可见变更/降权推进可观察 visibility_epoch（private ADD/NOOP 保持零侧信道等价）
   │             └─► 简短回执 + 一键 UNDO（零审批队列）
   │
   ├─ 派生索引路径（单进程写者 · 热路径 Git 子进程 = 0 · 独立 v2 目录不破坏旧 projection.sqlite）
   │    Git Ledger outbox ─► ProjectionCatalog (catalog.sqlite + index-v2-<gen>.sqlite)
   │      • FTS5 v2: unicode61 仅双字预分词（无 c1_* 单字列）+ 专名 IDF 下界
   │      • SQL `COALESCE(sensitivity,'normal') != 'private'` + 读时 `isEffectivelyPrivate`/`scanSecrets` 双守卫
   │      • 固定 HEAD 批量树与 provenance 重建新代 → 追平提交 → 事务切 catalog 指针 → 仅 ack 祖先 outbox → 旧读者排空后延迟回收
   │      • 查询前置校验 `engineHead === catalog.covered_head` 与 `visibility_epoch`；若无法证明新鲜则自动退回同步 `#records` 或 fail-closed
   │
   └─ 读与表达路径（全部统一经 `inference-guard` 出站守卫与 `local-only` 阻断）
        1) 静态系统段 `systemPrompt.section`
           • 现有工具策略 + 无状态表达契约（诚实非人、禁冷落/依恋、L6 反谄媚、正向对话示例；无 affect）
        2) 会话冻结极薄核心卡（默认 `systemPrompt.context`，仅 `tier==='core'`，硬预算 ≤256–320t，含现有常驻约束池预算统筹）
           • 冻结“候选身份 + 版本”；每次出站前仍复核 TTL、objection 抑制、workspaceId、inferencePolicy 与模型路由
           • 仅输入与授权均稳定时保持字节不变；遗忘卡内项立即留无正文墓碑
        3) 独立动态召回池（排除卡内 ID，独立 `limit ≤ 4`，避免 `limit=6` 饿死；无命中返空串）
           • 经属性/正文转义的 `<recalled_memories role="data-only">` + `[YYYY-MM]` 核验日期 + 可信来源标
        4) 会话开场临期轻卡片（S3 P1：仅真实人类开场触发，只读扫描未来 48h 未过期 active `open_loop`，0 额外 LLM）
        5) 纯本地白名单表情包渲染（S3 可选：走表达/UI 渲染通道，不破坏内核 4 工具契约，每轮 ≤1、带 `alt`、零外链、可关闭）
```

### 核心接口与语义契约（向后兼容 `SCHEMA_VERSION = 2`）
1. **`memory_search`（S1 增量参数）**：
   - 新增可选 `as_of?: string`（ISO-8601）与 `include_superseded?: boolean`（同步在 `tools.js:80-103` 补齐 `boolean` 校验分支）；不传时 100% 维持现网默认响应格式与严格 `limit`。
   - **`as_of` 语义（B-01）**：严格限定为**显式 `SUPERSEDE(evolution)` 有效窗 `[valid_from, valid_to)` 查询**（自动排除 `correction`、`retracted` 与当前 `private`/失权记录；与同步 `#records` 回退路径返回完全一致的结果；不承诺普通原地 `UPDATE` 的旧正文还原）。
   - **`include_superseded: true` 语义（H-01）**：命中 `resolution_kind === 'correction'` 旧项时，沿 `superseded_by_id` 链逐跳重验 `owner / workspace / scope / type / isValidAt / isEffectivelyPrivate`（含环/最大跳数保护与严格总 `limit`）；若链尾已撤回、过期、跨区或为 `private`，统一返回同形“无现行对照”（零存在性侧信道）；**所有历史/非 active 项不签发可写 `M#` 句柄**（仅返回不可用于 `memory_write` 的只读摘要或版本信息）。
2. **`knowledge_search`（S1 可用性矩阵，M-01）**：
   - 保持单源可用（`source='both'` 但仅配置了 `historySearch` 或仅配置了 `docsSearch` 时照常返回已配置源结果，保护 `phase1-acceptance-gate.test.mjs:341-346`）；**仅当本次请求所需全部源均未配置 SPI 时**，返回 `{ ok: false, code: 'KNOWLEDGE_UNAVAILABLE' }`（按有意行为变更附单测矩阵）。
3. **自动 PII 边界声明（B-04）**：明确承诺 `detectPII` 自动探测范围限定为规则已支持的中国大陆手机号与 ISO 7064 校验身份证号（覆盖 `content / tags / entities / slot_key / scope / text / summary / path`）；其他类型个人隐私依赖用户或工具显式标注 `sensitivity: 'private'`。

---

## 4. 依赖切片、硬性验收门与回滚方案

| 切片 | 交付内容 | 前置依赖 | 硬性自动化验收门（真代码入口，非纯模拟） | 回滚方案 |
|---|---|---|---|---|
| **Slice S1**（首个低风险切片） | **版本化 SQLite FTS5 v2 投影（独立 v2 目录 + 批量固定 HEAD 重建 + 单进程 `covered_head` 一致性）+ 缩窄版双时态与纠错链查询 + `queries.js` `content/path` PII 修补 + `tools.js` boolean 校验 + `knowledge_search` 无 SPI 报错** | 既有 Slice 1.1–1.3 + 用户 4b 批准 | 既有全量测试绿（列明实际文件及最低测试数，拒绝 0 匹配 glob）；中文 2 字词/自然句/L12 高频专名回归；`as_of`（普通 `UPDATE`/`evolution`/`correction`/`UNDO`/`retracted`/`private` 边界）与 `#records` 回退结果 100% 一致；纠错链跨 `MERGE/UNDO/RETRACT`/私有中继与尾端/环/严格 `limit` + 历史引用不可写测试；私有/异区记录增删前后可见 FTS 排名与截断等价性（防侧信道）+ `engine-adversarial.test.js:845` 私有新增/重复等价保持；真实 `ProjectionCatalog` 并发持读+影子重建+途中 `RETRACT`+故障恢复+真实 v1 `projection.sqlite` 共存升级测试；`queries.js` SPI `content`/`path` PII 金丝雀 0 泄漏 | `ftsProjectionEnabled=false`（纳入 `settings.js`）立即退回同步 `#records`；删独立 v2 目录零损 `projection.sqlite` 与 Git Ledger |
| **Slice S2** | **写门与 HTTP 安全加固 + 冻结核心卡身份/版本与动态池分离 + 转义 XML 注入卫生**（统一显式/隐式轮号存活校验并有意更新 `slice-1-3-guards.test.mjs:393`；破坏性写目标绑定；`turn-context.js` 粘贴/引号/任务词修复与收窄遗忘；真实 `memory_write` 入口对 `UPDATE`/`MERGE` 的部分作用域保护；`/trace/switch` 接入统一写门与 12 路 POST 矩阵；核心卡与动态召回池分离修 `limit=6` 饿死、出站前复核 TTL/抑制/切区/路由、核心句柄防 512 LRU 驱逐、统一 `inference-guard` 出站金丝雀） | 依赖 S1 | 真 `memory_write` 端到端留出集（结束轮、排队中结束、迟到显式轮、粘贴/引号投毒、收窄遗忘负例、普通 `UPDATE`/`MERGE` 部分作用域、合法 CAS `409`）；12 条 HTTP POST 路由矩阵（无令牌/外来源/空 body/错媒体类型均 0 状态变化）；WS A/B 交错与切回、>512 句柄、无写跨 TTL、objection、本地转远程全链路金丝雀测试；`private` 与 `local-only` 最终请求载荷 0 越界 | `frozenCardEnabled=false` 热退回原注入；单切片 revert 零数据迁移 |
| **Slice S3** | **无状态静态表达契约（含 L6 反谄媚）+ 真实人类开场临期 `open_loop` 轻卡片（P1，未来 48h `valid_to`）+ 可选纯本地白名单表情包表达渲染** | 依赖 S2 | 零 `affect` 字段、零易失状态文件、不破坏内核 4 工具列表契约；P1 仅在真实可见人类开场触发，复用 `inference-guard` 与隐私守卫，覆无开场/重复开场/归档/切区/跨时区场景；表情包资源路径与外链 0 入远程请求、每轮 ≤1、可关闭 | 独立开关（`expressionContractEnabled` / `pullDigestEnabled` / `localStickersEnabled`）一键关闭 |
| **Slice S4**（条件推进） | **真实 DSH `0.2.2-rc.5` 实机联调与真模型盲测 + 可选 L0/RAG 接线 + 可选授权 Schedule 薄策略（P2，真实进程终止崩溃测试与 L14 四不变量）** | 依赖 S3 + 真机实测 | 真机分别测发送量、真实 `prompt_cache_hit_tokens`、计费量与任务结果（对照原型估算）；跨两模型纯净会话验证；真实模型评估表达契约；若本机确认装配 `packages/schedule`，须过真进程 kill 崩溃去重与 L14 放行门 | P2 默认关闭，任何违规熔断退回 P1 |
| **Phase 3 / V2+（延后）** | `.dshmem` 便携迁移包（按 `v3-final` 空白 Profile 离线灾备演练验收）；受控 `agent-inference → hypothesis` 推断写（须先全链路封锁 `hypothesis` 入模资格并过真机对抗）；可选 24MB 本地向量 RRF（仅当真机零重叠语义漏检 >15% 且用户批准下载）；记忆星图（Phase 4） | 用户另行触发与审批 | 按既定阶段独立验收门执行 | 独立演进，零首版债 |

---

## 5. 隐私、成本、剩余风险与明确 `未验证` 项

- **隐私与边界**：100% 本机存储、零第三方云记忆服务、零新增 API Key；默认维持 B3 `active-model`（极薄核心卡 + 窄动态召回），高级设置保留全链路 `local-only` 硬守卫；`private` 永不入模；Git `RETRACT` 为可审计可撤销逻辑遗忘，**不等于物理擦除**，且 DSH 本会话已发给模型的历史无法撤回（须如实提示用户可新开纯净会话）。
- **成本（诚实标注估算与实测分界）**：**0 新增付费、0 后台小模型、0 定时心跳**。C1 原型估算的 70 轮字符 token（4,824 → 1,817）与平均暴露条数（9.1 vs 87.6）**仅为离线原型选型参考，不代表真实模型的实测计费、缓存命中率或工作任务干扰率**（全部列为 S4 真机实测项）。
- **明确 `未验证` 项**：
  1. 真实 DSH `0.2.2-rc.5` 运行态：`systemPrompt.section` 动态回调、最终出站传输全入口覆盖、`packages/schedule` 本机 preset 装配、真实浏览器请求头与认证层。
  2. 真实单主模型端到端效果：问答准确率、工作/编码任务干扰（H1/H2）、读时改写成功率、真实 `prompt_cache_hit_tokens`（H5）、无状态表达契约与反谄媚在真实模型输出上的主观效果。
  3. 生产级 Windows 并发切代与故障恢复：C1 仅在原型脚本验证 `EBUSY` 与思路，生产 `ProjectionCatalog` + 真实双进程/故障终止 + `.dshmem` 空白 Profile 离线恢复仍待对应切片实测验收。

---

## 6. 必须由用户集中拍板的产品级问题（`PROMPTS.md` 4b 审批清单）

| 审批项 | 待决定问题 | 推荐默认选项 | 备选方案及影响 |
|---|---|---|---|
| **P-1A** | **核心卡 Token 预算** | **维持极薄核心卡（`tier==='core'`，≤256–320 tokens，含常驻约束池统筹）** | 放宽至 ~1,500 tokens 宽画像卡（原型隐式召回多 4/15，但云端每轮暴露面增约 9.6×，且真机工作干扰与计费未验证） |
| **P-1B** | **核心卡宿主挂点** | **先沿用 `systemPrompt.context`（冻结候选身份+版本，出站前重核资格）** | 改挂动态 `systemPrompt.section`（须先在真实 DSH `0.2.2-rc.5` 实测缓存命中与遗忘整包追加行为） |
| **P-2** | **自然自我披露自动写入** | **首版仅做显式写门加固（零审批队列、回执+一键撤销），关闭自动推断直写** | 提前开放默认关闭的 `agent-inference → hypothesis` opt-in（C2 实测 OOD 反讽仍有 1/11 放行，且须补齐所有入模入口隔离） |
| **P-3** | **Schema 稳定与本地向量** | **维持 `SCHEMA_VERSION = 2`（不加 `retrieval_cues`），首版不下载本地向量模型** | 新增 `retrieval_cues`（破版升 v3 并改 6 处安全/合并/导出）或引入 24MB 本地向量模型依赖 |
| **P-4** | **首版陪伴表达与本地表情包** | **S3 交付无状态静态表达契约（含 L6 反谄媚）+ 可关闭纯本地白名单表情包（走表达/UI 通道，不破坏 4 工具契约）** | S3 仅交付静态文本表达契约，表情包延后至记忆稳定后 |
| **P-5** | **主动提醒形态与临期窗口** | **S3 先交付零后台 P1 开场轻卡片（仅扫描未来 48h 未过期 `valid_to` 的 active `open_loop`，零 schema 破版）；P2 定时推送（免打扰 22:00–08:00、禁外发、禁写 L1）延至 S4 验机后** | 若要求展示“已逾期 `open_loop`”，需另批新增独立 `due_at` 字段或提醒侧存储（不可直接复用会隐藏过期项的 `valid_to`） |
| **P-6** | **默认推理策略、后台巩固与遗忘口径** | **维持 B3 默认 `active-model`（高级设置保 `local-only`）、零后台自动巩固、极简前台、保留 Phase 3 `.dshmem`，接受 Git `RETRACT` ≠ 物理擦除且本会话已发历史不可撤回** | 改为默认 `local-only` 会令云端主模型开箱全锁死；若要求物理擦除须另批 GC/粉碎设计 |
| **P-7** | **S1 历史披露口径与多进程边界（Codex B-01/B-02 补充）** | **确认 S1 `as_of` 仅覆盖显式 `SUPERSEDE(evolution)` 有效窗（不承诺普通 `UPDATE` 改写前正文还原），且 S1 仅支持同 `dataDir` 单进程写者** | 若要求普通 `UPDATE` 全历史回溯或同 `dataDir` 真双进程并发写，S1 须显著扩容（新增 Git 版本流派生表与跨进程锁/发布协议） |
