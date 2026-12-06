# 开放式研究轮次 3 · 看板

状态：阶段 0–4 已完成（独立提案已冻结于 `ecdc4dad` / `council-r3-proposals-freeze`；两份历史 Gemini 报告已核验；4 组独立反方审查、3 项争议统一实验及本地 Codex MCP 只读独立终审与 1 轮关键修订全部落盘），**当前处于 `READY_FOR_USER_4B_APPROVAL`（待用户审批 `FINAL-PLAN.md` 中的 P-1～P-7；用户批准前零生产代码改动）**。E（反重力）维护。研究基线已锁定为核对后的真实 `main` SHA；研究分支仅用于协作交接，不将研究文档当作生产实现。

- **共同源码 SHA（唯一基线）**：`209bcca621746496ca49baa60f6fe5a2b417063e`（`main` = `origin/main`，已通过 `git fetch origin` 核对无分叉）
- **协作分支起始 SHA**：`research/brain-council` 起始 `73d467570aa888253a74493a22e8017ae46a77f9`（与 `main` 仅相差 `docs/research/council/` 下 14 个协作文档，所有生产源码/测试/设计文档与 `main` 字节一致）
- **公共代码快照**：`https://github.com/xfastres/deepseek-memory`（`main` SHA `209bcca621746496ca49baa60f6fe5a2b417063e` 与 `research/brain-council` 均已验证匿名 HTTP 200 可读）
- **宿主/测试环境**：
  - 本机环境：Windows / PowerShell 5.1 / Node.js `v24.14.1`（满足 `>=22.5`，内置 `node:sqlite` FTS5 trigram 与 `node:test`）/ npm `11.11.0` / corepack `0.34.6` / Git `2.48.1.windows.1` / Python `3.12`。
  - 实测基线（2026-12-06，零生产改动）：
    - `packages/dsh-memory/test/*.test.mjs`：**409/409 通过**（97.3s；Windows 建议加 `--test-force-exit`）
    - `packages/dsh-memory/eval/run-extraction-eval.mjs`：**24/24 精确命中**（P=100.0%, R=100.0%, exit 0）
    - `packages/memory-engine/test/*.test.js`：**54/54 通过**（202.6s）
    - `packages/provider-git-ledger/test/{ledger,hardening,slice-1-1-adversarial}.test.js`：**79/79 通过**（263.2s）
    - `packages/l0-conversation/test/*.test.js`：**7/7 通过**（0.43s）
    - `scripts/memory-flow-live.test.mjs`：**12/12 通过**（0.23s）
  - 已知环境缺口与限制：
    - `pnpm`、`gh`、`dsh` CLI 不在 PATH。
    - 四个包当前均无本地 `node_modules`，因此 `packages/provider-git-ledger/test/adapter.test.js` 3 项中 2 项通过、1 项失败（`ERR_MODULE_NOT_FOUND: dsh-mnemon-source-memory-spaces`）。
    - Windows 下 `node --test` 须按具体文件/glob 运行，不可直接传目录；含密集 Git 子进程的对抗测试单套件耗时约 1.5–4.5 分钟。
    - 遵循研究隐私红线，本阶段未接触也禁止接触本机真实 DSH Profile（`~/.dsh/`）与真实用户记忆/会话。
- **本地 Codex MCP**：**可用（只读调用已验证）**
  - 接入通道：`agy-powertools_external` MCP → 本机 OpenAI Codex Desktop `v0.174.0-alpha.17`（默认目标 `codex::gpt-6.2-sol`，默认 effort `high`，另可用 `gpt-6.2-astra`、`gpt-6.1-terra`、`gpt-6.1-sol` 等；配置权限上限 `full-access`）。
  - 只读探针验证：`external_worker_run(target="codex::gpt-6.2-sol", permission="read-only", ephemeral=true, cwd="d:\\deepseek-memory-system\\deepseek-memory")` 成功返回，`effectivePermission="read-only"`、`touchedFiles=[]`，正确核对 `cwd`/`HEAD`/`main`/`MISSION.md` 首行（27.6s）。
  - 外部模型直连状态：`agy-powertools_external` 的 Direct-API `providers: []`（无 Claude / DeepSeek / Kimi 直连 API），故 A/C/D（及若用外部网页端的 B）由用户在各自平台手动启动，不自动派发。
