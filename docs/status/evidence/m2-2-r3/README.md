# AI Brain M2.2-R3 — bounded implementation and measured evidence

Date 2026-12-09 · Model ChatGPT GPT-6.2 · Base main 09c5472a9ccadf11c203a9725565f1979730ef8a · Starting PR head 4c918cdb365ad4af6b5fcdeced1e1eea4d228100.
Partial implementation, NOT M2.3 acceptance, no main merge. Local Node 22.16.0; direct git DNS failed; repo modifications via GitHub contents API. No local full checkout, installed RC.5, actual model or independent agent was available.

## Actual changes and evidence

| Change | Commit | Evidence |
|---|---|---|
| Synthetic CLI opaque session IDs with 128 random bits; exact withdrawal target remains structured, literal command verb admitted as evidence | 855cfe100324b53fea730b5d61fc3f496d634e82 | Linux regression and new collision test |
| Regression generates a real journal event ID matching unchanged PII rule; malformed command rejected; actual subprocess withdrawal | 532ab8b58e3025ac3bd6dd92ace1e26904d68059 | [Linux raw job](https://github.com/xfastres/deepseek-memory/actions/runs/48288883490/job/148250773460) |
| Direct own-key host cursor lookup and skip repeated final status reads; public drain still returns status | 886922c0785794df0426c2b33adb1b064b74f5c7 | [Linux raw job](https://github.com/xfastres/deepseek-memory/actions/runs/48289107289/job/148251563608) |
| Async fixture deadline (30s default), cancellation and late result discarded, pending task preserved | c64536128affa080dee80151d57c67639af6cde4 | test defined; latest CI required |
| Host shutdown aborts evaluator before awaiting tail | ea9dd2e75b9c20122edc9ab6a32511b21192bc65 | code inspection; real host unverified |
| Core test timeout, cancellation, late completion, reopen/retry | 2908e83668d33de8a10e9c583cbcb01527a2e969 | latest CI required |

Original failure: [run 48255974428](https://github.com/xfastres/deepseek-memory/actions/runs/48255974428), job 148137656901, CLI subprocess stderr "secret or PII detected"; historical field and exact invocation not logged, cannot prove which path triggered it. Source: extractor-validator.validateTurn recursively checks message session_id and full text; CLI used randomUUID and raw withdrawal command containing ev- + 24 hex digits. Original shared detector unchanged. Copied exact phone regex in Node local synthetic experiment: 100000 random UUIDs, 106 hits; 100000 SHA-256-derived 24-hex IDs, 93 hits; proposed letter encoding, 0 hits / 100000 distinct. This is isolated regex evidence, not full PII or production reliability statistics.

Both Linux jobs above actually passed L0 7/7, DSH 433/433, Memory 58/58, Provider 98/98, CharacterCore 60/60 = 656/656, zero fail/skip. Both original warm S3 loopback and newly added PII-shaped event ID tests passed. Latest deadline patch needs separate CI evidence; Windows results for these changes not yet confirmed at documentation capture. No real DSH RC.5, model or user-experience acceptance.

## Measured performance (local Node 22.16.0, 200 iterations per scale)
Same generated object and lookup keys, before Object.values().filter(), after Object.hasOwn() + direct lookup, no I/O or JSON parse. Unit milliseconds. Timing of very short operations is noisy; ratios not end-to-end throughput.

| Cursor tasks | P50 before / after | P95 before / after | P99 before / after |
|---:|---:|---:|---:|
| 100 | .004547 / .000390 | .022914 / .012840 | .078938 / .018899 |
| 1000 | .012328 / .000460 | .037737 / .013270 | .053590 / .017506 |
| 10000 | 2.481059 / .000311 | 4.621015 / .000511 | 5.667959 / .000661 |
| 100000 | 48.602621 / .000721 | 67.511452 / .001372 | 82.520745 / .001752 |

Lookup enumeration O(KN) -> expected O(K), K host jobs and N historical cursor rows. Whole sidecar parse/rewrite, projection, per-task validation and lock acquisition remain. No claim of end-to-end 100x; cold/warm complete system, CPU, memory, disk, token, model call counts and costs NOT measured. Synthetic microbench can be reproduced with:
```js
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
let sink=0;
for(const size of [100,1000,10000,100000]){
 const turns=Object.fromEntries(Array.from({length:size},(_,i)=>{const key='key-'+i;return [key,{key,anchorEventId:'anchor-'+i,status:'pending',event_ids:[]}];}));
 const keys=Object.keys(turns);
 const old=key=>Object.values(turns).filter(task=>task.anchorEventId&&task.key===key);
 const next=key=>Object.hasOwn(turns,key)?[turns[key]].filter(task=>task?.anchorEventId&&task.key===key):[];
 for(const key of [keys[0],keys.at(-1),'missing'])assert.deepEqual(old(key),next(key));
 for(let i=0;i<20;i++){old(keys[i%size]);next(keys[i%size]);}
 const measure=fn=>{const times=[];for(let j=0;j<200;j++){const start=performance.now();const result=fn(keys[(j*7919)%size]);times.push(performance.now()-start);sink+=result.length;}times.sort((a,b)=>a-b);return [.5,.95,.99].map(p=>times[Math.ceil(times.length*p)-1]);};
 console.log(size,measure(old),measure(next));
}
console.log(sink);
```

## Product mechanisms verified, implementation status
Read R2 research document and official sources: [OpenAI Dreaming](https://openai.com/index/chatgpt-memory-dreaming/), [Claude Code lifecycle](https://code.claude.com/docs/en/how-claude-code-works), [Claude hooks](https://claude.com/resources/articles/how-to-configure-hooks), [Muse data](https://www.meta.com/help/superintelligence/2225571704857152/), [Muse activity and permissions](https://www.meta.com/gu-in/help/superintelligence/1385290430137537/), [Hermes source prompt builder](https://github.com/NousResearch/hermes-agent/blob/main/agent/prompt_builder.py). Dreaming background synthesis: retain existing evidence-backed growth pipeline, not newly implemented. Claude lifecycle: bounded async evaluator and host cancellation implemented candidate. Muse identity/Soul/memory and activity log: direction only, no new UI. Hermes stable/dynamic prompt separation and demand recall: retain existing compiler and S3, no new prompt assembly implemented. No claims about proprietary internal algorithms.

## Review findings and priority
- P0/P1: warm host historical derived context unresolved. verifyBeforeSend validates only currently dispatched compiled record; old derived messages may survive compression/restart. Actual host attribution needed; cannot safely delete based solely on content strings. Fresh session is operational mitigation, not security repair. No main merge.
- P1: durable cross-process claim/lease, bounded persistent retries and poison-task isolation unresolved; timeout is asynchronous and cannot preempt synchronous JS or force noncooperative fixture side effects. Existing commit-time anchor validation preserved. Disable while evaluating and L0 replay before owner append remain open. No exactly-once claim.
- P2: CharacterStore warm cache already avoids journal re-read if stat stamp unchanged; loadSnapshot still recomputes projection, so a verified derived index may help. Do not replace authoritative journal or cache time/visibility-dependent state without invalidation proof. Whole cursor JSON I/O still scales linearly. No new queue, vector DB, role store, or UI introduced; these are deferred, not proven valueless.
- User experience: actual role semantic/personality improvements, autonomous diary narrative and host UI not delivered. Existing host-experience inspect/seal-day remain usable only in isolated synthetic stores; do not enable production. Use existing R2 acceptance script --growth in isolated RC.5 with synthetic data only, exact installed target and Git executable. Review actual full wire history before claiming withdrawal.
- Independent review: same-agent source review and actual CI evidence only, no independent reviewer invocation. Limited audit, not complete production codebase review. No additional owner decision required for currently authorized repairs; real cloud model remains separately unauthorized.

## Admission
M2.3 NO-GO. Production M2 remains disabled, S0-5 untouched, no user private data or external model calls. Need final exact-head Linux/Windows CI, true host historical withdrawal and safe recovery, bounded persistent task lifecycle and L0 replay, real RC.5 growth continuity and evidence. Separate real-model approval remains necessary. This document records measured partial work, not all requested deliverables.
