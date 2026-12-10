# AI Brain M2.3: DSH Memory workbench candidate

This is an increment in the existing DSH plugin, not a second client. The UI
mounts in the existing Memory slot. A single character heading and diary-first
view separate everyday reading from Memory Management and Advanced Diagnostics.
The design uses the existing theme variables, text hierarchy, responsive
list/detail layout, visible focus, and progressive disclosure. Design reference:
[Apple HIG: Layout](https://developer.apple.com/design/human-interface-guidelines/layout),
[Typography](https://developer.apple.com/design/human-interface-guidelines/typography),
[Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars),
and [Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility).
No Apple assets are bundled.

## Data and controls

- The same local role identity and S3 journal remain authoritative. Daily
  calendar enrollment and per-date markers are journal entries, not a second
  store. Prose is derived from current visible sources. Correction and withdrawal
  affect fresh reads; previously displayed, copied, or exported bytes cannot be
  reclaimed. Revision hashes describe a projection, not a stored version browser.
- Date paging uses an exclusive day cursor. The date picker reads a chosen
  historic day without loading the entire archive. Day boundaries use the
  configured IANA timezone; existing markers keep their original timezone.
- Quiet dates may be backfilled from trusted enrollment. A backfilled entry is
  labelled as such and is not an external activity receipt. Offline intervals
  before enrollment are not silently filled. Workbench-only markers do not
  become prompt content. No additional model or provider is invoked.
- Character data requires the existing Cordis security context, a registered
  character workspace, a fixed host-selected workspace, a local HTTP request and
  a verified L1 read. The endpoint is read-only, does not select another
  workspace or model, and does not create an identity. It responds no-store.
  The configured `defaultWorkspaceId` must identify the same trusted workspace
  as the test conversation; opening the panel does not infer a scope from a URL
  or aggregate unrelated sessions. Pausing capture stops writes, not visible
  history reads.
- Default composition is unchanged. For isolated testing only, configure the
  existing sibling `dsh-character-host` with `workspaceEnabled: true` and
  `timeZone: Asia/Shanghai`; optionally add `dailyDiaryEnabled: true` to exercise
  enrollment and catch-up. Mount only with a synthetic identity and a separate
  DSH profile and data directories. Do not enable a real provider for this test.
  Legacy memory and diagnostic controls remain available if workspace is not mounted.

## Repeatable checks

```sh
node --test packages/character-core/test/diary-workbench.test.js
node --test packages/dsh-memory/test/host-http.test.mjs packages/dsh-memory/test/m23-ui-workspace.test.mjs
node --test packages/dsh-memory/test/*.test.mjs
npm test --prefix packages/character-core
node scripts/ai-brain-m2-3-archive-benchmark.mjs
```

The host HTTP suite uses actual loopback requests, S3 and a L1 ledger in temporary
directories with a fixture for DSH route registration. The UI suite executes
the real component's registration and interactions in a test harness. Neither
of these is evidence of a running installed DSH or a Desktop rendering. Before
release verify default landing, date switch across at least 16 dates, quiet-day
backfill, withdrawal, keyboard and narrow screen behavior within the real DSH
Memory panel on the exact revision, recording Windows Desktop separately from
isolated Web. No production M2 activation is part of this candidate.

The archive benchmark is in-process, warm S3: 400 dates and 100 synthetic
episodes. It alternates a recent page and a direct historical date, counting
50 reads per run. It intentionally does not benchmark browser painting, the
L1 fence, cold startup, or model quality. The old build had no equivalent
archive read; do not claim a speedup from this benchmark.
