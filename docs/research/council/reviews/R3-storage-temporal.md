# 反方审查报告 · `R3-storage-temporal`（存储投影、双时态语义与迁移可维护性）

## 1. 元信息

| 项 | 核验值 |
|---|---|
| 审查编号 | `R3-storage-temporal`（主攻推翻：提案 C；交叉攻击：提案 B / A / D） |
| 实际运行身份 | `Antigravity research 子 Agent (Model: inherit / Gemini 4 Neon XHigh)`（不冒充原外部提案模型；只读） |
| 唯一源码基线 | `main` `209bcca621746496ca49baa60f6fe5a2b417063e`（已核对 `packages/` 零差异） |
| 冻结提案快照 | `ecdc4dadfb94598a5f767c0f8b7771d4100b2724`（`council-r3-proposals-freeze`） |
| 本机运行时核验 | Windows / Node `v24.14.1` 内置 `node:sqlite` = SQLite `3.51.2`（`ENABLE_FTS5`、`THREADSAFE=1`） |
| 隔离与边界声明 | 仅读授权源码/文档与 `B-gemini.md` L1–230；未读禁止旧报告或 `~/.dsh/`；零代码改动 |

---

## 2. 对提案 C 的致命攻击（主攻对象）

提案 C 准确诊断了读路径“裸 bigram + 无日期 + 矛盾并存”的现状，但其四个核心处方全部在真实源码契约下失效或自相矛盾。

### C-攻击 1：读时 `slot_key` winner 在真实写入契约下瞬间失效，且反向误杀有效约束
- **真实写路径并未约束 `slot_key`**：
  - `packages/memory-engine/src/tools.js:23,29`：`slot_key` 是可选自由文本（仅校验 `^[^\s\p{Cc}]+$`），`save` 仅必填 `content`。
  - `packages/provider-git-ledger/src/schema.js:130-135,198`：默认置 `null`，无枚举、无别名表、无跨会话规范化。
  - `packages/memory-engine/src/dedup.js:93-94`：`slotMatch` 仅在双方非空且字面全等时触发。
  - `packages/dsh-memory/host/retrieval.js:158`：`scoreMemory()` 根本不读 `slot_key`（仅在 `:141-143` 过 PII/密钥检查）。
- **C-2 实验自暴露盲区**：
  - C-2 实测写时线索把矛盾并存从 **5/15 恶化至 13/15**（`C-deepseek.md:149,156`）；
  - 但 `experiments/C/exp2-retrieval.mjs:110` 给全部 105 条记忆硬编码 `slot_key: null`，从未验证真实可空/漂移 `slot_key`。
- **反例 A（省略或漂移 → winner 瞬间归零）**：
  - 会话 1 模型写 `slot_key: "allergy"`（或省略为 `null`），换模型或隔周写 `"diet.allergy"` / `"food_allergy"`；
  - 写时 `dedup.js:93-94` 判 `slotMatch = false`，读时分入两桶 → winner 失效，13/15 新旧矛盾照常并存注入。
- **反例 B（粗槽复用 → 误杀多值安全约束）**：
  - 若模型把同主题两条并列事实（如 `exp2-retrieval.mjs:26-27` “花生严重过敏”+“不吃太辣”，或“工作 pnpm”+“个人 npm”）均填 `slot_key: "diet"` / `"pkg_mgr"`；
  - C 的“同 slot 只取最新有效值”（`C-deepseek.md:88,99,192`）会**静默抹掉仍成立的过敏禁忌**。
- **生命周期状态机脱节**：
  - C 定义 6 态（`observed/tentative/confirmed/stale/superseded/withdrawn`，`:96`），而 `schema.js:8` 仅有 `['active', 'superseded', 'retracted']`；
  - C 既无字段映射，也未说明 `stale` 是读时派生还是后台回写账本（回写直接违反零后台写入边界）。

