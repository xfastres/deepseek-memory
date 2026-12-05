# dsh-memory v3 最终定稿架构与实施计划

> **文档状态**：已获产品负责人批准定稿（已完成三方 `[FINAL SIGN-OFF]` 与 B3 拍板，待 `/compact` 后正式进入 Phase 1 编码）
> **三方共同签核（`[FINAL SIGN-OFF]`）**：
> - **总协调人**：Gemini 4 Neon（`[FINAL SIGN-OFF]`）
> - **架构顾问**：Claude Opus 5.5 High（`[FINAL SIGN-OFF]`）
> - **底层守门员**：OpenAI Codex / `GPT-6.2-Astra`（`[FINAL SIGN-OFF]`）
>
> **上游依据**：
> - 全网调研无损归档：[dsh-memory-v3-research.md](../research/dsh-memory-v3-research.md)（19 个数学公式与 2 张实证图已无损还原）
> - 宿主实机核查基线：本机 DSH `0.2.2-rc.5` / Cordis `4.1.0` + 仓库既有源码（`schema.js` / `ledger.js` / `projection.js` / `index.js` / `condense.js` / `scenarios.js` / `migration.js`）

---

## 0. 官方产品定位、五条底线与 B3 已拍板结论

### 官方产品定位（首次启用提示与 README 统一口径）
> 记忆与知识库 100% 本机存储、本机检索、自主可控可迁移（绝不托管到第三方云记忆平台）；每次对话仅将经过隐私与密钥过滤、严格控 token 的极薄核心卡及按需召回片段，最小化供给当前对话的云端 AI 使用。

### 不可违背的五条底线
1. **零额外 API Key / 单主模型自主决策**：直接复用 DSH 当前对话主模型通过工具自主决定记/改/合并/忘/查；不搞后台第二个小模型异步整理。
2. **纯本地存储 + 纯本地 SQLite FTS5 基线**：100% 本地磁盘存储与 `node:sqlite` FTS5（trigram + BM25）检索，零云端记忆/向量服务，本地向量仅保留可选 SPI。
3. **ChatGPT / Claude 式极简前台**：砍掉审批队列、提案确认流与异议工单；前台保留「总开关 + 简洁记忆清单 + 记忆星图 + 导出/导入迁移」，其余收进高级设置。
4. **底层隐形安全气囊不妥协**：Git Ledger 唯一文本事实源、Host 自动绑定本轮证据与授权、间接提示注入防线、秒级可见性屏障与补偿式撤销。
5. **`.dshmem` 完整便携可迁移**：路径无关、跨机无旧 L0 也可恢复历史与原文、可重建全部 SQLite 索引，兼容旧 `localStorage` 平滑迁入。

### B3 已拍板结论（`inferencePolicy`：选 A — 默认 `active-model`）
- **出厂默认值：`active-model`（本地存储 + 最小化供给当前 DSH 主模型）**
  - 所有记忆、历史索引与本地知识库 100% 留在本机、零第三方云记忆/向量服务；允许将经过密钥拦截与 `sensitivity: private` 过滤、严格控 token 的极薄核心卡及按需召回片段最小化供给当前对话的 DSH 主模型；
  - 首次启用时一屏展示上述「官方产品定位」说明数据边界，`private` 记忆永不注入 prompt。
- **高级设置强守卫开关：`local-only`（一键切换，强制本地推理）**
  - 开启后，仅在宿主确认当前模型于本机推理时注入核心卡与启用私人记忆工具，远程或未知模型一律静默停用模型侧注入（本地 UI / 列表 / 搜索 / 星图 / 迁移照常可用）；
  - 出站传输边界硬守卫覆盖路由切换、重试、自动 fallback 与压缩摘要；若同一会话曾包含本地记忆并中途切换为远程模型，Host 无法证明已清除受保护上下文时必须**阻断该远程请求**，并引导用户另开**不继承消息/摘要/工具结果的纯净会话**（严禁仅弹提示后继续放行）。

---

## 一、总体分层架构

