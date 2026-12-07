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
