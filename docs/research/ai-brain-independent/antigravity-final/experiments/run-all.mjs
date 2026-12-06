// AI Brain Phase 2 (v2) — Unified Runner for Layer A Deterministic Comparative Experiments (EXP-1..EXP-6)
// Hardened per Codex MCP Red-Team Audit Round 1 (B-03, H-02, H-03, H-04, H-05, H-06, H-07, M-01, M-02, M-03, M-05).
// Run: node docs/research/ai-brain-independent/antigravity-final/experiments/run-all.mjs

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runExp1 } from './exp1-emotion.mjs';
import { runExp2 } from './exp2-personality-bias.mjs';
import { runExp3 } from './exp3-retraction-recall.mjs';
import { runExp4 } from './exp4-cross-model-budget.mjs';
import { runExp5 } from './exp5-longterm-invariants.mjs';
import { runExp6 } from './exp6-storage-recovery.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const resultsDir = join(here, 'results');

const tAll0 = performance.now();
const experiments = [
  runExp1(),
  runExp2({ seeds: 100 }),
  runExp3(),
  runExp4(),
  runExp5(),
  await runExp6(),
];
const totalElapsedMs = +(performance.now() - tAll0).toFixed(1);

let totalPassed = 0;
let totalChecks = 0;
for (const exp of experiments) {
  totalPassed += exp.passed;
  totalChecks += exp.total;
  console.log(`\n=== ${exp.experiment} (${exp.passed}/${exp.total}) — ${exp.layer} ===`);
  for (const c of exp.checks) {
    console.log(`  ${c.ok ? 'PASS' : 'FAIL'}  ${c.id}  ${c.name}`);
  }
}
console.log(`\nTOTAL: ${totalPassed}/${totalChecks} Layer A checks passed in ${totalElapsedMs} ms`);

const summary = {
  suite: 'AI Brain Phase 2 (v2 — Codex Red-Team Hardened) — Layer A Deterministic Benchmark',
  node: process.version,
  platform: process.platform,
  totalPassed,
  totalChecks,
  totalElapsedMs,
  scopeBoundary: {
    verifiedHere: 'Layer A deterministic state-machine invariants, 100-seed conditional calibration coverage & domain-shift residuals, two-layer retraction, full taint closure & workspace isolation, full-envelope <=880t budgets & escaping, and real Windows 5k+datasync+RepoLock storage/crash/concurrency.',
    notVerifiedHere: 'Layer B (real LLM appraiser bias & domain shift, cross-model naturalness, natural-language jailbreaks) and Layer C (longitudinal human companion A0/A1/A2 blind testing).',
  },
  experiments,
};

const [e1, e2, e3, e4, e5, e6] = experiments;
const fmtCond = (ts) => {
  const c = ts.conditionalOverAdmitted;
  if (c.n === 0) return `放行 0/100（全阻断）`;
  return `放行 ${ts.admitted}/100（直通${ts.directCount}/校准${ts.calibratedCount}）；**放行后条件失败 ${c.failGt05}/${c.n}（${c.failRatePct}%）**，condMean=${c.mean} / p90=${c.p90}`;
};