### C-攻击 2：C-4 自证万条同步扫描阻塞 192ms，却将 FTS5 踢出 S1 沦为“改文案选项”
- **真实延迟远超 C-4 合成数据**：`experiments/C/exp4-scale.mjs:33-48` 实测单线程同步 `selectMemories` 在 **5k 条 80.54ms、10k 条 191.71ms**，且漏计两笔真实开销：
  - 无投影冷启动时，`packages/provider-git-ledger/src/ledger.js:257-267` 的 `listMemories()` 逐条执行 `git show`，产生 `O(N)` 次 Git 子进程开销；
  - `retrieval.js:140-143` 每轮对全部 N 条记录跑 `detectPII` + `scanSecrets` 正则，长文本场景卡顿更高。
- **排期与底线直接背离**：
  - 面对每轮近 0.2s 主线程卡顿，C 的 S1–S6（`C-deepseek.md:235-243`）**完全不接 FTS5**；
  - 反在 §9 第 6 条（`:272`）提出“不修就修订产品文案、不再承诺 FTS5 基线”，直接退让既有承诺（`memory-engine-v3-final.md:22`）。
- **手搓内存 IDF 重造轮子且踩 L12 陷阱**：
  - Baseline-0（`:194`）要求在 `selectMemories` 内算 IDF-BM25（`exp2-retrieval.mjs:136-153`），在 JS 内存重复维护全库词频表；
  - 在 `:148` 公式下直接触发 `reviews/legacy-evidence.md` **L12 高频专名误杀**：用户姓名、女儿“豆豆”、核心项目名在 30%+ 记忆出现时 IDF 暴跌，反被偶发噪声 bigram 挤出 Top-6。

### C-攻击 3：新增 `retrieval_cues` 炸穿 6 处强契约与安全防线，且被自身 C-2 反证
- **真实代码爆炸半径（绝非单一可选字段）**：

| 受影响模块与源码行号 | 真实约束与破坏后果 |
|---|---|
| `schema.js:9,102-107` | `SCHEMA_VERSION = 2`，旧 writer 遇高版本硬拒（`SCHEMA_VERSION_UNSUPPORTED`），被迫破版升 v3 |
| `tools.js:27,45,127` | `ENGINE_TOOL_SCHEMAS` 锁死 `additionalProperties: false` 与 `mutable` 白名单 |
| `dedup.js:8-22,40,56-66` | `semanticFields`（NOOP）、`exact`（硬去重）与 **`detectPII`** 显式枚举字段，漏接即泄 PII |
| `retrieval.js:140-143` | `scanSecrets` 仅扫 5 个指定字段，漏接 `retrieval_cues` 将形成**凭据旁路入模漏洞** |
| `ledger.js:584,728-738` | `UPDATE`/`MERGE` 显式列出 `tags/entities/related_ids`，未改将在合并更新时静默丢失线索 |
| `projection.js` + 导出 | FTS 索引列与 `.dshmem` 导入校验均须同步升版，扩大迁移兼容性维护面 |

- **被自身实验反证**：C-2（`C-deepseek.md:149-150`）中，零 schema 改动的读时改写 V6 取得 **改写召回 1.000、误注入 0.000、矛盾 5/15**，三项全面压倒写时线索 V5（0.933 / 0.067 / **13/15**）。
- **已有字段未充分利用**：`schema.js:182-183` 已有 `tags`（≤20）+ `entities`（≤50）且已被 `queries.js:29` 与 `retrieval.js:158` 计分；将未经真机检验的模型猜测词永久写进不可变 Git 账本是典型的过早 schema 污染。
- **离线巩固遭 L2 反证**：C 保留离线 `merge` 巩固（`:100`），已被 `legacy-evidence.md` **L2**（`arXiv:2605.12978`）证实会导致 LLM 连续重写退化与过拟合。

### C-攻击 4：私自延后 `.dshmem` 与既有底线及自身声明双重冲突
- **报告内部自相矛盾**：`C-deepseek.md:28` 声明保留“`.dshmem` 可迁移”边界，却在 `:244` 将 **`.dshmem` 打包**归入“延后项（明确不做）”，且**未将其列入 §9 需用户拍板清单（`:265-273`）**。
- **违背已批准底线**：`docs/design/memory-engine-v3-final.md:25,168-178,213-217` 与 `MISSION.md:11` 已锁定 `.dshmem`（UUID 逻辑源解耦、全历史密钥扫描、四道导入闸门、三方对账）为底线。一边升 schema 加新字段，一边砍迁移导出，等于人为制造无出口迁移债。

