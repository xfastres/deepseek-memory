# AI Brain V1

## 本机体验版：记录、继续、查来源

用 Node v24.14.1 或更新版本，在仓库根目录启动。路径必须是一个**专用的新空目录**，或已由这个入口创建的体验目录；这里不接入 DSH，也不调用模型。请只用虚构测试内容。

```text
node packages/character-core/bin/companion-local.mjs ./preview-data
```

首次输入：

```text
创建 微光
记录 纸鸢约定 | 下次一起选一张杏黄色宣纸
退出
```

重新运行同一条启动命令（使用同一目录），依次输入：

```text
继续
继续 1
来源
进展 我们已选定浅杏色
退出
```

不用记住关键词。输入“继续”让你选择最近 8 段可见经历。数字只对应本次列出的项目；也可以粘贴列表里的完整 ID，后者跨重启仍有效。记录、进展与更正都是你的明确输入。菜单选择/查看不会写入新的事实，也不会假装角色进行了对话或行动。

- `更正 编号 | 新内容`：当前只支持更正主经历一次。可见记录显示更正的来源，原内容与附属于原版本的进展被隐藏。更正后可以记录新的进展。
- `撤回 编号`：撤回主经历会隐藏它、更正和相关进展；粘贴单条进展的完整事件 ID 可以只撤回那一条。撤回不是物理删除，已经在终端显示的文字也不会消失。
- `来源 [编号]`：查看当前记录的操作者输入、时间和事件 ID。所选经历只在当前会话有效；重新启动后用“继续”重新选。
- `角色`、`帮助`、`退出`：查看唯一角色、命令或退出。

角色及记录仍只以 S3 的 `identity.json` 和 `journal.jsonl` 为准；体验目录标记不保存角色数据。记录标记为本机可见，但文件未加密，不要把体验目录提交、同步到公共位置，或把它用于正式 DSH 数据。这里不是自然语言聊天、情绪演出或后台执行模式。

## S3 headless role kernel

From the repository root, use Node v24.14.1 or newer. The Linux validation used Node v24.22.3. This standalone entry point uses synthetic data only and does not install or connect to a DSH host.

    (cd packages/character-core && node --test)
    node packages/character-core/bin/character-cli.mjs <synthetic-data-directory>
    node packages/character-core/bench/storage.mjs

The CLI records fictional experiences with FakeProvider and demonstrates restart, recall and logical withdrawal. The runtime-facing API is `src/index.js`. A trusted owner adapter supplies completed-turn evidence and current L1 HEAD. The core validates each message, span and candidate before append. Provider batches only admitted spans in one workspace and sensitivity class. The built-in HTTP adapter requires an explicitly selected IPv4 loopback route. Run the FakeProvider callbacks as trusted offline code. Close the core with `await core.close()` when the owner process stops using it.

The authority is `identity.json` and a hash-chained `journal.jsonl`. Cursor and L1 watermarks are local sidecars. Projection, recall and Dossier enforce the requested workspace and route. A missing workspace selects the authorized global view. Supply `l1Head` from the trusted host to enable linked episodes. The complete final XML is measured with a caller token meter or the documented offline estimate.

Owner-only `createArchive` stores a local read-only archive and `checkImport` refuses conflicting lineage. Use filtered `exportDossier` for an authorized portable state view. Raw archives contain original records and are for local custody.

See the [storage ADR](../../docs/adr/ADR-001-character-core-storage-and-m1-architecture.md) and [V1 evidence](../../docs/status/AI-BRAIN-V1-EXECUTION.md).

## Opt-in S3 activity sandbox (synthetic, trusted local operator)

Open a synthetic store with `{enableSandboxActivities: true}`, then use `core.sandboxActivities(workspaceId)`. `schedule()` picks a supported interest in a currently visible episode; it never executes it. The CLI below exposes the same bounded worker. Only a granted single-use read from the shipped astronomy/SQLite bundle can run. No free-form path, network request or provider is configured by these commands.

    node packages/character-core/bin/sandbox-activity.mjs <synthetic-dir> <workspace> schedule
    node packages/character-core/bin/sandbox-activity.mjs <synthetic-dir> <workspace> grant <task-id>
    node packages/character-core/bin/sandbox-activity.mjs <synthetic-dir> <workspace> run <task-id>
    node packages/character-core/bin/sandbox-activity.mjs <synthetic-dir> <workspace> diary <YYYY-MM-DD>

`revoke`, `pause`, `resume`, `cancel`, `retry`, `list`, and `read-diary` are also available. Missing input/denied work never becomes a completed receipt. A crashed read may be indeterminate and requires explicit retry **and** regrant. Diary dates use UTC. See the [S3 activity evidence](../../docs/status/AI-BRAIN-S3-ACTIVITY.md) for scope and limitations.

An explicitly started Linux timer can tick this same store while the chat CLI is closed:

    node packages/character-core/bin/sandbox-scheduler.mjs --synthetic <existing-synthetic-dir> <workspace> --ticks=12 --interval-ms=5000