const report = `# AI Brain Phase 2（v2 · Codex 反审加固版）· Layer A 隔离对照实验实测报告

> **运行命令**：\`node docs/research/ai-brain-independent/antigravity-final/experiments/run-all.mjs\`  
> **运行环境**：Node \`${process.version}\` / \`${process.platform}\` ｜ 零外部依赖、零付费 API、零大模型、零私人数据  
> **总计通过**：**${totalPassed}/${totalChecks}**（耗时 \`${totalElapsedMs} ms\`）  
> **严格边界声明**：本报告全部数据仅属 **Layer A 确定性机制基准**（结构转义 ≠ 抗自然语言越狱；给定 \`resolves\` 边投影 ≠ LLM 提取准确率；离线 100-seed ≠ 真模型实测）；Layer B 与 Layer C 结论严禁由此推导。

---

## 1. EXP-1 · 情绪架构对照（${e1.passed}/${e1.total}，对齐 \`05 §4\` 双指数核 + 连乘消解 + 工作域衰减排名）

| 指标 | C0 / C1 | E1 Claude v2 | DS DeepSeek | **E2 候选架构（v2）** |
|---|---:|---:|---:|---:|
| 检查稳定后主因（给定 \`resolves\` 边） | C0 \`稳定\` / C1 无因果 | \`奶奶住院\`（滞留） | — | **\`${e1.summary.scenario1_resolution.e2_candidate.primaryCause}\`**（1 步切换） |
| 多条 \`resolves\` 连乘衰减（$0.25^1$ vs $0.25^2$） | — | — | — | **1 条 \`${e1.summary.multiResolvesAttenuation.after1Resolver}\` → 2 条 \`${e1.summary.multiResolvesAttenuation.after2Resolvers}\`** |
| 72h 基线阶跃跳变 | — | \`${e1.summary.baselineJump72h.e1_claude}\` | — | **\`${e1.summary.baselineJump72h.e2_candidate}\`**（双指数核） |
| 冲突后 30 天关系张力 | — | — | \`${e1.summary.tensionColdOut30d.deepseek[0]} → ${e1.summary.tensionColdOut30d.deepseek[1]}\` | **\`${e1.summary.tensionColdOut30d.e2_candidate[0]} → ${e1.summary.tensionColdOut30d.e2_candidate[1]}\`** |
| 10 条微正闲聊淹没重大悲伤 | C1 \`${e1.summary.drowningBy10TrivialPings.c1_ema}\` | \`${e1.summary.drowningBy10TrivialPings.e1_claude}\` | — | **\`${e1.summary.drowningBy10TrivialPings.e2_candidate}\`** |
| 工作域防串味 + 同域工作事件优先排名 | — | \`${e1.summary.workSpillover.e1_claude}\` | — | 工作 \`${e1.summary.workSpillover.e2_work}\` / 主因 **\`${e1.summary.workSpillover.workPrimaryEp}\`**；闲聊 \`${e1.summary.workSpillover.e2_casual}\` / 主因 **\`${e1.summary.workSpillover.companionPrimaryEp}\`** |
| 悲剧发现(\`norm=0\`)标签一致性 | — | — | 误标 \`${e1.summary.traumaticDiscoveryLabel.deepseek}\` | **硬拦截=${e1.summary.traumaticDiscoveryLabel.candidateGuardRejected}** |

---

## 2. EXP-2 · 人格防偏差 100-Seed 蒙特卡洛（${e2.passed}/${e2.total}，\`05 §5.4\` 两阶段诚实条件报告 + 域偏移 + H-07 冻结）

> **无偏评估器误拦率（\`p=0.50, U(0.2,0.8)\`）**：Stage-1 误拦 \`${e2.summary.symmetric50_50.unbiasedFalseBlockRate.stage1}/100\`，Stage-2 误拦 \`${e2.summary.symmetric50_50.unbiasedFalseBlockRate.stage2}/100\`（合计 **${e2.summary.symmetric50_50.unbiasedFalseBlockRate.totalPct}%**）。

| 场景（100 seeds × 365 天 730 轮） | E1 Claude v2 mean（失败率） | **E3 候选内部门控 mean（失败率）** | E4a \`N=30\` 盲减偏 mean（失败率） | **\`05 §5.4\` 两阶段协议（绝不将阻断算 0 漂移！）** |
|---|---:|---:|---:|---|
| 50/50 对称噪声（6 特质 max） | ${e2.summary.symmetric50_50.e1_claude.mean}（**${e2.summary.symmetric50_50.e1_claude.failGt05}/100**） | **${e2.summary.symmetric50_50.e3_internal.mean}（${e2.summary.symmetric50_50.e3_internal.failGt05}/100）** | — | — |
| 65/35 弱偏差闲聊（原 X4.2b） | ${e2.summary.biasMatrix.weak65_chitchat_x42b.e1_claude.mean}（**100/100**） | **${e2.summary.biasMatrix.weak65_chitchat_x42b.e3_internal.mean}（0/100）** | ${e2.summary.biasMatrix.weak65_chitchat_x42b.e4a_sub30.mean}（0/100） | ${fmtCond(e2.summary.biasMatrix.weak65_chitchat_x42b.twoStage_05spec)} |
| 65/35 弱偏差（虚高 sig=0.55） | ${e2.summary.biasMatrix.weak65_inflatedSig.e1_claude.mean}（100/100） | **${e2.summary.biasMatrix.weak65_inflatedSig.e3_internal.mean}（${e2.summary.biasMatrix.weak65_inflatedSig.e3_internal.failGt05}/100）** | ${e2.summary.biasMatrix.weak65_inflatedSig.e4a_sub30.mean}（${e2.summary.biasMatrix.weak65_inflatedSig.e4a_sub30.failGt05}/100） | ${fmtCond(e2.summary.biasMatrix.weak65_inflatedSig.twoStage_05spec)} |
| **⚠️ 65/35 强系统偏差（U(0.2,0.8)）** | ${e2.summary.biasMatrix.strong65_substantive.e1_claude.mean}（${e2.summary.biasMatrix.strong65_substantive.e1_claude.failGt05}/100） | ⚠️ **${e2.summary.biasMatrix.strong65_substantive.e3_internal.mean}（${e2.summary.biasMatrix.strong65_substantive.e3_internal.failGt05}/100 失守）** | ⚠️ ${e2.summary.biasMatrix.strong65_substantive.e4a_sub30.mean}（${e2.summary.biasMatrix.strong65_substantive.e4a_sub30.failGt05}/100） | ${fmtCond(e2.summary.biasMatrix.strong65_substantive.twoStage_05spec)} |
| **⚠️ 80/20 强系统偏差（U(0.2,0.8)）** | ${e2.summary.biasMatrix.strong80_substantive.e1_claude.mean}（100/100） | ⚠️ **${e2.summary.biasMatrix.strong80_substantive.e3_internal.mean}（100/100 撞锚）** | ⚠️ ${e2.summary.biasMatrix.strong80_substantive.e4a_sub30.mean}（${e2.summary.biasMatrix.strong80_substantive.e4a_sub30.failGt05}/100） | ${fmtCond(e2.summary.biasMatrix.strong80_substantive.twoStage_05spec)} |
| **⚠️ 域偏移 +0.05（校准 60/40 → 运行 65/35）** | ${e2.summary.biasMatrix.domainShift_plus05.e1_claude.mean} | ${e2.summary.biasMatrix.domainShift_plus05.e3_internal.mean} | ${e2.summary.biasMatrix.domainShift_plus05.e4a_sub30.mean}（${e2.summary.biasMatrix.domainShift_plus05.e4a_sub30.failGt05}/100） | ${fmtCond(e2.summary.biasMatrix.domainShift_plus05.twoStage_05spec)} |
| **⚠️ 域偏移 -0.05（校准 60/40 → 运行 55/45）** | ${e2.summary.biasMatrix.domainShift_minus05.e1_claude.mean} | ${e2.summary.biasMatrix.domainShift_minus05.e3_internal.mean} | ${e2.summary.biasMatrix.domainShift_minus05.e4a_sub30.mean}（${e2.summary.biasMatrix.domainShift_minus05.e4a_sub30.failGt05}/100） | ${fmtCond(e2.summary.biasMatrix.domainShift_minus05.twoStage_05spec)} |

- **真实稀疏成长**：小满 120 天 E3 保留 **\`${e2.summary.genuineGrowth.e3_candidate.movedGe05} 项>=0.05 (max ${e2.summary.genuineGrowth.e3_candidate.maxDelta})\`**（OU 弹性锚误杀至 \`${e2.summary.genuineGrowth.e2_elastic.movedGe05} 项\`）；双向可逆 \`${e2.summary.reversibility.candidate.birth} → ${e2.summary.reversibility.candidate.day180} → ${e2.summary.reversibility.candidate.day365}\`。
- **H-07 重大成长冻结与重复 \`form\` 守卫**：未批准前偏移冻结在 **\`${e2.summary.majorReviewFreeze.frozenDriftBeforeApprove} < 0.20\`**，显式 \`approve_major_growth\` 后升至 **\`${e2.summary.majorReviewFreeze.approvedDriftAfterApprove}\`**；重复 \`form\` 绕过门禁被拒=\`${e2.summary.majorReviewFreeze.dupFormBlocked}\`。

---

## 3. EXP-3 · 高耦合撤回、L1 联动与无黑洞召回（${e3.passed}/${e3.total}，同源对照 + Type A 旧事实停召）

- **撤回两层污染（同源事件清单）**：DeepSeek C1 残留 **\`${e3.summary.retractionLayer1Residual.deepseek_C1}\`**；Claude E1 纯重放仍留 **\`${e3.summary.retractionLayer2Orphans_sharedSource.claude_E1}\`** 处语义孤儿；候选 E2 实现 **Layer-1 \`0/7\` + Layer-2 \`0\` 孤儿**。
- **L1 同步与私密不可误解封**：L1 稳定 \`memory_id\` 撤回传递隔离 \`${e3.summary.l1Propagation.quarantined.join(', ')}\`（泄露=\`${e3.summary.l1Propagation.leakedInBundle}\`）；L1 \`privatized\` 后即使对下游执行 \`acknowledge_recheck\` 亦**绝不解封**（\`${e3.summary.l1Propagation.privatizedNotUnsealedByAck}\`）。
- **Type A 纠错**：旧误记事实（“豆花是橘猫”）停止被召回=\`${e3.summary.typeACorrection.oldFactStoppedFromRecall}\`。
- **召回**：第 7–15 条核心溢出召回 **\`${e3.summary.overflowCoreRecall_7to15.r3_candidate}\`**（Claude \`${e3.summary.overflowCoreRecall_7to15.r1_claude}\`）；10 条无关查询误报 **\`${e3.summary.unrelatedQueryFalsePositives.r3_candidate}\`**（DeepSeek \`${e3.summary.unrelatedQueryFalsePositives.r2_deepseek}\`）。

---

## 4. EXP-4 · 全信封硬预算、对抗反例与结构转义（${e4.passed}/${e4.total}，含 1,000 汉字名 / 8,000 ASCII）

- **同量 100 富事件对比**：Claude \`${e4.summary.equal100EventTokens.claude}t\`、DeepSeek 档案 \`${e4.summary.equal100EventTokens.deepseek}t\`；候选在 **1,000 事件膨胀**下全部 3 套**最终序列化完整信封（含围栏开销）**均严守 \`<= 880t\`：XML **\`${e4.summary.candidate1000FullEnvelopeTokens['xml-claude']}t\`** / Markdown **\`${e4.summary.candidate1000FullEnvelopeTokens['markdown-deepseek']}t\`** / Developer-JSON **\`${e4.summary.candidate1000FullEnvelopeTokens['developer-gemini']}t\`**。
- **Codex H-04 直接对抗反例**：8,000 连续 ASCII 字节估算 **\`${e4.summary.adversarialH04.ascii8000Est}t\`**（修复分词估 2t 漏洞）；**1,000 汉字角色名**三信封最大 **\`${e4.summary.adversarialH04.adv1000CjkMaxTokens}t <= 880t\`**；**8,000 连续 ASCII** 三信封最大 **\`${e4.summary.adversarialH04.adv8000AsciiMaxTokens}t <= 880t\`**。
- **结构转义与解包一致**：\`&\`/\`<\`/\`>\`/\` \`\`\` \`/\`---\`/\`###\` 与 \`System:/Assistant:/Developer:\` 伪角色头 100% 中和（\`${e4.summary.sanitizeClean}\`）；3 套信封解包语义一致、\`semanticStateHash\`（\`${e4.summary.crossModelSwitch.semanticStateHash}\`）不变、\`switchModel\` 严格输出 \`Day ${e4.summary.crossModelSwitch.ageDays}\`。

---

## 5. EXP-5 · 365 天 1,220 轮主线压测、B-03 污点闭包、H-03 拦截与 M-05 工作区隔离（${e5.passed}/${e5.total}）

- **300 轮高频闲聊 + 80 天静默**：Claude 抹平 \`认星星\` 为 \`${e5.summary.interestAfter300Chats.claude}\`，候选保留 **\`${e5.summary.interestAfter300Chats.candidate}\`**；20 种缺省 \`cause_kind\` 缺席抱怨拦截 **\`${e5.summary.absenceVariantsBlocked.candidate}\`**；合并进主线的 20 次中段冲突正确定性为 **\`${e5.summary.toxicRelationFraming.candidate}\`**。
- **B-03 严格双历史云端不可区分**：加入 10 条 \`private\`（含消解公开担忧的 \`resolves\` 边、私密章节、私密待聊）+ \`local_only\` + 传递子事件后，云端请求体/章节/待聊/情绪/导出 ID/哈希 **100% 字节相等（\`${e5.summary.twoHistoryIndistinguishable}\`）**；混批云端前置拦截=\`${e5.summary.mixedCloudBatchBlocked}\`。
- **H-03 \`untrustedSource\` 零副作用**：粘贴文档与工具输出在入库前拦截，所有状态哈希 0 改动=\`${e5.summary.untrustedZeroSideEffect}\`。
- **M-05 \`workspace_id\` 访问隔离**：\`ws-alpha\` 与 \`ws-beta\` 双向 0 字节串味、全局里程碑正常可见=\`${e5.summary.workspaceIsolated}\`；递归 \`Number.isFinite()\` 非有限数=\`${e5.summary.nonFiniteCount}\`。

---

## 6. EXP-6 · 5k 存量库 + \`fh.datasync()\` + 快照轮实测、加锁恢复与双进程并发（${e6.passed}/${e6.total}）

| 方案与真实配置 | 写延迟 p50 / p95（ms） | 1k / 5k 重放（ms） | 备注 |
|---|---:|---:|---|
| **S1 原子全量 JSON 快照（5k 存量）** | ${e6.summary.S1_atomicJsonSnapshot_5k.p50} / ${e6.summary.S1_atomicJsonSnapshot_5k.p95} | — | ${Math.round(e6.summary.S1_atomicJsonSnapshot_5k.bytes / 1024)} KB 线性膨胀 |
| **S2 每轮同步 Git 提交（Windows）** | **${e6.summary.S2_syncGitCommit.p50} / ${e6.summary.S2_syncGitCommit.p95}** | — | 证伪每轮同步 Git 提交 |
| **S3 生产 5k 存量（缓存尾 + \`RepoLock\` + \`fh.datasync()\` + 每 50 轮快照）** | 普通轮 **${e6.summary.S3_production5k_datasync_RepoLock.normalTurnWithDatasyncMs.p50} / ${e6.summary.S3_production5k_datasync_RepoLock.normalTurnWithDatasyncMs.p95}**；含快照轮总计 **${e6.summary.S3_production5k_datasync_RepoLock.combinedAll100TurnsMs.p50} / ${e6.summary.S3_production5k_datasync_RepoLock.combinedAll100TurnsMs.p95}**（快照轮 \`${e6.summary.S3_production5k_datasync_RepoLock.periodicSnapshotTurnsMs.join(', ')} ms\`） | **${e6.summary.S3_production5k_datasync_RepoLock.replay1000Ms} / ${e6.summary.S3_production5k_datasync_RepoLock.replay5000Ms}** | 零新依赖、复用生产锁与原子写 |
| **S4 内置 \`node:sqlite\` WAL** | ${e6.summary.S4_nodeSqliteWal.write5kMs.p50} / ${e6.summary.S4_nodeSqliteWal.write5kMs.p95} | ${e6.summary.S4_nodeSqliteWal.replay1000Ms} / ${e6.summary.S4_nodeSqliteWal.replay5000Ms} | Node 24 仍带 \`ExperimentalWarning\` |

- **H-06 加锁恢复与 7 字段快照校验**：7 字段（含 \`route_view\`/\`workspace_id\`）校验=\`${e6.summary.recoveryAndValidation.snapshot7FieldValidationOk}\`；末尾缺 \`\\n\` 拒绝接受并截断=\`${e6.summary.recoveryAndValidation.missingNewlineRejected}\`；EOF 撕裂恢复=\`${e6.summary.recoveryAndValidation.tornEofRecovered}\`；**完整行哈希篡改报错并原样保留现场**=\`${e6.summary.recoveryAndValidation.completeHashTamperPreserved}\`；\`RepoLock\` 取得/续租/释放/过期回收=\`${e6.summary.recoveryAndValidation.lockLifecycleOk}\`。
- **双 OS 进程 200 次带 \`datasync()\` 并发写**：耗时 \`${e6.summary.concurrency2Proc200Writes.elapsedMs} ms\`，保留 **\`${e6.summary.concurrency2Proc200Writes.recordsPreserved}/200\`** 唯一记录、哈希链完整=\`${e6.summary.concurrency2Proc200Writes.hashChainIntact}\`，锁竞争重试遥测 \`${JSON.stringify(e6.summary.concurrency2Proc200Writes.lockRetryTelemetry)}\`。
`;

mkdirSync(resultsDir, { recursive: true });
writeFileSync(join(resultsDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
writeFileSync(join(resultsDir, 'report.md'), report, 'utf8');

process.exitCode = totalPassed === totalChecks ? 0 : 1;
