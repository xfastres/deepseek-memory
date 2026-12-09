# M2.2 evidence index

- Verified GitHub baseline: 235f048ede7d1faae56476a47b2f9dcb7ad646ec.
- Current environment probe: git ls-remote failed with "Could not resolve host: github.com"; local Node v22.16.0, below package requirement >=24.14.1.
- Source access and commit writes used the GitHub connector. No local clone or package execution occurred.
- The M2.2 synthetic test emits actual phase snapshots via TAP diagnostics when executed by CI. Run links and results must be recorded from the exact PR head after completion.
- No raw M2.2 host HTTP capture, real model output, or passing test logs claimed here. Prior M2.1 logs are historical evidence only.

## Verified Linux CI

- Source: [run 48244510689, Linux job 148099533350](https://github.com/xfastres/deepseek-memory/actions/runs/48244510689/job/148099533350)
- Tested PR head: `e1c38840a3ff9a74efce8d2ad3eeb81b993a9d70` (subsequent evidence-only commits do not change tested code).
- L0 7/7, DSH Memory 432/432, Memory Engine 58/58, L1 Git Ledger 98/98, CharacterCore 57/57. Total 652/652, zero failures or skips.
- [Verbatim selected log lines](linux-ci-48244510689-excerpt.log) contain actual four-phase synthetic scenario diagnostics. Full original job log remains on GitHub Actions.

## Historical M2.1 warm-context attribution

Re-read the actual historical `docs/status/evidence/m2-1/real-dsh-rc5-windows-acceptance.json`. Boot1 turn1 L0 seq 9 is user-authored and contains the aurora keyword. Turn2 seq 24 and blocked turn3 seq 33 are runtime-context messages with character card/state and the keyword. Turn4 seq 42 is the latest runtime-context and no longer has the keyword, but the third full HTTP request still does. This proves the keyword exists in both original L0 and previously persisted derived context; the retained evidence has only aggregate wire booleans, so it cannot determine which older message actually traveled. Do not mark warm-session historical withdrawal as resolved. Headless boot3 had no rpcId and both required plugins were pending; zero S3 writes does not establish active-plugin headless behavior. No M2.2 real host run is claimed.
