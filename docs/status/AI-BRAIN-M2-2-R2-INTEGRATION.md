# AI Brain M2.2-R2 — host evaluation integration candidate (partial)

Base: 09c5472a9ccadf11c203a9725565f1979730ef8a. Production M2, S0-5, cloud evaluation and stable-personality auto-consolidation remain disabled.

## Implemented source increment
- Trusted programmatic fixture injection into existing character host plugin; no endpoint or cloud configuration.
- Existing owner-recorded L0 episode anchors the existing persistent extraction cursor. Fixture sees classified admitted spans and anchor ID. Host accepts appraisal, interest, opinion and narrative-only relationship candidates; all depend on anchor. No extra episode/control event.
- Host-only cursor draining is separate from legacy generic drain; provider failures remain retryable; commit-time visibility check cancels revoked/hidden/corrected anchors. Existing S3 journal idempotency and projection are reused. Adapter schedules evaluation outside normal pre-step/chat dispatch and resumes existing queued tasks on open.
- Existing diary marker/projection is retained; no autonomous or scheduled new diary generator.

## Evidence level
New isolated host test is a test definition, not a passing result until executed. It covers failure/retry, one episode, derived interest/relationship, and withdrawal. It is NOT a real DSH host or actual model test.

## Known incomplete / blockers
Local container Git cannot resolve github.com; installed Node is 22.16.0, not target 24. No local clone, real DSH binary or full regression was executed in this environment. Existing PR CI is the next execution path. Real DSH Web fixture injection/HTTP attribution remains unverified. No historical context repair, real-model approval/runner, daily trigger, growth/affect lifecycle evidence or new user experience entry has been completed.
Durability: the host now persists an awaiting-anchor intent before the owner append. On resume, only an actual matching S3 owner episode may bind the intent. If interrupted before the owner append itself commits, L0 replay/reconciliation is still required; this patch does not fabricate an owner event from the sidecar. Provider retries may be repeated across processes, though cursor/journal commits are idempotent; no claim of exactly-once evaluation. Arbitrary fixture function is trusted programmatic code, not sandboxed; do not install arbitrary fixtures or use real/private user data. Failed prepared tasks are isolated but remain retryable; no bounded timeout or poison-task quarantine yet. Existing historical outbound withdrawal issue remains an open blocker; do not merge based on this candidate.

## First actual CI result
Linux Node 24: L0 7/7, DSH Memory 432/433. Run 48254122826 job 148131497554 failed in newly added test teardown: SQLite `unable to open database file` because the test temporary directory was removed before adapter close. The next patch closes the host in `finally` before temporary-directory cleanup and adds affect/HTTP assertions. Those additional assertions still require execution.

## Second CI result (before durable-intent patch)
Run 48254618586 Linux job 148133155906: Node 24.16.0, L0 7/7, DSH 433/433, Memory 58/58, Provider 98/98, CharacterCore 57/57: total 653/653, no failures or skips. New isolated-host fixture test with dual emotions and actual loopback HTTP passed. Windows and the subsequent intent patch require separate CI evidence.

## Real DSH rerun entry and UTC diary inspection
The existing isolated RC.5 host harness has an explicit `--growth` mode, mounting a separate programmatic FakeProvider wrapper for its exact synthetic aurora/cedar prompts. Existing M2.1 checks remain in place. New checks wait for appraisals before next turns, assert marker presence/absence in actual HTTP, and fail if stale derived affect remains anywhere in the warm post-withdrawal wire request. Per-message metadata/digests are captured at host and receiver, exact matches only; unknown attribution stays unknown. No string deletion or history mutation. This script has not run against installed RC.5 in the current environment. Until proven, use a fresh session after withdrawal; this is an operational restriction, not a verified in-code historical context repair.

Windows (existing isolated runner):

    $git = (Get-Command git.exe).Source
    node scripts/ai-brain-m2-1-host-acceptance.mjs 'F:\DsspSeekHarness' $git --growth

Linux: Node 24.14.1+, exact installed @deepseek-ai/dsh@0.2.2-rc.5 absolute directory, explicit Git executable, disposable loopback-only network namespace (the script refuses a non-isolated namespace). Same command with Linux paths and --growth.

Local synthetic store inspection and explicit idempotent UTC diary seal (existing S3 identity required):

    node packages/character-core/bin/host-experience.mjs <isolated-character-dir> <workspace-id> inspect
    node packages/character-core/bin/host-experience.mjs <isolated-character-dir> <workspace-id> seal-day <YYYY-MM-DD>

No separate diary database, scheduler, model narrative or automatic system service. Output is existing projection; command source is not yet executed. Learned interest and latest relationship reflection are now eligible for budgeted context compilation with source-event dependencies. Full regression of this change required.

## Scope and validation notes
Workspace-scoped inspection omits cursor metadata from other workspaces (legacy terminal tasks without scope are hidden). Added repeated UTC day sealing/withdrawal and scoped cursor assertions. The CLI does not provide a real-model narrative; it reads the current S3 projection. Model approval remains separately blocked: no cloud evaluator exists in this increment; select provider/endpoint/model, approve synthetic-only prompt schema, request and output token hard caps and a price-verified cost ceiling, no retries/fallback, guarded route and temporary credential lifecycle before building or running the real-model acceptance path.

## Subsequent CI and compatibility repair
Linux run 48255099942 (job 148134747348, 4de3a62531b312127f42cd122a29d9e79047019a): 654/654 passed, zero failures/skips, including durable intent recovery. Linux run 48255410497 (job 148135787958, 026b8661f2ae2198eff0766c9d22d5dd72a6ee33): L0 7/7, DSH 433/433, Memory 58/58, Provider 98/98, CharacterCore 58/59. Existing P0 XML-budget test failed because the minimal projection omits `usable`. Repair treats absent usable evidence as empty, excludes learned interests without source evidence, and retains innate interests. Original tests are unchanged; final candidate CI must be verified separately.

Remaining exit gates: real RC.5 run, full warm-history derived context withdrawal, OS process crash before base episode append (L0 replay), semantic episode understanding, repeated real-host growth-candidate evidence, narrative diary generation, bounded evaluator lifecycle, and actual guarded real-model runner. These are not claimed complete. No real-model calls or main merge.
