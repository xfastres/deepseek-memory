# M2.3「记忆」页 Windows 验收单

**日期**：2026-12-10（Asia/Shanghai）

**结论**：Windows 已安装 DSH 的隔离 Web 模式加载了候选插件，左侧「记忆」入口可用。测试使用合成数据；原生 Desktop GUI、真实对话到日记以及 UI 内撤回仍未验收。

## 环境

| 项 | 值 |
|---|---|
| 实际测试 SHA | `e0be6c193225c92bb6122b8b97b9af4011b4a69e` |
| PR #19 remote HEAD | `e0be6c193225c92bb6122b8b97b9af4011b4a69e`（与 CI baseline 相同，无更新提交） |
| Worktree | `F:\deepseek-memory\.agents\worktrees\m23-acceptance-e0be6c1`（未切换用户 `main`） |
| OS | Microsoft Windows NT 10.0.19045.0 |
| 已装 Desktop | DeepSeek Harness **0.2.2-rc.5**（`F:\DsspSeekHarness\DeepSeek Harness.exe`） |
| Node（会话） | v24.16.0 |
| Host runtime | Node 24.21.0 / Electron 44.7.0（`ELECTRON_RUN_AS_NODE=1` + desktop-host `cli.js`） |
| 插件 load path | `--patch F:\dsh-m23-accept\overlay\m23-patch.yml` → `file://` insert worktree `dsh-memory` + `dsh-character-host` |
| 隔离根 | `F:\dsh-m23-accept\{home,memory,character-core,...}`；`DSH_HOME`/`APP*` 均指向该树 |
| 验收 Host | `http://127.0.0.1:3080`（token 轮换；**勿**用生产 `58856`） |
| 角色 / 工作区 | `M23 Acceptance Lyra` · `trusted-ws`（对照泄漏 `other-ws`） |
| 时区 | Asia/Shanghai |

## 分项结果

| 项 | 结果 | 证据 |
|---|---|---|
| 左侧「记忆」入口（非独立页） | **PASS** | UI：侧栏「记忆」→ 角色头 + 日记/共同经历/… tabs |
| 今日日记正文 + 来源（撤回前） | **数据层已验证；对应 UI 截图缺失** | [播种记录](api-samples/seed-manifest.redacted.json)包含当天日记数据；[撤回前共同经历](screenshots/m23-ui-shared-experiences.png)显示 Harbor，但不能证明日记正文或来源展开。 |
| 相邻日切换（昨天） | **PASS** | Cedar lantern walk + 补记标记；`m23-ui-yesterday.png` |
| 约 15 日前归档 | **PASS** | 2026-11-25 Shoreline map fixture；`m23-ui-archive-2026-11-25.png` |
| 打开共同经历 | **PASS** | 三日条目可见；`m23-ui-shared-experiences.png` |
| 撤回共同经历 → 当天日记不再引用 | **API 和共同经历页面已验证；空日记截图缺失** | [撤回记录](api-samples/withdraw-report.redacted.json)来自 S3 脚本，不是界面撤回。[撤回后当天 API](api-samples/workspace-today.after-withdraw.redacted.json)显示空日记和空来源；[撤回后共同经历](screenshots/m23-ui-shared-after-withdraw.png)只显示其余两天。 |
| 每日记事离线/补记标识（无伪造 chat/receipt） | **PASS** | journal：`sandbox_diary=21`（含 today），`audience:workbench` catch-up=20；昨天/归档 UI 显示「这篇日记是在之后补记的」 |
| 跨工作区不泄漏 | **PASS** | `OTHER-WORKSPACE LEAK MARKER` 在 trusted workspace API/UI 均未出现 |
| 宿主重启持久化 | **PASS** | kill 后 relaunch pid `153960`：撤回空日记 + 昨天/归档正文仍在 |
| 高级诊断 / Host ping | **PASS** | `plugin:@local/dsh-memory` ok；记忆库已连接；`m23-ui-diagnostics.png` |
| 记忆管理入口回归 | **PASS（烟测）** | 面板可开；今日无会话交互属预期；`m23-ui-manage.png` |
| 正式记忆 search/correct/ledger retract | **N/A / unverified** | 本轮合成数据只走 character S3 episode，未写入 Git 记忆库条目（ledger count=0） |
| **Desktop GUI（非 `ELECTRON_RUN_AS_NODE`）** | **unverified** | CLI 拒绝 `--profile desktop`；本轮 UI 为隔离 **Web profile** Playwright。生产 Desktop/`58856` 未改 |

## 复现（隔离）

```powershell
# 1) 已有 worktree @ e0be6c1
# 2) 播种
node F:\dsh-m23-accept\seed\seed-m23-diary.mjs
# 3) 启动（后台）
Set-Location F:\dsh-m23-accept; node .\launch-isolated-host.mjs
# 4) 打开 logs\host-url-raw.txt 中的 URL → 左侧「记忆」
# 5) 可选撤回今日 episode
node F:\dsh-m23-accept\seed\withdraw-today.mjs
# 然后在 UI 点「刷新」
```

生产 `http://127.0.0.1:58856`、生产 `@local/dsh-memory` junction、真实模型、全局配置均未改动。

## 截图（脱敏，已逐张核对）

- [12 月 9 日的补记](screenshots/m23-ui-yesterday.png)
- [11 月 25 日的归档日记](screenshots/m23-ui-archive-2026-11-25.png)
- [撤回前的共同经历（3 条）](screenshots/m23-ui-shared-experiences.png)
- [撤回后的共同经历（2 条）](screenshots/m23-ui-shared-after-withdraw.png)
- [高级诊断已连接](screenshots/m23-ui-diagnostics.png)
- [记忆管理空态](screenshots/m23-ui-manage.png)

未收录 12 月 10 日日记撤回前正文及来源展开、撤回后空日记的截图。补跑时应在同一隔离配置中分别采集，不能拿昨天或共同经历列表代替。还应独立验证从日记来源点击跳转、产品界面更正和撤回，以及原生 Electron GUI。

无 Desktop 原生录屏（见上：Desktop unverified）。

## 日志摘要（无凭证）

- ping：`ok:true` · `@local/dsh-memory` · phase 3.1 · sqlite/fts5/trigram ok（见 `api-samples/ping.redacted.json`）
- withdraw report：`api-samples/withdraw-report.redacted.json`
- seed manifest：`api-samples/seed-manifest.redacted.json`
