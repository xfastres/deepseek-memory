# 下一编码任务（NEXT-TASK · 经 Codex 终审修订，待用户 4b 批准）

> **执行硬门禁**：当前状态为 **`PENDING_USER_4B_APPROVAL`**。在用户按 `PROMPTS.md` 4b 明确批准 `FINAL-PLAN.md`（P-1～P-7）并由总协调回填“方案批准提交 SHA”之前，**任何实现 Agent 严禁开始编码或修改生产代码**。

---

## 1. 任务元信息

| 字段 | 值 |
|---|---|
| 任务 ID | `R3-S1-SQLITE-FTS5-V2-SHADOW-TEMPORAL` |
| 对应方案文档 | `docs/research/council/FINAL-PLAN.md`（Slice S1）与 `docs/research/council/DECISIONS.md`（`DEC-01`、`DEC-02`） |
| Codex 终审映射 | 关闭 `B-01`、`B-02`（单进程 + `covered_head` + 私有不推可观察 epoch）、`B-04`（`queries.js` `content/path` PII）、`H-01`、`H-02`、`H-07`、`M-01` |
| 方案批准版本 SHA | **`PENDING_USER_APPROVAL`**（用户发送 4b 批准后由 E 填入精确提交 SHA） |
| 唯一生产源码基线 SHA | `main` `209bcca621746496ca49baa60f6fe5a2b417063e` |
| 隔离任务分支 | `feat/r3-s1-sqlite-fts5-v2-temporal`（基于 `main` `209bcca6` 独立 worktree 切出；**严禁自行合并**） |
| 单一交付目标 | 在不破坏旧 `projection.sqlite` 与 `SCHEMA_VERSION = 2` 前提下，交付单进程安全的版本化 SQLite FTS5 v2 投影（独立 v2 目录、仅双字 `unicode61` 预分词 + 专名 IDF 下界、固定 HEAD 批量 Git 重建、`covered_head` 祖先 ack、私有新增不推可观察 epoch），只读接入 `memory-engine` `searchMemories`（支持 `SUPERSEDE(evolution)` 专用 `as_of` 回溯与逐跳鉴权只读 `superseded_by_id` 纠错对照），同步修补 `queries.js:58` 的 `content/path` PII 过滤、`tools.js` `boolean` 校验及 `knowledge_search` 全无 SPI 时的 `KNOWLEDGE_UNAVAILABLE` 报错。 |

---

## 2. 允许改动的文件与接口范围

### 允许修改 / 新增文件（严格限定）
1. `packages/provider-git-ledger/src/git.js`（新增固定提交 `head` 下的批量树读取与固定 `head` provenance 查询辅助方法，消除重建时逐条 `git show` 与未固定 HEAD 的 `git log -1`，同时保留既有 `hardening.test.js:256-297` 复现契约）
2. `packages/provider-git-ledger/src/projection-catalog.js`（新建独立版本化 v2 投影与切代协调器：置于独立子目录或独立文件名 `catalog.sqlite` + `index-v2-<gen>.sqlite`，**绝不原地升级或破坏现有 `adapter.js` 打开的 v1 `projection.sqlite`**；实现 `unicode61` 仅双字+ASCII 预分词、专名 IDF 下界、8 个资格/时态/链表列、`COALESCE(sensitivity, 'normal') != 'private'`、影子建库追平、仅 ack `covered_head` 祖先 outbox、旧读者引用计数排空与 Windows 延迟清理）
3. `packages/provider-git-ledger/src/projection.js` & `adapter.js` & `index.js`（保持现有 `ProjectionIndex` v1 与 `adapter.js` 兼容启动不抛错；导出 `ProjectionCatalog` v2 接口）
4. `packages/memory-engine/src/tools.js`（在 `validateValue` `:80-103` 新增 `boolean` 校验分支；向后兼容扩展 `memory_search` 可选参数 `as_of?: string`（ISO-8601）与 `include_superseded?: boolean`）
5. `packages/memory-engine/src/queries.js`：
   - **B-04 修复**：`eligible()`（`:53-65`）的 PII/Secret 检查补齐 `row.content` 与 `row.path`（与实际输出字段完全一致）；
   - **`searchMemories` 升级**：优先走只读 `ProjectionCatalog`（前置核验 `engineHead === catalog.covered_head` 与 `visibility_epoch`，不新鲜则自动退回同步 `#records` 且两者行为 100% 一致）；`as_of` 严格按显式 `SUPERSEDE(evolution)` `[valid_from, valid_to)` 过滤（绝不把 `correction`/`retracted`/当前 `private` 误作史实）；`include_superseded: true` 沿 `superseded_by_id` 链表逐跳复核 `owner/workspace/scope/type/isValidAt/isEffectivelyPrivate`（含防环与严格总 `limit`），隐藏/撤回/私有/缺失尾端统一返回同形无对照，**历史/非 active 条目绝不签发可写 `M#` 句柄**；同粗槽 `slot_key` 并行约束绝不互相抹杀；
   - **`searchKnowledge` 修复（M-01）**：明确 `history / docs / both / path` 可用性矩阵——保留单源可用（保 `phase1-acceptance-gate.test.mjs:341-346`），**仅当请求所需全部源均未配置 SPI 时** 返回 `{ ok: false, code: 'KNOWLEDGE_UNAVAILABLE' }`。