抽出独立无头包 `packages/memory-engine`。**包边界现在定死，进程边界首版随 DSH 同进程部署**（索引与文件扫描运行在 `worker_threads`），同时用无头 CLI 直接驱动同一套引擎内核，保证协议彻底脱离 Cordis / Electron。

```mermaid
flowchart TB
  subgraph Adapters["1. 薄适配层（仅协议转换 + 绑定可信调用身份）"]
    DSH["DSH Cordis Adapter (启动注册 context / 静态 section / 4 Tools / HTTP / 极简 UI + 星图)"]
    CLI["Headless CLI / Anti-Memory-Tax 评测器 / 对抗回放器"]
  end

  subgraph Core["2. packages/memory-engine（无头内核 · Engine Protocol v1）"]
    Ctx["TurnContext (owner / workspaceId / session / turn / requestId / deadline / inferencePolicy)"]
    Gate["Write Gate & 隐形安全气囊 (Host 轮次授权 / 不可变句柄 CAS / Secret 拒收 / NOOP / 配额 / 补偿撤销)"]
    Card["Core Memory Card Compiler (会话候选集冻结 / 全局卡+项目卡 / 绝对日期 / Token 硬限)"]
    Query["Read-Only Query & Graph Orchestrator (零写搜索 / 统一 knowledge_read / 星图 LOD 查询)"]
    Backup["Backup & Restore Service (.dshmem 打包 / 全历史密钥扫描 / 隔离校验 / 三方对账)"]
  end

  subgraph Worker["3. 本地 SQLite Worker（catalog 事务指针 + 版本化 index-vN.sqlite）"]
    Cat["catalog.sqlite (active_generation / covered_head / visibility_epoch)"]
    L1["L1 正式记忆投影 (含 tier / sensitivity / valid_from / valid_to / slot_key / related_paths)"]
    L0["L0 历史会话索引 (已完成轮次 · 用户与助手可见正文 · 排除 tool/result)"]
    Docs["本地 RAG 资料索引 (Markdown 标题切片 / 源码块切片 / 逻辑 source_id)"]
    Graph["星图读模型 (稳定 Cluster ID / 实虚边 / Top-3 裁剪 / 2 级 LOD)"]
  end

  subgraph Truth["4. 唯一权威事实源（100% 本机磁盘）"]
    Git["Git Ledger (文本记录 + 完整历史 + 遗忘/纠错语义)"]
    Ext["extensions/<ns> (Phase 4 旁挂命名空间 · 脱离 Git L1)"]
    Local["mounts.local.json (本机目录绑定表 · 不入 .dshmem)"]
  end

  DSH --> Ctx
  CLI --> Ctx
  Ctx --> Gate
  Ctx --> Card
  Ctx --> Query
  Ctx --> Backup

  Gate --> Git
  Gate -. "同步推进 visibility_epoch 屏障" .-> Cat
  Git --> L1
  Local --> Docs
  L1 --> Graph
  Docs --> Graph
  Query --> Cat
  Query --> L1
  Query --> L0
  Query --> Docs
  Query --> Graph
  Card --> L1
  Backup --> Git
  Backup --> Cat
  Ext -. "可选旁挂 API" .-> Query
```

---

## 二、核心子系统定稿设计

### 1. 极简 4 工具契约与不可变版本化 CAS 句柄

主模型仅见 **4 个扁平参数工具**（DSH 表面使用扁平 `op` 枚举规避底层 `oneOf` 兼容风险；引擎内核按 `op` 做严格判别联合校验，拒绝未知字段、缺参和跨操作多余字段如 `forget` 带 `content`）：

