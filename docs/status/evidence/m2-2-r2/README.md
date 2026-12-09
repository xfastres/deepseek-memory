# Evidence status

Initial actual CI: https://github.com/xfastres/deepseek-memory/actions/runs/48254122826 (Linux L0 7/7; DSH Memory 432/433; teardown SQLite failure in new test; remaining steps skipped). This is a failed run, not release evidence. No real DSH test executed.

## Actual Linux CI evidence (Node 24.16.0)

| Commit | Run / job | L0 | DSH | Memory | Provider | CharacterCore | Result |
|---|---|---:|---:|---:|---:|---:|---|
| c251a2557f7bad468d5419ad16ee8800332363e2 | [48254618586 / 148133155906](https://github.com/xfastres/deepseek-memory/actions/runs/48254618586/job/148133155906) | 7/7 | 433/433 | 58/58 | 98/98 | 57/57 | 653 passed; 0 fail/skip |
| 4de3a62531b312127f42cd122a29d9e79047019a | [48255099942 / 148134747348](https://github.com/xfastres/deepseek-memory/actions/runs/48255099942/job/148134747348) | 7/7 | 433/433 | 58/58 | 98/98 | 58/58 | 654 passed; 0 fail/skip |
| 026b8661f2ae2198eff0766c9d22d5dd72a6ee33 | [48255410497 / 148135787958](https://github.com/xfastres/deepseek-memory/actions/runs/48255410497/job/148135787958) | 7/7 | 433/433 | 58/58 | 98/98 | 58/59 | 654 passed; 1 failed; 0 skipped |

Failure in run 48255410497: `P0 and serialized XML budgets survive long names, 8000 ASCII and pseudo-role delimiters` at `policy.test.js:135`; TypeError reading filter of undefined at `context-compiler.js:118`. Fixed subsequently; final SHA needs own CI. CI covers isolated test host, synthetic Provider, real filesystem and loopback HTTP; not installed DSH RC.5 or a real model.
