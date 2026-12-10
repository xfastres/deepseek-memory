# Task Plan: M2.3 Memory Page Windows Acceptance

## Goal
On Windows with installed DSH Desktop, accept PR #19 (`e0be6c1`) left-rail Memory page: diary date switch, shared-experience withdraw, daily-diary offline markers, restart persistence, and legacy memory entry regression. Deliver acceptance sheet with SHA, versions, load path, and screenshot/recording.

## Current Phase
Phase 5 (delivery)

## Phases

### Phase 1: Requirements & Discovery
- [x] Confirm remote PR #19 HEAD remains `e0be6c1` (no newer commits)
- [x] Independent worktree checkout of test SHA
- [x] Read M2.3 acceptance doc and plugin load path facts
- [x] Record environment versions and DSH install facts
- **Status:** complete

### Phase 2: Isolated Test Host Setup
- [x] Create isolated DSH_HOME / memory / character dirs (not under production `.dsh`)
- [x] Mount candidate `@local/dsh-memory` + `dsh-character-host` via `--patch` file URLs from worktree
- [x] Seed synthetic identity + multi-day diary + second workspace for isolation proof
- [x] Launch isolated Web host (`ELECTRON_RUN_AS_NODE` + `--profile web`); Desktop native unmarked
- **Status:** complete

### Phase 3: Memory Page Operations
- [x] Diary date switch (today / adjacent / 15-days-ago archive)
- [x] Open shared experience and withdraw; confirm diary+source gone
- [x] Daily-diary offline markers and restart persistence
- [x] Regress diagnostics / manage entry (ledger search/correct N/A — empty ledger)
- **Status:** complete

### Phase 4: Evidence Capture
- [x] Redacted screenshots (left Memory → switch date → shared experience → after withdraw)
- [x] Collect redacted logs and repro steps
- **Status:** complete

### Phase 5: Delivery
- [x] Write acceptance sheet (SHA / versions / load path / per-item results)
- [x] Deliver to user
- **Status:** complete

## Decisions Made
| Decision | Rationale |
|----------|-----------|
| Test SHA = `e0be6c193225c92bb6122b8b97b9af4011b4a69e` | After fetch, PR #19 head matches CI baseline; no newer commits |
| Worktree = `F:\deepseek-memory\.agents\worktrees\m23-acceptance-e0be6c1` | Do not switch/overwrite user main |
| Do not retarget production desktop junction | Production profile points at main `packages/dsh-memory`; acceptance uses isolated home + `--patch` |
| CLI cannot boot `--profile desktop` | Rejected outside Electron carrier; isolated GUI = Web profile + mark Desktop unverified |
| Empty diary root cause | Needed `sandbox_diary` markers + past `occurred_at`; catch-up does not create today |

## Errors Encountered
| Error | Resolution |
|-------|------------|
| PowerShell here-string broke probe scripts | Write probe `.js` with `write` tool |
| Production `dsh_memory_ping` hits `~\.dsh\dsh-memory` | Expected; not acceptance host |
| Seed via `sandboxActivities()` disabled | Use journal + `reconcileDailyDiary` / `readDiaryWorkbench` |
| `diary:null` / empty archive | Rewrote seed: enroll + catch-up + explicit day markers + past stamps |