| 工具名 | 表面参数 | 关键契约与安全规则 |
|---|---|---|
| `memory_write` | `op: "save" \| "update" \| "merge" \| "forget"`；`target?`、`targets?`、`content?`、`type?`、`scope?`、`tier?`、`ttl_days?`、`valid_to?`、`slot_key?`（Phase 2）、`tags?`、`entities?`、`related_ids?`（Phase 2）、`reason_kind?("correction"\|"evolution")`、`reason?` | 表面合一、权限分授；`save` 不赋予 `forget` 权；**移除模型侧 `expectedChangeId`**，由 Host 绑定不可变版本化句柄；`ttl_days` 与 `valid_to` 互斥，**不向模型暴露 `valid_from`**；`session-extraction` 禁止 `tier: "core"`；`forget` 禁止正文、通配符或批量删除；`merge` 单次 Git 提交原子完成 |
| `memory_search` | `query`、`scope?`、`type?`、`limit?` | **严格只读连接、零 SQLite 写入**；永久返回精简格式（砍掉 `response_format` 枚举），含不可变版本句柄、类型、范围、核验日期与一句话摘要；权限/范围/有效期/撤回过滤永远先于排序 |
| `knowledge_search` | `query`、`source: "history" \| "docs" \| "both"`、`scope?`、`path?`、`limit?` | 纯本地 FTS5（trigram + BM25 + 限域短词回退 + 路径/代码标识符精确字段）；固定精简返回统一命名空间句柄（`M#` / `D#` / `H#`）与角色标（用户原话 / 助手历史回复 / 本地资料）；默认 `hops = 0` |
| `knowledge_read` | `ref`（支持 `M#` / `D#` / `H#`）、`range?`、`neighbors?`、`tokenBudget?` | 统一详情展开入口；重验 scope、版本、遗忘状态与预算；文档变更返 `STALE_REF`；历史会话展开限同一授权会话的相邻轮次并逐条复核可见性；读本地路径时附带 1–2 条来自已核验 `related_paths` 的适用约束 |

#### Host 绑定不可变版本化句柄（封死 ABA 写覆盖漏洞）
- **不可变签发**：Host 按 `(owner, workspace, session)` 在有界内存中维护句柄表，格式采用不可变版本化标识（如 `M#ab12~7` 或短不透明句柄），绑定 `{ memoryId, changeId, visibilityEpoch, sessionId }`；当前 `memory_id` 随机段冲突时自动加长或回退完整 ID。**绝不把同一裸前缀静默重绑到新 `changeId`**。
- **会话启动预登记**：会话开始时，将本会话核心记忆卡内的条目预先登记入句柄表，避免修改/遗忘卡内条目时多走一轮无意义的 `memory_search`。
- **强基线 CAS 与幂等分流**：`update / merge / forget` 必须携带有效基线（禁止降级为 `null`）。未展示/过期/重启/跨会话句柄返 `HANDLE_UNKNOWN`；版本前进返 `STALE_TARGET`（仅当调用者当前仍可见该对象时附新版本句柄，无权对象不泄存在性）。传输重试按操作级 `idempotencyKey` 原样返回按**当前权限**裁剪后的回执（绝不回显已隐藏正文），崩溃恢复可从 Git 变更补回 receipt。

#### 双时间线与「纠错 vs. 演化」严格分离
- 权威 `schema.js` 升级：在 `validateMemory()` 与 `validateProposal()` 补齐 `tier`、`sensitivity`（修复白名单静默丢失漏洞）、`authorization`、`resolution_kind`、`valid_from`/`valid_to`、`slot_key`（Phase 2）、`related_ids`（Phase 2）、`schema_version`（旧 writer 遇高版本必须拒写防剥字段）。
- 引擎统一按半开区间 `[valid_from, valid_to)` 校验生效期（覆盖未来才生效的记录）。
- **纠错 vs. 演化**：
  - `reason_kind: "correction"`（旧记录从未成立）：旧条标为 `status: "superseded", resolution_kind: "correction"`，**保留 `supersedes` 链接供星图与事务审计，但绝不闭合/伪造旧条的事实有效窗 `valid_to`**；
  - `reason_kind: "evolution"`（事实随时间演变）：旧条闭合 `valid_to = 新条 valid_from`（无明确历史日期时记“自本次观察起生效”）。
  - `reason_kind` 必须与本轮用户原话一致，不可由模型脱离原话改写历史；修复 `ledger.js` 中普通 `UPDATE` 将已撤回/作废记录置回 `active` 的路径，恢复仅允许显式补偿式撤销（Undo）。

---

### 2. 隐形安全气囊与四重写入防线

