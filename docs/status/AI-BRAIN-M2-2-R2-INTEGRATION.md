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
Durability gap: crash after owner episode append and before cursor enqueue requires replay/reconciliation (not implemented). Provider retries may be repeated across processes, though cursor/journal commits are idempotent; no claim of exactly-once evaluation. Arbitrary fixture function is trusted programmatic code, not sandboxed; do not install arbitrary fixtures or use real/private user data. Failed prepared tasks are isolated but remain retryable; no bounded timeout or poison-task quarantine yet. Existing historical outbound withdrawal issue remains an open blocker; do not merge based on this candidate.

## First actual CI result
Linux Node 24: L0 7/7, DSH Memory 432/433. Run 48254122826 job 148131497554 failed in newly added test teardown: SQLite `unable to open database file` because the test temporary directory was removed before adapter close. The next patch closes the host in `finally` before temporary-directory cleanup and adds affect/HTTP assertions. Those additional assertions still require execution.
