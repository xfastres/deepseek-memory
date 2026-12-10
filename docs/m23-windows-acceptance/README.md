# M2.3 Windows Acceptance Package (`e0be6c1`)

Redacted evidence from the 2026-12-10 Windows acceptance of Draft PR #19
(`feat/ai-brain-m23-workbench`) against installed DeepSeek Harness Desktop
`0.2.2-rc.5`.

**Purpose:** give another reviewer (human or GPT) everything needed to
audit what was tested, how it was loaded, and what passed / failed /
remained unverified — without production data, tokens, or credentials.

## Start here

1. [`ACCEPTANCE.md`](./ACCEPTANCE.md) — short pass/fail sheet
2. [`findings.md`](./findings.md) — root-cause notes (empty diary, withdraw path)
3. [`screenshots/`](./screenshots/) — left-rail Memory UI evidence
4. [`scripts/`](./scripts/) — isolated seed / host / withdraw helpers used on the machine
5. [`api-samples/`](./api-samples/) — redacted HTTP JSON snippets

## Scope boundaries (do not misread)

| In this package | Not in this package |
|---|---|
| Synthetic diary markers + episodes on `trusted-ws` | Production `~\.dsh` / live Host `:58856` |
| Isolated Web profile Host on `:3080` | Desktop native Electron GUI proof |
| Screenshots of left-rail「记忆」 | Real model calls / provider keys |
| S3 character retract evidence | Git ledger memory search/correct (ledger was empty) |

**Desktop GUI = unverified.** UI was driven against the isolated Web host
(`ELECTRON_RUN_AS_NODE=1` + `--profile web`). CLI rejects `--profile desktop`
outside the Electron carrier.

## Tested SHA

```
e0be6c193225c92bb6122b8b97b9af4011b4a69e
```

Matches PR #19 head / CI baseline at acceptance time (re-check before reuse).

## Plugin load path (isolated)

```text
--patch <accept>/overlay/m23-patch.yml
  → file://…/packages/dsh-memory/index.js
  → file://…/packages/dsh-memory/character-host.js
     config: workspaceEnabled, dailyDiaryEnabled, Asia/Shanghai, trusted-ws
```

See [`scripts/m23-patch.example.yml`](./scripts/m23-patch.example.yml).
Production `@local/dsh-memory` junction was **not** retargeted.

## Suggested GPT review prompt

Paste this with the package:

> Review `docs/m23-windows-acceptance/`. Confirm whether the evidence supports
> the PASS claims for left-rail Memory diary switching, shared-experience
> withdraw, offline diary markers, restart persistence, and workspace isolation.
> Flag anything that only proves Web Host rather than Desktop GUI, and any
> missing negative tests. Do not assume production Host `:58856` was involved.

## Local absolute paths (machine-specific)

Scripts still mention the Windows paths used during the run:

- Accept root: `F:\dsh-m23-accept`
- Candidate worktree: `F:\deepseek-memory\.agents\worktrees\m23-acceptance-e0be6c1`
- Desktop install: `F:\DsspSeekHarness`

They are evidence of the actual harness layout, not portable installers.
