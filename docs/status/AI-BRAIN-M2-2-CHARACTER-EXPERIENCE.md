# AI Brain M2.2 — Character experience (incremental candidate)

Base: `235f048ede7d1faae56476a47b2f9dcb7ad646ec`.
Branch: `feat/ai-brain-m2-character-experience`. Status: partial implementation, not release-ready.
M2.1 historical evidence is not M2.2 acceptance.

## Implemented in this candidate

- Reuse the existing S3 journal, validated extraction cursor, FakeProvider contract, growth and affect projections. No second character store or change to authority.
- DSH verified completed-turn ingestion ignores only the existing exact greeting class. Non-greeting inputs still use the M2.1 literal user-account capture; no semantic understanding claim. Preserve existing event IDs and idempotency fingerprint compatibility.
- Trusted host diary-only entry uses the existing UTC S3 diary marker and does not enable or return sandbox activity authority. The host seals an eligible turn's UTC date; private turns and future days are not sealed. Diary failure is reported separately from the committed episode, and another eligible turn or explicit diary retry can seal the day. No unattended scheduler installed.
- Host-facing diary projection includes receipt-backed completed activities and typed subjective reflections, with raw receipt hashes excluded. The host's budgeted summary keeps its existing limited fields and explicitly labels recorded accounts, inferences and subjective experiences. Local-only markers remain invisible on remote routes; retraction and workspace filtering reuse S3 projection.
- Standalone executable synthetic scenario exercises exact greeting skip, replay idempotency, cross-session evidence, two fixture model labels, mixed emotions and decay, three repeated growth signals across multiple dates, interest and relationship narrative, opinion, diary read, close/reopen, and owner withdrawal. It asserts rather than fakes results. This is not a real DSH lifecycle or model behavior test.

## Run

Requires Node >=24.14.1 (CI uses 24.16.0). From repository root:

    node scripts/ai-brain-m2-2-experience.mjs
    node --test packages/character-core/test/m2-character-experience.test.js
    node --test packages/l0-conversation/test/*.test.js
    node --test packages/dsh-memory/test/*.test.mjs
    npm test --prefix packages/memory-engine
    npm test --prefix packages/provider-git-ledger
    npm test --prefix packages/character-core

The standalone script accepts no data-directory argument, creates a temporary synthetic store, emits actual state/context/diary snapshots, and removes the store after completion. The test writes the phase snapshots to TAP diagnostics. For full regression use the existing GitHub Actions AI Brain S0 regression workflow, with the provider SDK installed as in CI.

## Evidence status

GitHub source changes are committed. The current execution container could not resolve github.com for git clone and has Node 22.16.0; no full local package test or real DSH host run has been performed here. CI must be checked on the actual candidate SHA. See [evidence index](evidence/m2-2/README.md). Do not treat a scheduled workflow or a test definition as a passing test.

## Remaining gaps

- Host semantic extraction, cross-turn deduplication of semantically repeated events, actual model appraisals, importance calibration and hypothesis handling beyond existing labels remain open.
- Model switching here is fixture-provider metadata and source continuity only; real model output, active real headless host, full real Web multi-session/OS restart and Electron GUI acceptance are open.
- UTC diary seal/read is retained for compatibility; configurable IANA zones, autonomous daily triggering on inactive days, full narrative journal and explicit crash-recovery evidence for diary writes are open.
- Warm-session historical-context withdrawal attribution remains open. Do not treat keyword presence alone as a leakage verdict. Distinguish original L0 history, persisted runtime-context, compaction, older S3 projection and tool outputs using isolated HTTP capture before any production enablement.
- Relationship narrative and interest candidates are not a fully autonomous persona. Core automatic stable personality changes remain off.
- No production M2, S0-5, extraction allowlist change, real user conversation/credential access or cloud inference is authorized.

## Proposed next real-model acceptance (NOT authorized, no calls made)

Use a single explicitly owner-selected provider/model first, then a second only for a cross-model comparison. Use fresh synthetic data only: fictional comet atlas, synthetic S3 identity/card, budgeted visible episode summaries, synthetic mood and interaction context. No real L0 history, L1 content, private diary, receipts, paths, identifiers from real workspaces or secrets. Reuse actual egress guard and provider route verification; inspect final request body at a loopback receiver before any remote transmission. Request separate authorization for provider, endpoint, model and exact spend: proposed maximum 12 requests total, max 1024 input and 256 output tokens per request, no automatic retry/fallback; hard cost ceiling USD 1, subject to owner/provider confirmation and verified pricing. No capability to enable production; use isolated environment and ephemeral approved credentials only, remove credentials and isolated config/store after the run. Do not execute if effective budget/egress enforcement is not verified.

M2.3 entry: not yet established. Finish remaining M2.2 mechanism/host regressions and independently decide the real-model acceptance authorization.
