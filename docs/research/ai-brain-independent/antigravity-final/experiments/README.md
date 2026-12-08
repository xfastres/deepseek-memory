# AI Brain Phase 2（v2 · Codex 反审加固版）· Layer A 最小可复现对照实验套件

> **目录定位**：第四轮总架构裁决（ADR-01 ~ ADR-12）经 **Codex MCP Round 1 独立反方审查**加固后的隔离、零外部依赖确定性对照实验基准。  
> **安全与只读边界**：不修改任何 `packages/` 生产代码，不修改其他研究目录；不调用付费 LLM API，不下载大模型，不读取真实私人记忆。EXP-6 仅在 `os.tmpdir()` 临时目录运行并在结束时自动清理。

## 运行方式

```powershell
# 运行全部 6 组对照实验并生成 results/summary.json 与 results/report.md
node docs/research/ai-brain-independent/antigravity-final/experiments/run-all.mjs

# 单独运行任意一组实验
node docs/research/ai-brain-independent/antigravity-final/experiments/exp1-emotion.mjs
node docs/research/ai-brain-independent/antigravity-final/experiments/exp2-personality-bias.mjs
node docs/research/ai-brain-independent/antigravity-final/experiments/exp3-retraction-recall.mjs
node docs/research/ai-brain-independent/antigravity-final/experiments/exp4-cross-model-budget.mjs
node docs/research/ai-brain-independent/antigravity-final/experiments/exp5-longterm-invariants.mjs
node docs/research/ai-brain-independent/antigravity-final/experiments/exp6-storage-recovery.mjs
```

## v2 针对 Codex 反方审查的 9 项核心加固

1. **B-03（完整污点闭包与双历史云端不可区分）**：统一 `sensitivity ('normal'|'local_only'|'private')`、派生 `taint` 与独立 `stale`；污点闭包穷举 `depends_on/derived_from/recalls/facts/resolves/chapters/openLoops`；新增 `partitionExtractionBatch` / `assertBatchSafeForRoute` 前置“先分级→再分批”守卫与双历史不可区分断言。
2. **H-03（`untrustedSource` 前置拦截）**：在进入 `activeEpisodes` 之前即阻断 `pasted_document` / `tool_output`，实现 0 状态副作用。
3. **H-04（全信封 `<=880t` 与字节估算器）**：P0 输入字段硬限长 + 安全短卡回退；字节估算器 `ceil(cjk*1.15 + nonCjkBytes/3.5)`；对 XML / Markdown / Developer-JSON **最终序列化完整输出**断言 `<=880t`，实测通过 **1,000 汉字名**与 **8,000 连续 ASCII 字母**反例；`sanitizeMemoryText` 转义 `&/<>/```/---/###` 与 `System:/Assistant:/Developer:` 伪角色头。
4. **H-05（EXP-2 诚实两阶段条件报告 + 域偏移压测）**：逐字实现 `05 §5.4` 两阶段协议（`N=30` `0.05/0.15` 分流 → 中间档升 `N=100`），绝不将阻断算作 0 漂移，分别报告放行覆盖率、放行后条件失败率、无偏误拦率与 $\Delta\mu=\pm 0.05$ 域偏移残余误差。
5. **H-06 & M-03（EXP-6 加锁恢复、7 字段快照校验与 5k+`datasync()`+快照轮延迟）**：恢复/截断/追加共持 `RepoLock`；拒绝缺 `\n` 未提交尾行、完整行哈希篡改保留现场报错；在 5,000 事件存量库上实测缓存尾 + `fh.datasync()` + 快照轮延迟与 `{phase, code}` 锁竞争遥测。
6. **H-07（人格复核互斥、重复 `form` 统一验证与单规则对象）**：`pending_major_review` 触发时特质冻结在 `<0.20` 直至显式 `approve_major_growth`；重复 `form` 走统一 `challenge` 验证器；共享唯一版本化 `RULES_V1`。
7. **M-01 / M-02 / M-05**：对齐 `05 §4` 双指数基线含域衰减、多条 `resolves` 连乘与工作域衰减主因排名；EXP-3 补 Type A 旧事实停召与同源对照；EXP-4 同等 100 富事件对比与 3 信封解包核验；EXP-5 合并冲突入 1,220 轮主线、递归 `Number.isFinite()` 查 `NaN` 并新增 `workspace_id` 跨工作区隔离断言。

## 严正验证边界（Layer A ≠ Layer B / Layer C）

- **本套件证明了什么（Layer A）**：确定性状态机数学不变量、100-seed 条件校准覆盖率与域偏移行为、两层撤回与完整污点闭包、全信封硬预算与结构转义、工作区隔离以及本机 Windows 5k+`datasync()` 存储/恢复/并发性能。
- **本套件绝不声称证明了什么（留待 Layer B / Layer C）**：真实 LLM 评估器的经验偏差与域偏移、`resolves` 边自动提取准确率、跨模型演出自然度、抗自然语言越狱能力，以及真人长期盲测中的 A0/A1/A2 留存与情感收益。