---

## 3. 对提案 B / A / D 的交叉致命攻击（存储、索引与双时态）

| 提案 | 存储/索引核心断层 | 双时态/纠错核心漏洞 | 关键源码/证据锚点 |
|---|---|---|---|
| **B** | 删活库 `rebuild()` 撞 Windows 锁 + Outbox 竞态 + Python 仿真失真 | 纠错重定向靠可空 `slot_key` + 单字倒排误召回 + IDF L12 风险 | `projection.js:130-155`、L11、`B-gemini.md:12,168,189` |
| **A** | 推迟 FTS5 至 3–5k（忽视 Windows 阻塞与 `git show` 冷启动） | 完全无 `as_of`/纠错元查询；整卡 + 推断写放大矛盾并存 | `queries.js:38-51`、`dedup.js:43-47`、`A-claude.md:193,212` |
| **D** | 延后 SQLite 接线，把复杂时态路由压在 O(N) 内存数组上 | 纠错对照修补仍靠 `slot_key`；部分作用域无 schema 载体；2.76× 膨胀 | `ledger.js:578-596,702-717`、`queries.js:112-141`、`tools.js:15` |

### 3.1 提案 B：SQLite FTS5 v2 与 `rebuild()` 的 Windows 锁崩盘、Outbox 竞态与仿真失真
- **Windows 删活库 `EBUSY/EPERM` 崩溃（证实 L11）**：
  - B 的 M1 验收（`B-gemini.md:168`）与回滚（`:189`）均依赖“删除 `.sqlite` 后执行 `rebuild()`”。
  - `projection.js:29-30` 开启 `PRAGMA journal_mode = WAL`，Windows 宿主（`BOARD.md:9`）下只要存在任意未关读连接、HTTP UI 查询或系统索引扫描，删活库/`-wal`/`-shm` 立即抛 `EBUSY`/`EPERM`，升级与回滚双双失败。
- **活库清空黑洞 + Windows 级联 `git log` 瘫痪**（`packages/provider-git-ledger/src/projection.js:130-155`）：
  - `:134` 直接在活库执行 `DELETE FROM memories; DELETE FROM memories_fts;` 并提交，重建窗口内所有并发读返回空集；
  - `:148` 逐条执行 `lastCommitFor(path)`（`git log -1`），Windows 下 5k 条记录即触发 5,000+ 次 `git.exe` 启动（`BOARD.md:62` 证实 Windows Git 显著慢于 Linux），造成分钟级检索黑洞。
- **Outbox 无条件 Ack 致命竞态**：
  - `:131` 捕获起点旧 `head`，`:153` 结束时却**无条件 ack 全部 `pendingOutbox()`**；
  - 若重建期间并发提交 `C_new`（尤其是 `RETRACT` 遗忘），`C_new` outbox 被静默删除却从未进索引 → **永久失步，已忘记忆持续从 SQLite 泄漏**。B 彻底遗漏了 `v3-final.md:156-159` 已设计的 `catalog.sqlite` + `index-v<gen>.sqlite` 影子切代与 `visibility_epoch` 屏障。
- **Python 3.46 仿真 ≠ Node 24 `node:sqlite` 实况**：
  - B 全套压测跑在 Linux Python 3.11 + SQLite 3.46.1（`B-gemini.md:12,155`），从未测 `node:sqlite`（`:159`）；
  - 本机 Node `v24.14.1` 的 `DatabaseSync`（SQLite `3.51.2`）若不入 `worker_threads` 仍**同步阻塞主线程**；
  - `c2_*` + `c1_*` 单字倒排（`:42`）致索引膨胀 3–5×，B 自身 120 条集已现 **3/44 拒答误召回**（`:127,136`）；纠错重定向靠可空 `slot_key` 而非 `schema.js:188` 的 `superseded_by_id` 链，IDF 门槛同踩 L12 专名误杀。