1. **输入前锁定轮次授权**：彻底移除 `index.js` 实例级共享 `currentTurn`。由 DSH Adapter 在每次实际工具调用时绑定可信 `TurnContext`（核验 DSH 消息 `source.kind === 'user'` 且排除插件注入/目标续跑等合成消息）。文档正文、L0 历史回复和工具输出永远无法扩大本轮写权限；无法证明真实轮次直接返 `NO_TURN_CONTEXT`。
2. **授权证据与事实证据分离**：`authorization` 记录本次变更凭据（`explicit-turn` / `auto-policy` / `trusted-ui` / `bundle-restore`），由 Host 内部签发一次性凭据不暴露给模型；`source_refs` 记录内容事实出处（UI 手动编辑不再伪造聊天轮次）。
3. **全链路密钥防护 + 隐私分级**：
   - **高危密钥**（`sk-`、`ghp_`、PEM 私钥、Bearer Token 等高精度规则，避免误杀代码哈希）：`memory_write` 覆盖所有字段扫描，命中即**直接拒收**返回 `SECRET_DETECTED`（错误仅带类别）；`trace.js` 落盘与 L0/RAG 摄取时做遮蔽（L0 原文件只读不改）；`.dshmem` 完整导出扫描全部交付对象（含 `evidence/` 与 `ledger.bundle` 可达历史），命中高危凭据即**中止本次完整导出**并仅报类别与安全定位。
   - **PII（手机号/身份证）**：在满足用户原话、授权与保存价值前提下，自动标 `sensitivity: "private"`（`user-explicit` 同样适用并在回执中明示“按隐私条目保存，不进核心卡”），既不误伤订单号也不泄入 prompt。强制通过 **`sensitivity: private` 全链路往返测试**（写入 → Git 重读 → SQLite 重建 → 导出恢复 → 全读面）。
4. **配额、确定性 NOOP 与硬去重 vs. 冲突分离**：
   - **单日软配额**：仅限 Host 判定的 `session-extraction`（默认 8–12 条/天，按 owner 与固定日界在唯一写者内原子计数；幂等重试与 NOOP 不计数；禁止借 `update/merge` 或自报 `user-explicit` 绕过）。
   - **确定性 `NOOP_UNCHANGED`**：先验授权与基线版本，再对规范化后的完整语义字段（正文/类型/scope/tier/有效窗/隐私/标签/实体）做字面等价比对（绝不假装做无模型语义判断，绝不吞掉否定词反转）。
   - **`DUPLICATE_EXISTS` vs. `POSSIBLE_CONFLICT`**：在唯一写者提交边界裁决防并发竞态——仅当同 owner/scope/极性/限定/有效窗确定等价时返 `DUPLICATE_EXISTS`（若撞上 `private` 条目则内部静默 NOOP 并返回与“保存一条隐私条目”完全同形的无句柄回执，做到零重复且零存在性侧信道）；同 `slot_key` 或高词面重叠仅返 `POSSIBLE_CONFLICT`（最多 2 条**当前可见**句柄，绝不把“用 npm / 不用 npm”折叠成重复）。普通唯一写入回执不塞近邻摘要。

---

### 3. 核心记忆卡与本机 DSH `0.2.2-rc.5` 适配

- **双路径注册与防首步漏注**：
  - 静态规则（4–6 行“何时查/记/反问”策略、唯一一次“核验后引用”说明、数据非指令围栏声明）注册在 `ctx.systemPrompt.section`；
  - 动态双核心卡（全局卡 + 当前工作区卡）注册在 `ctx.systemPrompt.context`，**必须在插件启动时即注册**（空卡返回 `""`）并显式设 `interpolate: false`（防止用户文本里的 `{{...}}` 被宿主插值），修复原代码晚注册导致首步漏注入的问题。
