# Findings

## Environment
- PR #19 head still `e0be6c193225c92bb6122b8b97b9af4011b4a69e`.
- Desktop 0.2.2-rc.5; isolated acceptance Host uses ELECTRON_RUN_AS_NODE + `--profile web` on :3080.
- Plugin via `--patch` file:// inserts of worktree packages; production junction untouched.

## Diary projection
- Authoritative markers are journal `sandbox_diary` (workbench audience for catch-up).
- Catch-up loop is `d < today` — today requires explicit `reconcileDailyDiary({ day })`.
- Episode `occurred_at` must not be in the future relative to reconcile `now`.

## Withdrawal
- Shared-experience retract is S3 owner `amendment` op `retract`, not `/api/dsh-memory/retract` (that path is Git ledger memories).
- After retract, diary paragraphs collapse to empty-day prose and source list clears; experience list drops the episode.

## Isolation
- `other-ws` leak marker never appears in trusted workspace API or UI.

## Desktop gap
- Cannot claim Desktop GUI: CLI rejects desktop profile; no isolated Electron window without RUN_AS_NODE.