### 3.2 提案 A：推迟 FTS5 + 双时态/纠错/冲突全空白（LongMemEval TR/KU 必然失败）
- **TR（历史时点查询）彻底失明**：
  - `packages/memory-engine/src/queries.js:38-51` 调用 `dedup.js:43-47` 的 `isVisible()`，**写死 `record.status === 'active'` 与当前 `now` 判定 `isValidAt`**；A 切片 1（`A-claude.md:191-198`）只编 `active` 记忆入冻结卡，未改 `queries.js`。
  - **TR 反例**：偏好经 `ledger.js:711-716` 从 npm 演化为 pnpm（旧条 `superseded(evolution)` 闭合 `valid_to`）。问“去年 2 月用什么包管理器？”时，冻结卡仅剩 pnpm、`memory_search` 滤掉全部 `superseded` → 必错答 pnpm 或假拒答。
- **KU（纠错元查询与冲突并存）雪上加霜**：
  - **KU 元查询反例**：旧错记“我住上海”被标 `superseded(correction)`，追问“之前是不是把我住址记错成上海了？”时，A 无法召回非 active 节点，纠错审计断裂。
  - **矛盾放大反例**：切片 2 开启 `session-extraction` 推断写（`A-claude.md:204`），切片 1 将高达 1.5k token（~250 条）的 `active` 画像全量冻结（`:193`）却无读时冲突消解；`dedup.js:129` 仅写时提示 `POSSIBLE_CONFLICT` 不阻断并存，新旧矛盾将在冻结卡中并存 60 轮。
- **“3–5k 条后再做 FTS5”低估 Windows 成本与返工**：
  - E4 仅测 Linux（45ms@5k，`A-claude.md:167`），忽视 Windows 同步扫描 80–192ms 及无投影时 `ledger.listMemories()`（`ledger.js:257-267`）`O(N)` 次 `git show` 冷启动；按内存数组建完切片 1–3 再补 SQLite + `as_of` + `visibility_epoch` 必然推倒重写读层。

### 3.3 提案 D：低估双时态与部分作用域改造成本；`knowledge_search` 缺陷获实码证实
- **实码证实的真漏洞**：
  - `packages/memory-engine/src/queries.js:112-141` 在未配置 `historySearch`/`docsSearch` SPI 时，`jobs = []` 直接返回 **`{ ok: true, results: [] }`**（对比 `readKnowledge` 在 `:207` 抛 `KNOWLEDGE_UNAVAILABLE`）；
  - 但 `tools.js:52-54` 仍注册 `knowledge_search` → 模型误判“查过全库确无结果”，造成静默假阴性（`D-kimi.md:403` 成立）。
- **双时态在 `ledger.js` + `projection.js` + `queries.js` 的真实改造深度被低估**：
  - **投影缺 8 列却延后 SQLite**：`projection.js:33-55` 缺 `tier/sensitivity/valid_from/valid_to/slot_key/resolution_kind/superseded_by_id/supersedes_id` 且无切代机制，D 却延后 SQLite（`D-kimi.md:454,469`），令 `as_of` 失去索引底座；
  - **普通 `UPDATE` 原地覆写断层**：`ledger.js:578-596` 的 `UPDATE` 原地覆盖 `records/<id>.json` 并保留原 `valid_from` 与 `active`，单行 PK 投影无法还原改写前值，须约束事实变更走 `SUPERSEDE` 或回溯 `ledger.history()`（`:283-292`）；
  - **纠错对照修补仍踩 `slot_key` 坑**：D 原型在纠错元查询漏掉当前对照（召回 0.5，`D-kimi.md:330`），其修补“按同 `slot_key` 无门槛带入”（`:235`）在 `slot_key = null` 或漂移时依然失效，须改为沿 `schema.js:187-188` 的 **`superseded_by_id` 链表**追踪，并在 `tools.js:49-51`（`additionalProperties: false`）与 `queries.js:38-51` 拆分权限可见性与时态谓词。
- **部分作用域撞 schema 硬墙 + 预算失控**：
  - `experiments/D/reason-kind-probe.mjs:10,17` 证伪了 `tools.js:152-176` 的 `assertReasonKind`（`deniesSwitch` 未拦住“不是全项目都改用 pnpm，只有 CI”）；
  - 但 D 提议“拆成明确 scope 的新断言”（`:233`）无结构化载体——`tools.js:15` 与 `schema.js:181` 仅支持 `global` / `workspace:<id>`，无法表达 `ci`/`personal` 子作用域；且完整证据包字符膨胀 **2.76×**（1020→2815，`:322`），未压回硬预算前无法上线。