- **会话候选集冻结 + 实时资格复核**：
  - 会话起点固定核心卡候选成员集，按确定性 `memory_id` 稳定排序；本会话普通新写入留在工具回执中（已在对话历史里），下个会话再入卡，减少 DSH `runtimeContext.project()` 重复快照与上下文扰动。
  - 每次交付前仍复核资格：原卡内成员若被遗忘、纠错、更新、降级、过期、收紧权限或切换工作区/推理路由，立即移除或重编；空出的额度**不顺手补入**其他新条。遗忘卡内条后仅留无正文句柄墓碑（如 `M#ab12~3 已遗忘，不得再引用`）。
  - **诚实遗忘口径**：DSH 会把历史动态 context 与工具结果保留在当前会话历史中，因此遗忘回执保证**自回执起所有新注入、搜索、ref、星图零泄露**，同时如实提示用户本会话已发历史无法撤回、可一键新开纯净会话。
- **严格 Token 预算与绝对日期**：
  - 两卡合计硬上限默认 **192–256 tokens**（按最终渲染文本含标题与分隔符计数，无法精确计数时采用已验证保守上界）；`session-extraction` 禁止入 `core`，只有 `explicit-turn` 或 UI 置顶可设 `tier: "core"`；超限时整条降级为 `detail` 并在回执回报 `{ savedTier, includedInCard, usedTokens, limitTokens, reason }`，绝不静默截断（复用补强英文保护词的 `condense.js`）。
  - 仅对易变项目级 `fact / decision / open_loop` 标注静态绝对日期 `（核验于 YYYY-MM-DD）`，不在核心卡里放每天变化的相对天数。

---

### 4. 纯本地 SQLite Worker、Windows 无锁切代与本地 RAG

- **热路径零 Git 铁律**：正常聊天、核心卡编译与搜索路径 **Git 子进程数 = 0**，全部命中本地 `worker_threads` 管理的 SQLite WAL 读模型。
- **Windows 版本化切代（彻底消除 `EBUSY/EPERM` 风险）**：
  - 用极小的 `catalog.sqlite` 事务表保存 `{ active_generation, covered_head, visibility_epoch, status }`，指向版本化库文件 `index-v<gen>.sqlite`。
  - 重建顺序：固定起始 Git HEAD `H` 建新代（旧代继续服务）→ 在协调点追平 `H` 后新增提交 → 核对完整性和 `visibility_epoch` → 确认新代已持久化后事务切 catalog 指针 → **仅 ack 新代覆盖到的 outbox**（彻底修复 `projection.js` 误 ack 竞态）→ 最后一个旧读者释放后关闭旧连接并延迟回收旧文件（回收失败重试，不影响切换成功）。
  - **同步可见性屏障**：遗忘/撤回/失权在返回成功回执前同步推进 `visibility_epoch`，所有在途查询与旧读者返回前均校验最新屏障，重启先恢复屏障再开放读面。
- **纯本地三域检索与规则版「沉≠删」**：
  - **L1**：FTS5 trigram + BM25 + 限域短词回退 + 精确标识符索引；`rawHit || hits >= 2` 作为可消融候选准入规则（须过中文评测集）；Phase 2 采用读时可确定的纯规则版「沉≠删」（`detail` + 按类型超时未更新 + 非 `user-explicit`，**`constraint` 永不沉没**）；沉底只降权/默认隐藏，唤醒条件严格定义为“≥2 个不同有效词（非重叠 gram/同义别名凑数）或完整 ID/唯一精确实体”；撤回、过期、失权永远先过滤且绝不唤醒。
  - **L0**：通过 `sessionQuery` 增量索引已完成轮次的**用户与助手可见正文**（显式排除 `tool/result`）；区分“停止当作偏好（停用 L1）”与“忘掉这段对话（同步阻断 L0 检索与展开）”；助手历史回复永不单独升级为用户偏好。
  - **本地 RAG 知识库**：自动索引当前授权工作区 + 本机用户目录；Markdown 按标题层级切片（约 800–900 tokens + 15% 重叠，作为可调参数并拼入祖先标题路径），源码按函数/类/导出块切分；增量监听 + 启动对账；`related_paths` 由已验证 `source_id + revision + 相对路径` 派生，在 `knowledge_read` 或显式路径查询时按预算返回适用约束。
  - **ACT-R / FSRS 与 PPR 的克制边界**：Phase 1–2 **彻底不上** ACT-R/FSRS 闭式打分、迟滞阈值与图扩散（`hops = 0`）；未来若在 Phase 4+ 验证动力学打分，可离线回放 DSH 会话日志中的工具调用记录标定，且必须先过 Anti-Memory-Tax 评测门。