It never grants permission, reads at most once per workspace per UTC day, and does not create a daemon or restart itself. A successful scheduled receipt automatically appears in that day's diary. The flag is operator opt-in, not a data classifier. Follow the [complete Linux synthetic walkthrough](../../docs/status/AI-BRAIN-S3-LINUX-SCHEDULER.md) to create the fixture, grant a single task, and inspect its receipt.

## Historical SQLite compatibility sandbox (not the S3 role authority)

**Status: historical experiment, not a second active role store or a production deployment.** This entry point uses a different synthetic SQLite database and is not a migration path between SQLite and S3. Do not point it at real DSH memory, use private production data, or deploy it as a service. The DSH integration / shared egress guard and real-model acceptance gates are still open.

## Run (Node 22.16 tested on Linux; Node with node:sqlite required)

From the repository root:

    node --test packages/character-core/brain.test.mjs
    node packages/character-core/cli.mjs

The historical entry point has a default path of ~/.ai-brain-sandbox/brain.sqlite. For an isolated check, explicitly set AI_BRAIN_DB to a new synthetic database path; do not use an existing role store. Never commit a database or WAL file.

Enter these lines in the CLI (use fictional information only):

    /chat normal 我们今天一起讨论了 SQLite
    /state
    /new
    /chat normal 你好
    /recall SQLite
    /events
    /journal 2026-12-07 Asia/Shanghai
    /allow 1
    /plan
    /tick
    /jobs
    /permissions
    /pause
    /quit

Use the current local date for the journal. Restart the CLI with the same DB path to verify identity and history. /correct ID text corrects an interaction; /withdraw ID logically retracts a source and blocks its dependent projections. /history DATE ZONE lists persisted diary revisions; invalidated revisions expose metadata only. /scope workspace:NAME selects an owner-controlled workspace, /scope global selects the global view. This is NOT multi-user access control.

The offline adapter is a deterministic fixture, not an LLM. /chat requires explicit normal, local_only or private classification. The last two are recorded locally and never supplied to the model adapter. This is explicit classification, not automatic secret detection.

## Independent worker

First use /allow N (0..10 successful local reads; default disabled). Close the chat CLI. From another terminal with the same database path:

    node packages/character-core/cli.mjs --worker --once

This executes at most one cycle and exits. Omitting --once starts a worker polling every 5 seconds until Ctrl+C. Set AI_BRAIN_TIMEZONE to a valid IANA zone (default UTC). The worker writes the current global diary revision idempotently. It does not backfill days when the process was offline; workspace journals are on demand. /pause disables reading, /cancel ID cancels pending jobs. The planner selects unread topics from two bundled texts; it is not general model-driven goal formation. A successful receipt contains the actual file length and SHA-256. No arbitrary files, network tools, or external side effects are granted. A crashed transaction may repeat a read but cannot duplicate committed activity. The running worker is the user's local process, not a hosted service.

## Model adapter (not authorized or validated against a real model)

No cloud route, API key, or paid service is configured. The /model command requires AI_BRAIN_MODEL_ENDPOINT (exact http://127.0.0.1:PORT/v1/chat/completions) and AI_BRAIN_MODEL_NAME. Do not use it until the owner verifies the local server and its data flow; a loopback endpoint could proxy to the cloud. One explicit command makes at most one bounded request, no retry/fallback/redirect. Model output is a subjective candidate, never a confirmed user fact or permission grant. The tests use a real loopback HTTP server returning fixture responses, not an LLM.

## Scope and limitations

- New identity/event/permission/job/diary tables use SQLite WAL/FULL. The event log is append-only through normal interfaces; state is recomputed. No production schema migration/version/hash-chain, backup/import or physical erasure protocol is delivered.
- Local owner API is trusted; no protection against a malicious local process or modified database/package files. Private data is not encrypted. Never use real sensitive data in this sandbox.
- Logical correction/withdrawal removes descendants from recall, state and diary views; historical raw content and stale diary rows remain in SQLite. Previously displayed or transmitted content cannot be revoked. The same owner can choose different workspaces; the guard filters projections and model envelopes, not access by multiple users.
- No real model behavior/identity switching or model calibration. Opinions/preferences/interests/relationship notes are candidate fields only; stable personality consolidation is disabled. Diary uses a deterministic template and labeled prior subjective reflections, not a generative diary. No model-based task selection, actual offline cognition, or consciousness claims.
- Existing DSH L1 Git ledger and host packages unchanged. No duplicate user-fact database introduced: sandbox interactions are source events, not formal L1 facts. L0 ingestion, L1 change/UNDO roots/watermarks, shared inferenceGuard, DSH client UI, actual first-send/retry/fallback/compaction/extraction paths and full old-package regression are not implemented/verified.
- Model outbound guard is only for this standalone adapter. The check cannot retract an already initiated request; concurrent revocation and provider forwarding are remaining risks. No provider-wide persisted budget; no real model is authorized. The fixed byte limits are not token/cost accounting.
- Linux Node 22 SQLite evidence is not Windows/Electron/DSH or production durability evidence. These older probe results are not release or merge acceptance evidence.

See [V1 execution record](../../docs/status/AI-BRAIN-V1-EXECUTION.md) for the acceptance matrix and review handoff.
