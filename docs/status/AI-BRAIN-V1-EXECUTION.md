# AI Brain V1 · 工程续作与验收记录

2026-12-08：S3 增加显式启用的本机合成活动与日记闭环。见[真实运行记录与 TAP](AI-BRAIN-S3-ACTIVITY.md)。不是生产 M2 接线或 S0 准入。

日期 2026-12-07。基线 `feat/ai-brain-v1` / `a2cd147581ba09a9511320f1bf7c204d2836b9cd`。仓库非 shallow，`git fsck --full` 退出 0，仅报未引用对象。运行环境 Windows 11 Pro `10.0.26100`、Node `v24.14.1`、Git `2.48.1.windows.1`。

## 架构和交付

S3 是角色权威存储。Windows 实测三组 5k 存量、100 轮含快照写入 p95 为 **6.46、6.38、7.53 ms**，15 次冷打开加投影为 **48.16–69.85 ms**，满足 `06` 的本次隔离验收预算。SQLite WAL/FULL 单记录写入 p95 为 **1.27、1.30、1.39 ms**。SQLite 对照覆盖底层持久化与共享投影，S3 另包含正式入站校验和哈希链。见 [ADR-001](../adr/ADR-001-character-core-storage-and-m1-architecture.md) 和 [05/06 差异对照](AI-BRAIN-M1-SPEC-DELTA.md)。

| 文件 | 本轮职责 |
|---|---|
| `packages/character-core/src/{index,rules}.js` | 无头 API、版本规则、L1/游标入口、Provider、备份及过滤后的 Dossier |
| `packages/character-core/src/{store,l1-sync}.js` | 身份、哈希链、Windows 锁、可校验快照、归档冲突检查、跨库水位 |
| `packages/character-core/src/{extractor-validator,projection,context-compiler}.js` | 证据与分级、撤回与纯函数投影、召回和 XML 编译 |
| `packages/character-core/package.json`、`bin/character-cli.mjs`、`README.md` | 零外部 npm 依赖入口、合成 REPL、使用和兼容说明 |
| `packages/character-core/brain.test.mjs` | 原 14 例，修正回环测试临时目录清理顺序 |
| `packages/character-core/test/{policy,projection,provider,store}.test.js`、`fixtures/{synthetic.js,worker.mjs}`、`bench/storage.mjs` | Windows 回归、FakeProvider、合成压力与实际崩溃、同工作负载基准 |
| `scripts/ai-brain-m2-pre.mjs`、`scripts/lib/ai-brain-host-observer.mjs` | 真实 RC.5 隔离启动、生命周期、冷启动和合并快照观测 |
| `docs/adr/ADR-001-character-core-storage-and-m1-architecture.md`、`docs/status/AI-BRAIN-M2-PRE-PROBE.md`、`docs/status/AI-BRAIN-M1-SPEC-DELTA.md`、本记录 | ADR、宿主复现、原规格对照、验收与移交 |

## 测试与证据等级

| 命令（仓库根目录，另有说明除外） | Windows Node v24.14.1 结果 |
|---|---|
| `node --test packages/character-core/brain.test.mjs packages/character-core/test/*.test.js scripts/memory-flow-live.test.mjs` | **47 通过 / 0 失败**，2,184.6104 ms。含原 14、M1 新增 21、旧 tracer 12 |
| 在 `packages/character-core` 目录运行 `node --test` | **35 通过 / 0 失败**，2,232.1212 ms，随后用汇总命令复核 |
| `node --test packages/dsh-memory/test/*.test.mjs` | **409 通过 / 0 失败**，100,523.3993 ms |
| `node --test packages/memory-engine/test/*.test.js` | **54 通过 / 0 失败**，196,587.5251 ms |
| `node --test packages/provider-git-ledger/test/*.test.js` | **81 通过 / 1 失败**，256,095.0536 ms。既有 adapter 用例缺少 `dsh-mnemon-source-memory-spaces`，`ERR_MODULE_NOT_FOUND` |
| `node --test packages/l0-conversation/test/*.test.js` | **7 通过 / 0 失败**，392.7721 ms |
| `node packages/character-core/bench/storage.mjs` | 三次 Windows 跑数见 ADR。双进程写入为独立测试，200/200 事件完整 |
| `node packages/character-core/bin/character-cli.mjs <临时目录>` | 两次启动均成功，重启前后召回同一合成事件 ID，旧 SQLite 沙盒 CLI 保留 |
| `node scripts/ai-brain-m2-pre.mjs 'D:/Software/DSH' (Get-Command git.exe).Source` | 真实 DSH `0.2.2-rc.5`，内置 Node `v24.21.0`。见 [探针记录](AI-BRAIN-M2-PRE-PROBE.md) |