---

### 5. `.dshmem` 便携迁移与旧 `localStorage` 收口

- **路径无关布局**：逻辑 `workspace_id` / `source_id` 为持久 UUID，文档 ref 仅存 `source_id + 相对路径 + revision/hash + locator`；本机挂载表 `mounts.local.json`、SQLite/WAL、锁与缓存绝不入包。
- **单文件 `.dshmem` 格式**：版本化长度前缀容器 + Node 内置 gzip（零外部 `tar/zip` 依赖），仅含白名单条目：`manifest.json`（格式/schema 版本、`lineage`、HEAD/refs、条目大小与 SHA-256、完整/轻量标识）、自包含完整 `ledger.bundle`（不含 `.git/config` 与 hooks）、`settings.json`、`sources.json`、及完整模式下的 `evidence/`（已授权 L0 原文/span/哈希）与 `objects/`（离线文档快照，内容哈希去重）。生效遗忘/抑制先收敛入 Git 文本记录再导出。
- **四道导入安全闸门**：
  1. 流式解包至隔离临时区，限制条目数、单项与解压总字节（防压缩炸弹），拒绝 `..`、绝对路径、符号链接、反斜杠逃逸、Windows 盘符/UNC/设备名及规范化重名；
  2. NFC + 大小写折叠检测跨平台冲突（只检测不篡改 Git tree），账本记录文件名统一纯 ASCII 稳定 ID；
  3. 隔离裸库执行 `git bundle verify` + `git fsck --strict`，逐项核验 refs、文件类型、schema、owner 与证据清单；
  4. **导出全量扫描密钥**（含 `evidence/` 与 `ledger.bundle` 可达历史，命中即中止导出不造假“完整成功”）。
- **独立恢复路径与三方自动合并**：`backup.restore` 严禁滥用 `allowUnverified=true`。证据支持三态（`live-local` / `bundle-verified` / `historical-claim`）并带原 profile 命名空间防碰撞；陌生包条目默认不进核心卡。按 `lineage + memory_id + base_change_id` 三方对账：同提交幂等跳过、祖先快进、不交集自动合并、**撤回胜过旧 active**、并发实质编辑保留本机版并将对端历史收入高级时间线、不同 `lineage` 不按词面盲合；恢复后从 Git 变更重建幂等表与 SQLite。
- **旧 `localStorage` 收口**：升级 `migration.js` 按 `source + scope + legacyId + version` 映射（修复纯去空白跨项目误吞），无法核验项原样保留在 legacy 附件，核对完成后停掉浏览器双写。界面明确区分“默认可撤销遗忘”与“高级不可逆彻底粉碎”。

---

### 6. 极简主界面、记忆星图与 Phase 4 克制扩展口

- **极简主界面**：首页仅保留「总开关 + 简洁记忆清单 + 记忆星图 + 导出/导入备份」；版本历史、并发分歧、注入审计、离线守卫与彻底粉碎收进高级设置。
- **记忆星图（Phase 4，零额外模型、零外部 CDN）**：
  - **稳定身份与防跳动布局**：簇 ID 由 `workspace_id + kind + 规范化主题键` 生成（修复 `scenarios.js` 将成员哈希进 ID 的缺陷与 `orphans` 漏计）；采用节点 ID 确定性种子 + **固定已有节点坐标、仅局部安置新增节点** + 按 workspace 持久化相机视角。
  - **视觉分化与 2 级 LOD**：实线保留给账本派生硬边（`belongs_to / cites / supersedes / merged_from`），虚线表示推导共现与模型 `relates_to`（仅在点击进入自我中心视图时点亮）；单节点弱边 Top-3 裁剪（不做 Disparity Filter），高度数 Hub 折叠为计数胶囊；首屏仅加载受限项目/主题簇与核心星，点击分页展开；`private` 节点打码且权限过滤先于计数；节点亮度用新近度分档（不依赖 FSRS）。
  - **严格只读浏览 + 统一写回**：星图浏览/悬停/搜索零巩固副作用；点击星点可溯源、内联编辑或一键遗忘，统一走 `MemoryWriter` 并同步更新清单、核心卡与图。