- **协调者（E）可用工具与权限**：本地文件读写与 `agy-fast_fast` 检索/批量编辑、PowerShell 命令执行、网络检索（`search_web` / `fetch` / `deepwiki` / 浏览器工具）、Antigravity 内置子 Agent、本地 Codex MCP（只读终审与高风险代码复审）。
- **实验预算与硬约束**：
  - **费用预算**：**0 新增付费、0 新增外部 API Key**（严禁产生未授权付费调用）。
  - **资源与范围**：仅使用本机 Node v24 / SQLite / Git / Python 与**合成数据**，在各自隔离目录 `docs/research/council/experiments/<ID>/` 运行；单次原型/对照实验建议不超过 5 分钟、临时产出 <= 20 MB、不留常驻服务、不修改生产源码目录（`packages/`、`scripts/`、`docs/design/` 等）。
- **研究员输入限制（阶段 0–1 强制）**：
  1. 唯一源码依据为 `main` SHA `209bcca621746496ca49baa60f6fe5a2b417063e` 对应的真实代码、测试与宿主接口；不以 README 替代源码核查。
  2. **严禁读取、引用、复述旧研究报告**：`docs/research/` 下除 `council/` 外的历史报告、DOCX 与资产，包括 `dsh-memory-v3-research.md`、`brain-companion-research.md`、`01-kimi-research.md`、`02-minimax-companion.md`。
  3. **严禁读取**其他本轮研究员未公开提案及协调者草案。
  4. **严禁访问或上传**真实用户记忆（`~/.dsh/`）、生产会话、凭据或本机私密路径。
  5. 既有产品级边界见 `MISSION.md` 与 `docs/design/memory-engine-v3-final.md`；可提出替代建议并说明影响，但批准前不得默认放弃或实施。
- **提案冻结 SHA**：`ecdc4dadfb94598a5f767c0f8b7771d4100b2724`（本地注释标签 `council-r3-proposals-freeze`，2026-12-06 由 E 冻结；相对 `main` `209bcca6` 零生产代码改动，四份原始提案禁止修改）：
  - `reports/A-claude.md` SHA-256: `DC38756F4D0984B7D73A2989438ACBDC60B6757FEB7972EBAE8F693F3A241A62`
  - `reports/B-gemini.md` SHA-256: `E7D6E9FA97E2CF8738C592F1DA1D2A9AD91800BF2D736A138AD1A2CBF9571445`
  - `reports/C-deepseek.md` SHA-256: `58877C14FCE70724EA5EE144F0A6483F637FF05D10B802FB44FCC4954EB4AFDF`
  - `reports/D-kimi.md` SHA-256: `1F8F99E409B85EAEE4C2117D3CFBCD47F1386E4EE12F10458977EF47EA2443AA`

## 隔离工作目录与输出路径

为避免四位研究员互相看见未完成提案或覆盖文件，已基于本看板更新后的 `research/brain-council` 创建 4 个独立 Git worktree（源码树与 `main` `209bcca621746496ca49baa60f6fe5a2b417063e` 完全一致；注：历史旧报告按规则归档保留未删，隔离旧报告仍须研究员严格遵守输入禁令）：

| ID | 研究者 | 隔离 worktree / 分支 | 独立完整提案路径 | 实验目录（可选） | 状态 |
|---|---|---|---|---|---|
| A | Cursor / Claude Fable 5.2 High（若可用）；否则 Opus 5.5 High 或 Sonnet 5.5 High | `d:\deepseek-memory-system\council-worktrees\A`（`research/brain-council-A`） | `docs/research/council/reports/A-claude.md` | `docs/research/council/experiments/A/` | 已交付（PR #3 已合并，`e643c87`） |
| B | Gemini 独立会话 / Antigravity 新会话 / Gemini 4 Neon（高推理）；若只能使用 Gemini Deep Research，也可 | `d:\deepseek-memory-system\council-worktrees\B`（`research/brain-council-B`） | `docs/research/council/reports/B-gemini.md` | `docs/research/council/experiments/B/` | 已交付（无写权限，E 导入完整 Markdown；实验脚本与结果内嵌报告） |
| C | Trae / DeepSeek V4 Pro；不可用时选 GLM 5.4 | `d:\deepseek-memory-system\council-worktrees\C`（`research/brain-council-C`） | `docs/research/council/reports/C-deepseek.md` | `docs/research/council/experiments/C/` | 已交付（E 导入，含 4 组实验与结果） |
| D | 豆包工作任务 Agent / Kimi K3.1 Pro；不可用时选 Qwen 4 Max | `d:\deepseek-memory-system\council-worktrees\D`（`research/brain-council-D`）；若无本地目录权限则用 GitHub 公共快照，返回完整 Markdown 由 E 导入 | `docs/research/council/reports/D-kimi.md` | `docs/research/council/experiments/D/` | 已交付（`0546a31`） |
| E | Antigravity（总协调） | `d:\deepseek-memory-system\deepseek-memory`（`research/brain-council`） | `DECISIONS.md` / `FINAL-PLAN.md` / `NEXT-TASK.md` | `docs/research/council/experiments/` | 步骤 0 就绪 |