**真实运行**覆盖本机 SQLite 活动读取及 SHA-256 回执、HTTP 回环收包、双 OS 进程 S3 写入、锁持有者退出后的 EOF 恢复、`datasync` 后游标未推进时的进程退出与去重、哈希链和七字段快照校验。Windows 初次复现旧 SQLite 回环测试时报 `EPERM rm`，随后 HTTP 服务器仍持活跃句柄。修复清理顺序后保留原断言与证据。

**模拟/FakeProvider**覆盖提取分级分批、逐轮证据、两种 Provider 接口、合成请求隔离、工作区隔离、L1 对账输入和双历史输出等价。L1 六类事件用合成回执验证。100 个种子、2,400 个模拟评价验证默认无自动巩固。DSH 探针接收端返回固定 SSE，其中宿主和实际请求均为真实。

**未验证/阻塞**包括生产 L1 `changes/` 接线、第一出站共用守卫、已发送旧历史的清理、真实交互 TUI 来源、从已测试拦截点取得 `baseURL`、生产 tokenizer 与模型行为、多主机锁和硬件断电。原生产 ledger 的 SDK 用例因缺依赖保持基线失败。

## 阶段状态

| 阶段或决定 | 状态 |
|---|---|
| M1 | **无头 S3 闭环已完成并通过 Windows/Node 独立复核（47/47 通过）。** 原 SQLite 兼容证据继续可运行。 |
| M2-Pre | **部分通过。** RC.5 四组真实证据已归档。完整路由三元组绑定与交互 TUI 强人类标记仍有缺口。 |
| OD-5 / S0-1–S0-4 | **已获 Owner 授权（2026-12-07）。** 仅允许在三个现有生产包独立实施 S0-1～S0-4；S0-5 暂缓，不合并 main，不扩大真实模型和隐私授权。实现候选见独立 Draft PR #13，尚待 Windows/DSH 复验。 |
| M2 | **阻塞。** OD-5 已授权，但 S0-1～S0-4 尚未通过目标环境复验与独立审查；还需加固锁、共用守卫接线及 M2-Pre 的 baseURL/TUI 剩余项验收。 |
| OD-2 / OD-3 / OD-6 | 外部接收方及账单授权、生产角色恢复与分岔决策、真实模型评测和真人试点各有独立决策门。本轮未调用付费模型或访问真实私人记忆。 |

本轮改动已由监工完成独立复跑验收（`47/47` 通过、`git diff --check` 退出 0），仅提交推送至 Draft PR #12 所在分支 `feat/ai-brain-v1`，未修改或合并 `main`。四个受保护生产包和预先存在的未跟踪 `docs/research/council/round4/` 均未改动且未纳入提交。

---

## 历史记录 · PR #12 初次 SQLite 沙盒交付

# AI Brain V1 execution record — 2026-12-07

**Disposition: CHANGES REQUIRED / partial V1 sandbox, not accepted.** No production admission; do not merge main or run on actual private data.

## Baseline

- main a862c0c9c2745dd1cff8048331dcda5bb9afa0e1
- PR #9 head 7d210db34cc258461204375b56bcbee989371a2e; #10 head 9a59bcd313a5dd1c733af986c4cb0af0367f7280 (both inherited as ancestry)
- PR #11 head 226bf07dd8cf1df4786e49b154772654c131df90; its five changed files copied by blob into the implementation branch.
- New code package packages/character-core; existing three production packages unchanged.
- Reviewed product documents, implementation plan, selected sections/indexes of Antigravity reports and source excerpts. Not a full independent re-review of every raw research report or repository file.

## Runtime evidence

Container Linux, Node v22.16.0, SQLite 3.49.1, Git 2.47.3. Direct git ls-remote failed with 'Could not resolve host: github.com'; GitHub connector used to create branch and commit text files. Local test source copied exactly; Git blob SHA verified against returned remote hashes. No complete checkout, Windows/Electron DSH host, real LLM or private data. No paid model API. No external model receiving data.

Command: node --test packages/character-core/brain.test.mjs

Final local run at approximately 13:00 UTC: 14 tests, 14 pass, 0 fail, 0 cancelled, 0 skipped; duration 412.500448 ms. These are independent sandbox tests; do not combine them with previous research counts.

Verified Git blob IDs of tested code:
- brain.mjs 5875ebc2ddf43f7e2df6cffdbb455e96cb321896
- model.mjs a485d3a611fb1373a987892def57dd3987b6a596
- cli.mjs d3f1d06fe615f4bf961657aea9f59d771e089317
- brain.test.mjs 5ac723f21fd5dd92c56f74325e8ca46378e42441
- reading/sqlite.txt 7644eb1077568d5c33b83e796bd8a7f1cb0c7c7e
- reading/astronomy.txt 0bbc107a36e865576543063357858ced1529c35d