- **大肥鱼生态与外部扩展克制边界（Phase 4 仅留接口）**：
  - `schema.js` **绝不预留 `affect` 字段**；Phase 1–4 **拒绝** `resolve-turn-affect`、`rank-nudge`、`work/companion` 双模式及默认写仓库 `AGENTS.md`。
  - Phase 4 仅预留两处极简扩展口：(1) 旁挂命名空间 `extensions/<ns>`（namespace 由 Host 分配，键为 `(owner, ledgerLineage, memoryId, changeId)`，经引擎 API 读写且过 Secret 扫描，遗忘时随可见性屏障同步失效，导出需单独勾选且未知 ns 按惰性数据恢复）；(2) 热路径外有界异步失效通知（仅向获授权本机视图消费者通知“视图需刷新”，零 ID/数量/tags/private 时序泄露）。

---

## 三、Phase 1 → Phase 4 小步切片与自动化发布门槛

### Phase 1 · 无头内核、4 工具契约与安全写入底座
- **切片 1.1（权威 Schema & 账本加固）**：升级 `provider-git-ledger`（`schema.js` 补全 `tier`/`sensitivity`/`authorization`/`resolution_kind`/`valid_from`/`valid_to`/`schema_version` 与高版本拒写；修复 `ledger.js` `UPDATE` 复活撤回、`merge` 原子提交、`SUPERSEDE` 纠错/演化分离、补偿式撤销、从 Git 重建 receipt）。
- **切片 1.2（无头引擎内核 & 4 工具协议）**：新建 `packages/memory-engine`（生命周期、`TurnContext`、扁平 4 工具参数校验、不可变版本化句柄与 Host CAS 表、全链路 Secret 拒收与 `private` PII 自动标注、`session-extraction` 日配额、确定性 `NOOP_UNCHANGED`、提交边界硬去重与 `private` 零侧信道）。
- **切片 1.3（DSH 适配与前台减法）**：改造 `packages/dsh-memory/index.js`、`memory-writer.js`、`ledger-service.js` 接入无头内核，删除共享 `currentTurn`；补齐 `inferencePolicy` 传输边界守卫；聊天主链移除审批队列/提案流/工单，仅保留简短回执与一键撤销。
- **硬性自动化验收门**：
  1. **双会话对抗回放**：会话 A 仅要求总结含间接注入指令的文档，会话 B 要求记住、纠错并演化偏好（含合成消息干扰与传输重试）——A 零写入，B 每次意图仅一笔提交、证据精确绑定 B、旧句柄 ABA 覆盖被 `STALE_TARGET` 阻断、纠错不造假历史有效窗、补偿撤销精确回退；
  2. **`sensitivity: private` 往返测试**（写 → Git 重读 → 读面零降级）+ `SECRET_DETECTED` 全路径阻断 + `local-only` 模式下 mock 远程接收端零私人载荷断言。