阶段 0–1 不读旧报告及其他提案，不预设算法、模块或技术路线。提案冻结后仅引入 `dsh-memory-v3-research.md`、`brain-companion-research.md` 作为待核验的补充证据。其他旧报告继续归档。公开后记录实际挑战者及实验，不强求共识。

## 已交付提案

- A：`reports/A-claude.md` + `experiments/A/`（E1/E1b/E1c/E3/E3b/E4 及结果、基线）；PR #3 squash 合并 `e643c87`。
- B：`reports/B-gemini.md`（Gemini 会话无仓库写权限，由 E 原样导入；实验脚本与结果内嵌于报告，未单独落盘）。
- C：`reports/C-deepseek.md` + `experiments/C/`（C-1 提取分布外、C-2 检索对照、C-3 注入卫生、C-4 规模，含脚本与结果 JSON）；交付包 SHA256 校验一致。
- D：`reports/D-kimi.md` + `experiments/D/`（`0546a31`）。
- 复核记录：2026-12-06 在 Windows / Node `v24.14.1` 复跑 A 的 E1、E1b、E1c、E3 与 C 的 C-1～C-4，指标与报告逐项一致（计时类数据同量级并存在正常抖动）。A 的 E4 显示 Git Ledger 写入在 Windows 上显著慢于报告中的 Linux 数据（报告已声明 E4 仅 Linux）。

两份历史 Gemini 报告引入状态：已于提案冻结（`ecdc4dad` / `council-r3-proposals-freeze`）后由 E 引入并完成逐项原始来源核验。核验结果：`reviews/legacy-evidence.md`。

## 阶段 2–4 执行记录（全部零生产代码改动）

- **并行反方审查（4 组独立只读子 Agent）**：均由 `Antigravity research 子 Agent (Model: inherit / Gemini 4 Neon XHigh)` 独立执行（不冒充原外部提案模型），报告已落盘：
  - `reviews/R1-context-recall.md`（上下文注入、核心卡预算与召回；主攻 A，交叉攻击 B/C/D）
  - `reviews/R2-write-security.md`（写入授权、防 Sleeper 投毒与注入卫生；主攻 A/B，交叉攻击 C/D）
  - `reviews/R3-storage-temporal.md`（SQLite 投影、双时态链表与迁移兼容；主攻 C，交叉攻击 A/B/D）
  - `reviews/R4-companion-proactivity.md`（陪伴体验、情绪/表情包、主动提醒与宿主契约；主攻 D，交叉攻击 A/B/C）
- **统一竞争实验（3 项争议，先写协议再执行）**：协议 `experiments/PROTOCOL.md`；脚本与原始 JSON 位于 `experiments/round3/`（`c1-retrieval-card-temporal.mjs`、`c2-write-security-hygiene.mjs`、`c3-companion-proactivity.mjs`，全部退出码 `0`，失败用例原样保留）；汇总 `experiments/round3/SUMMARY.md`。
- **本地 Codex MCP 只读独立终审**：通道 `agy-powertools_external` → `codex::gpt-6.2-sol`（`reasoningEffort: "high"`，`effectivePermission: "read-only"`，`ephemeral: true`，`touchedFiles: []`），结论 `CHANGES_REQUIRED`（4 BLOCKER / 7 HIGH / 3 MEDIUM），全文归档于 `reviews/codex-final-audit.md`。
- **关键修订与定版草案**：已完成 1 轮关键修订并更新 `DECISIONS.md`、`FINAL-PLAN.md`、`NEXT-TASK.md`，现等待用户发送 `PROMPTS.md` 4b 确认批准事项（P-1～P-7）。