6. `packages/memory-engine/src/engine.js`（接入可选 `ProjectionCatalog` 与 `ftsProjectionEnabled` 开关，单进程写者约束；维护 `visibility_epoch` 同步屏障，且 **`private` ADD 与 `PRIVATE_NOOP` 绝不推进可观察 `visibility_epoch`**，严守 `engine-adversarial.test.js:845` 屏障成本等价契约）
7. `packages/dsh-memory/host/settings.js`（仅增量支持读取/透传可选布尔项 `ftsProjectionEnabled`，默认与降级回退语义明确，**不改动注入/写门逻辑**）
8. 新增与更新测试：`packages/provider-git-ledger/test/projection-catalog-v2.test.js`、`packages/memory-engine/test/temporal-and-fts-v2.test.js`（以及按需补充 `queries.js` PII 与 `knowledge_search` 矩阵断言）。

### 严禁越界修改（Red Lines）
- **严禁修改** `packages/provider-git-ledger/src/schema.js` 的 `SCHEMA_VERSION = 2`（禁增 `affect` / `retrieval_cues` / `due_at`）；
- **严禁修改** `packages/dsh-memory/host/turn-context.js`、`injection.js`、`retrieval.js`、`index.js`、`http-app.js`（属于 Slice S2/S3）；
- **严禁新增**外部 npm 依赖、原生扩展、本地向量模型或网络请求；严禁访问 `~/.dsh/`；严禁删改既有对抗断言逃避验收。

---

## 3. 必跑测试命令与硬性验收标准

### 实际测试命令（Windows PowerShell 5.1 / Node `v24.14.1`，无零匹配 glob）
```powershell
node --test --test-force-exit packages/provider-git-ledger/test/ledger.test.js packages/provider-git-ledger/test/hardening.test.js packages/provider-git-ledger/test/slice-1-1-adversarial.test.js packages/provider-git-ledger/test/projection-catalog-v2.test.js
node --test --test-force-exit packages/memory-engine/test/protocol-and-guards.test.js packages/memory-engine/test/engine-adversarial.test.js packages/memory-engine/test/temporal-and-fts-v2.test.js
node --test --test-force-exit packages/dsh-memory/test/*.test.mjs
node --test --test-force-exit packages/l0-conversation/test/*.test.js scripts/memory-flow-live.test.mjs
```
> 基线最低测试数核对：既有基线不低于 `560` 项通过（排除缺外部私有包的 `adapter.test.js` 1 项环境失败并如实记录）+ S1 新增测试项全部通过。

### 硬性验收标准（全部须由真实生产代码测试证明）
1. **向后兼容与回滚（H-07）**：仓库已有 v1 `projection.sqlite` 与 v1/v2 Git 账本、含 `sensitivity: null` 旧记录、脏 WAL、`ftsProjectionEnabled` 关→开→重启全路径无抛错不丢数。
2. **双时态与纠错链（B-01 / H-01）**：
   - 同一 ID 经普通 `UPDATE`、`SUPERSEDE(evolution)`、`SUPERSEDE(correction)`、`MERGE`、`RETRACT`、`UNDO` 后，`ProjectionCatalog` 与 `ftsProjectionEnabled=false` 内存回退路径结果 100% 一致；
   - `as_of` 0 次把 `correction`/`retracted`/当前 `private` 误作史实；
   - `include_superseded: true` 跨 `MERGE`/`UNDO`/私有中继与尾端/跨区/过期/环/严格 `limit` 全通过；隐藏尾端与无尾端对外形状完全一致；历史项绝不可传给 `memory_write`；同粗槽并行约束 0 误杀。
3. **安全、隐私与侧信道（B-02 / B-04 / H-02）**：
   - `queries.js` SPI `content` 与 `path` 含大陆手机号/身份证号/密钥金丝雀 0 泄漏；
   - 加入 `private` 或异区记录前后，同一可见查询的 FTS5 排序、分数次序与 Top-K 截断完全等价（禁止全库私有词频干扰可见排序）；
   - `engine-adversarial.test.js:845` 私有新增与私有重复屏障成本契约全绿。
4. **Windows 无锁切代与性能（B-02 / H-02）**：
   - 真实 `ProjectionCatalog` 并发持读 + 固定 HEAD 批量影子重建 + 途中 `RETRACT` 遗忘 + 切代前后异常中断恢复：0 `EBUSY/EPERM`、0 读空窗、0 遗忘复活、0 outbox 丢失；
   - 真实 `memory_search` 入口 5,000 条合成记忆查询 p95 < 15 ms，热路径 Git 子进程数 = 0，同步报告 5,000 条批量重建耗时与实际 Git 调用次数。
5. **`knowledge_search` 矩阵（M-01）**：`history` / `docs` / `both` / `path` 分别在“双源齐备 / 仅 history / 仅 docs / 全无 SPI”下均符合契约且既有单测零回归。

---

## 4. 交付与回滚

- **交付物**：提交至独立分支 `feat/r3-s1-sqlite-fts5-v2-temporal`（不合并），同分支交付 `IMPLEMENTATION.md`（记录任务 ID、方案批准 SHA、基线与实现 SHA、改动清单、偏差、实跑命令与退出码、失败/未跑项、风险与回滚），交反重力 + 本地 Codex MCP 复审。
- **回滚**：将 `ftsProjectionEnabled` 置 `false` 即回退同步 `#records`；或 `git revert` 并删除独立 v2 投影目录，旧 `projection.sqlite` 与权威 Git Ledger 零损。