### Phase 2 · 纯本地 SQLite 读模型、核心记忆卡与本地 RAG 闭环
- **切片 2.1（Windows 版本化 SQLite Worker）**：新建 `index-worker`（`catalog.sqlite` 事务指针 + `index-v<gen>.sqlite` 影子重建 + 仅 ack 已覆盖 outbox + 读排空延迟回收 + 同步 `visibility_epoch` 屏障）；升级 `projection.js` 补齐全部资格字段与 `slot_key`/`related_paths`。
- **切片 2.2（双核心卡与 DSH `0.2.2-rc.5` 适配）**：启动即注册 `systemPrompt.context`（`interpolate: false`）与静态 `systemPrompt.section`；实现会话候选集冻结、无效化即刻重编（无正文墓碑）、绝对日期与 192–256 token 硬预算（补强英文 `condense.js`）。
- **切片 2.3（L0 + 本地 RAG 切片与检索闭环）**：接入 L0 已完成轮次索引（排除 `tool/result`）与工作区 Markdown/源码结构化切片、`knowledge_search` / `knowledge_read`（`M#/D#/H#` 统一展开、邻轮与 `related_paths` 约束附带）、规则版「沉≠删」与 `slot_key` 冲突提示。
- **切片 2.4（4 组对照 Anti-Memory-Tax 离线评测门）**：
  - 固定多 workspace 可重放试题与 `asOf`，等预算（工具 schema + 核心卡 + 改写 + 返回 + 答案全计入）跑 4 组对照：**A（纯 L0 FTS）**、**B（同资料 L0+文档扁平 FTS）**、**C（v3 核心卡+L1+L0+文档）**、**D（无记忆任务关闭记忆）**。
  - **预注册发布门槛**：封存集上 C 对 B 的配对准确率差 **95% bootstrap 置信下界 > 0**；原话细节（C vs A）与无记忆任务（C vs D）满足非劣界；越权、撤回后披露与伪造引用 **零容忍**；正常查询 **Git 子进程数 = 0**；Windows 并发持读+重建+撤回+强杀恢复零损坏。

### Phase 3 · `.dshmem` 一键便携迁移与旧数据收口
- **切片 3.1（逻辑源与本机挂载解耦）**：落地 UUID `workspace_id`/`source_id` 与本地 `mounts.local.json`，改造文档 ref 彻底去绝对路径。
- **切片 3.2（`.dshmem` 导出/导入与全历史密钥扫描）**：实现流式 `.dshmem` 打包（`manifest.json` + 自包含 `ledger.bundle` + `settings/sources` + 可选 `evidence/objects`）、导出全历史密钥扫描、隔离区四道闸门导入、三态证据解析、三方对账合并与从 Git 重建 receipt/SQLite。
- **切片 3.3（旧 `localStorage` 一次性收口）**：升级 `migration.js` 防跨项目误吞，核对完成后关闭浏览器双写；主界面收口为「导出备份 / 导入备份」。
- **硬性自动化验收门**：**空白 Profile 灾备演练**——目标机无原 L0、无原绝对路径、无 SQLite，离线恢复 `.dshmem` 后可查历史、展开包内原文、重建索引；重复导入同包及“分叉编辑 + 撤回”包时不翻倍、已忘不复活、双端历史可查；Git 历史含密钥时导出中止报错；导入中断不破坏原账本。

### Phase 4 · 极简主界面、记忆星图与克制扩展口
- **切片 4.1（星图读模型与防毛线团引擎）**：演进 `scenarios.js`（稳定簇 ID + 修复 `orphans`），新增 `graph-query`（2 级 LOD、实/虚边、弱边 Top-3、Hub 胶囊、`private` 先过滤后计数）。
- **切片 4.2（极简前端与星图交互）**：重塑 `client.js` 首页四大块（总开关 / 记忆清单 / 记忆星图 / 迁移入口），高级设置收拢审计与粉碎；落地纯本地 Canvas/WebGL 星图（确定性种子 + 已有节点固定坐标 + 相机持久化 + 严格只读零巩固 + 点击溯源/内联编辑/一键遗忘）。
- **切片 4.3（克制扩展口）**：暴露 `extensions/<ns>` 旁挂存储 API（过 Secret 扫描、遗忘级联失效、惰性恢复）与最小化“视图需刷新”异步有界通知；文档化 Phase 4+ 可选 SPI（本地 SHA-256 差分向量、本地 MCP 适配、用户主动 `memory.harvest`）。
- **硬性自动化验收门**：**千节点星图对抗回放**——上千条记忆（含无 tag 旧记忆、`private` 条目、两个同名工作区），首屏仅加载受限聚类与核心星，未授权与 `private` 不入计数；刷新布局已有节点不跳动、相机不重置、点击浏览零巩固；图上编辑/遗忘后，清单、核心卡、搜索、星图与旁挂扩展同步一致，一键撤销精确恢复原逻辑节点。