Test inventory:
1. Disk reopen identity, shared experience and state (fixture conversation)
2. Unknown classification blocked before record
3. Private/local-only and workspace filtering in fixture context
4. Host rejects sensitivity/scope downgrade
5. Retraction propagation, diary and correction
6. Same input idempotency and conflict
7. Actual sandbox file read, permission, budget, receipt, reopen
8. Pause and cancel pending tasks
9. Quiet-day, timezone, idempotent diary
10. Actual child process exit during transaction, rollback and integrity_check
11. Actual HTTP loopback receiver: no private/unknown request; no private, local-only or cross-workspace canary in normal request; fixture model response, identity unchanged
12. Separate CLI worker process without a chat process: receipt and persisted diary
13. Two concurrent worker processes: one committed activity and budget decrement
14. Multi-root invalidation and stale diary body redaction

One actual CLI smoke run recorded synthetic session identity 9250feca-4ff5-469b-a54c-6e980560ed4b before and after /new, recalled 'test experience' in new session, and performed a real read:
job 851e97dc-233a-4ede-a2f4-74ad6e47be39, topic sqlite, tool bundled-reading-only, 174 bytes, SHA-256 becd48aad49f84116b4a14c29390da8a588956d1f1cd6700fd23d99ee7a94606. This is a host read receipt, not model cognition. The test suite independently recomputes digest from actual bytes. The worker test checks the read with all chat processes closed. The planner is deterministic, with two seed topics, not open-ended autonomous goal selection.

## Acceptance

| Item | Status | Boundary |
|---|---|---|
| Sandbox startup | Implemented and actually verified | Linux Node CLI only |
| Persistent identity/new session/restart | Implemented and actually verified | synthetic conversations, not real model |
| Model identity separation | Implemented, fixture validated | actual cross-model behavior unverified |
| Record/recall/correct/withdraw interaction | Implemented and actually verified | literal retrieval, no L1 ingest/UNDO |
| Subjective state and growth candidates | Implemented, fixture validated | stable personality disabled; no calibrated growth |
| Actual low-risk action | Implemented and actually verified | deterministic choice, bundled read; not general model-directed autonomy |
| Job persistence, cancellation, pause, concurrency, failure status | Partly implemented and verified | file failure path not tested; read can repeat before commit; no long-running leases |
| Diary with actual events, time zone, revision | Implemented and actually verified | template; no model diary; no offline backfill |
| Independent model request privacy | Implemented, actual local HTTP fixture verified | no universal classification, no real model/provider validation |
| Workspace and lineage | Implemented and tested in single-owner view | not multi-user isolation; no DSH shared guard |
| Crash/reopen | Implemented and actually verified for one pre-commit process exit | not power loss/backup restore |
| DSH L0/L1 integration and S0 | Not implemented / external target environment blocked | old packages unchanged |
| Full regression, real host, real provider | Blocked / unverified | no full checkout or DSH environment; OD-2/6 not approved |
| UI | Actual CLI smoke tested | existing DSH UI not integrated |
| Backup/restore and physical erase | Not implemented | OD-3/4 governance remains; logical withdrawal only |
| Delivery | Code/test/docs committed to independent branch | draft PR for review, not complete V1 acceptance |

## Independent review handoff

Review the actual package and rerun tests on Windows Node/Electron. Inspect original host paths: packages/dsh-memory/index.js apply() creates shared guard and registry around lines 431–438, installs hooks around 536–538, registers systemPrompt context around 541–560, and observes pre-step and turn end around 650–697. packages/dsh-memory/host/turn-context.js observe() around 102–130 does not establish sensitivity for all first-send data. inference-guard.js currently uses request locality and session taint rather than complete owner-provided provenance for all first-send raw messages. runtime-store.js is an operational queue, not a character journal.

Before enabling any integration, close S0, establish trusted explicit classification before earliest model request, prove L0 durable completion and exact L1 changes/UNDO lineage, share the existing guard, and capture complete final serialized requests for every egress path. Do not use a second guard to claim this closure. Real DSH cannot be validated in the current container. Existing OD gates remain except explicitly authorized sandbox work; no new cloud/provider/budget/identity reset/physical erasure/public deployment decisions were made.

Review risks specific to this candidate: trusted local API and no storage encryption/versioned schema, O(n) replay, limited validation, plain raw interaction storage, possible concurrent revocation after request initiation, trusted bundled file paths, no provider-wide budget, diary template/candidate feedback quality, no malicious local process threat model. This is a starting implementation, not a safe production migration. See package README for commands.


## 2026-12-08 — S0 prerequisite and updated-main regression

- PR #13 S0-1 through S0-4 was merged into main as `6a25e7451c325ab2195d51a9f79dc0209766bdf4`.
- PR #12 remains an independent Character Core sandbox; this merge does not enable production M2 or DSH/L0/L1 integration.
- The main-branch S0 regression workflow now includes Character Core tests when that package is present, and runs the production package regression on Ubuntu and Windows with Node 24.16.0.
- Merge this branch only after the updated-main PR workflow passes on both platforms.