---

## 4. 影响决策的存储/时态核心争议（≤2 条）与最小可执行验证

### 争议 1：版本化 SQLite FTS5 v2 Worker 是首版必接地基，还是延后优化？
- **核心分歧**：A（3–5k 后）/ C（踢出 S1 甚至改文案）/ D（延后） vs B（M1 首接但删活库）与 `v3-final.md:155-159`（`catalog.sqlite` 影子切代 Worker）。
- **最小可执行验证（本机 Windows / Node `v24.14.1` / 0 费用，≤3 分钟）**：
  1. 100 / 1k / 5k / 10k 合成中英记忆同机对比 `selectMemories` 与 `node:sqlite` FTS5 v2（bigram-only vs bigram+unigram）延迟与体积；
  2. Windows 并发持读 + `index-v(N+1).sqlite` 影子重建 + 并发 `RETRACT` + 仅 ack 已覆盖 outbox + `visibility_epoch` 屏障测试；
  3. L12 高频专名（df/N=30%）抗 IDF 误杀测试。

### 争议 2：双时态（`as_of` / 纠错 / 演化）与冲突解算应锚定账本链表，还是押注 `slot_key`？
- **核心分歧**：C（读时 `slot_key` winner + 新建 `retrieval_cues`）/ B（`slot_key` 纠错重定向） vs D（分路语义但修补仍靠 `slot_key`）与 A（暂缺）。
- **最小可执行验证（本机 Node `v24.14.1` 合成对抗夹具，0 费用，≤1 分钟）**：
  1. 40 题双时态与冲突对抗集，覆盖 `slot_key=null`/漂移下的纠错/演化链、同粗槽多值约束、`as_of` 混入 `retracted`/`correction`、部分作用域演化、未配置 SPI 的 `knowledge_search`。
  2. 接受硬门：`superseded_by_id` 纠错当前对照召回 100%（含 `slot_key=null`）；`as_of` 错记/撤回误当史实 0；多值约束误杀 0；未配置 SPI 的 `knowledge_search` 100% 返 `KNOWLEDGE_UNAVAILABLE`。

---

## 5. 值得保留/组合的设计，以及什么证据会推翻我的判断

### 值得保留与组合的最小内核（存储/索引/时态层）
1. **Windows 无锁切代投影（`v3-final.md` 切片 2.1 + B 的 v2 列集）**：`catalog.sqlite` + `index-v<gen>.sqlite` 影子重建 + 仅 ack 覆盖 outbox + `visibility_epoch` 同步屏障 + 补齐 8 个资格/时态/链表列。
2. **零破版词法增强（B 的 `unicode61` 预分词 + 读时改写）**：淘汰 `trigram` 与单字倒排，验证 `unicode61` + CJK bigram 预分词 + 复用现有 `tags`/`entities`（拒绝新增 `retrieval_cues`，守住 `schema_version = 2` 与 `.dshmem` 底线）+ 高频专名非零 IDF 下界。
3. **基于不可变链表的双时态读路由（D 的分路语义 + `schema.js:187-188` 链表）**：用 `superseded_by_id` 链实现纠错重定向与当前对照（`slot_key` 仅作辅助），严格区分 `evolution` 与 `correction`/`retracted`，并修复 `knowledge_search` 静默空数组缺陷。

### 什么证据会推翻我的判断
1. 在 ≥3 个不同主模型跨 50 轮无脚本真实对话中，无强制词表约束下同属性 `slot_key` 一致率 ≥90% 且同粗槽多值误杀率 <1%。
2. 同预算真实模型评测中，复用 `tags` + 读时改写（V6）的改写召回仍 <0.75，且独立 `retrieval_cues` 净提升 ≥15 个百分点并通过全链路 PII/Secret/MERGE/导出测试。
3. Windows 实测证实真实首年记忆量 <500 条、加缓存后冷启动 <50ms 且内存双时态扫描 p95 <10ms，同时短期不接 L0/RAG 并发索引。
4. 生产严格证明单连接独占无并发读，且 Windows 11 下删库重建 100/100 次无 `EBUSY/EPERM`、停服窗口 <100ms 且已修复 outbox 竞态。
