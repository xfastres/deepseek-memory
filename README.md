# dsh-memory

[GitHub](https://github.com/xfastres/deepseek-memory) · DeepSeek Harness（DSH）的原生长期记忆插件。

它把用户确认过的事实写进本机 Git 账本，并在后续对话里按需注入，而不是把整段聊天压成摘要。正式记忆必须能指回会话证据（`session_id` + `event_seq`），变更可追溯、可撤回、可纠正。提取、检索或存储失败时，主对话必须还能用。

> **AI Brain 产品重构：main 开发中，尚未正式发布。** Bundle 增加角色创建入口；新用户创建唯一角色，主动启用后才开始角色交流。已有角色保留原 ID 和历史记录。现有记忆/隐私设置仍生效。真实安装验收与未完事项见[施工状态](docs/status/PRODUCT-REBUILD.md)。
>
> 在 Linux / Node 24 的测试副本运行：`node packages/character-core/bin/character-cli.mjs "$(mktemp -d)"`。用 `/state`、`/recall <关键词>` 查看角色，用 `/quit` 退出；聊天回复为固定测试夹具。真实低风险任务的授权、定时执行、回执与日记，请按[合成调度示例](docs/status/AI-BRAIN-S3-LINUX-SCHEDULER.md)，只用新建的临时目录。
>
> [历史 V1 交付裁决](docs/status/AI-BRAIN-V1-RELEASE-AUDIT.md) · [历史核心功能验收表](docs/status/AI-BRAIN-V1-DELIVERY-GATES.md)。本轮未授权额外模型调用或自主任务。

## 它做什么

- 从已完成的用户原话里提出候选（默认靠中文规则，精度优先）
- 用户在「记忆」面板里接受、编辑、撤回、标记有误；写账本要带页面从 `/state` 拿到的令牌
- 正式记忆写入 `~/.dsh/dsh-memory/ledger`，一条变更一次 Git 提交
- 在 `agent/pre-step` 刷新快照，经 `systemPrompt.context` 注入相关记忆
- 模型可搜索记忆、可提出修改，但不能批准自己的提案

## 它不做什么

- 不是聊天总结器，不把 AI 回复当成用户偏好的唯一证据
- 不编造 `event_seq`：证据解析失败就不写
- 默认不自动写入账本（提取可以排队，自动接受需用户打开）
- L2 场景 / L3 人设是可重算的视图，不是第二套事实库；人设不进 prompt

## 仓库结构

```
packages/dsh-memory/           DSH Cordis 插件（Host + Client）
  index.js                     Host：路由、工具、pre-step、注入
  client.js                    Client：记忆面板
  host/                        提取、策略、账本服务、HTTP、运行时库
  cordis.patch.yml             把插件插入 composition
packages/provider-git-ledger/  Git 账本：唯一 Writer
packages/l0-conversation/      L0 只读模型：事件 → 轮次时间线
docs/                          文档（按用途分类，见下）
```

`@local/dsh-memory` 零运行时 npm 依赖。账本需要本机 `git`；检索探测 `node:sqlite` 的 FTS5 trigram（中文无分词器也能召回）。

## 工作原理

实线是记忆路径。虚线是主对话本身：Agent 继续读 L0，记忆失败不得打断它。Git 账本是唯一正式事实源。

```mermaid
flowchart LR
  l0["L0 会话日志"] --> extract["规则提取"]
  extract --> evidence["证据校验"]
  evidence --> policy["写入策略"]
  policy --> runtime["运行时队列"]
  policy --> writer["单一 Writer"]
  runtime --> writer
  writer --> ledger["Git 账本"]
  ledger --> inject["检索注入"]
  inject --> agent["DSH Agent"]
  l0 -.-> agent
```

两套存储，职责不同：

| 位置 | 存什么 |
|---|---|
| `~/.dsh/dsh-memory/ledger/` | 正式记忆与版本历史（Git） |
| `~/.dsh/dsh-memory/runtime/` | 候选队列、异议、注入审计、模型提案 |
| `~/.dsh/dsh-memory/memory-settings.json` | 总开关、是否自动写入 |

## 要求

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 0.2.2-rc.5。已有隔离 Web 宿主验收，当前原生 Windows Desktop 的标准安装仍待复验。
- 角色系统使用 Node 24（至少 24.14.1；CI 为 24.16.0）。另需 pnpm 来安装源码链接；Desktop Host 使用 Electron 自带 Node。
- 本机 `git` 在 PATH 上（账本每次变更都要 commit）

## 安装到 DSH

插件按 Bundle 加载，改 Host 代码后必须**重启 DSH**；只改 `client.js` 刷新页面即可。

1. 保留**完整仓库**：插件要加载相邻的角色、记忆引擎和账本等包，不能只复制 `packages/dsh-memory` 或把它单独打成 tarball。先关闭 DSH，备份所用 Profile 的 `package.json` 和已有的 `pnpm-lock.yaml`。在现有 dependencies 中加入源码链接，不要用示例覆盖整个文件：

```json
{
  "dependencies": {
    "@local/dsh-memory": "link:F:/deepseek-memory/packages/dsh-memory"
  }
}
```

2. 把 `@local/dsh-memory` 加进该 Profile 的 `dsh.profile.bundles` 列表，只加一次，保留其他 Bundle。
3. 在 **Profile 目录**运行 `pnpm install`。在**仓库根目录**运行 `node scripts/check-dsh-profile.mjs "<Profile 目录>"`。看到 `Profile link OK` 后重启 DSH。此命令只读安装配置与文件，不导入插件、不读取角色，也不证明桌面已加载。
4. 侧边栏应出现「角色空间」。首次打开时点「开始创造」，填写名称和可选设定，再点击「让角色诞生」。
5. 在「此刻」可以先打开「日记」和「关于她」，无需发消息或启用角色交流；没有可见经历的日期会留白。只想看界面时，可在这里结束，不要改动模型或隐私设置。已有角色无需重新创建。
6. 想试角色交流时，先读「此刻」的隐私提示，再主动点「启用角色交流」。目前不支持一键打开角色会话，也没有将角色可靠绑定到 DSH 原生项目；手动选一个项目不等于隔离。初次试聊请用独立测试 Profile 和合成内容，不要使用真实私密聊天；只是预览时无需配置模型。

**已知限制：项目聊天与日记归属。** 有工作目录的聊天可能写入该项目的角色经历，但当前日记页面默认读取另一个范围。聊天成功后日记留白，不一定表示记录丢失，也不表示角色能跨项目续接。修复前不要通过关闭隐私保护或混用其他项目来填充日记。[验证范围与修复状态](docs/status/AI-BRAIN-SYSTEM-AUDIT-2026-12-11.md#下一竖切验证)

实际安装验证：[普通 Linux Web Profile 安装和撤销](https://github.com/xfastres/deepseek-memory/actions/runs/48587511862)；[实装 Chromium 点击及 360px 窄屏](https://github.com/xfastres/deepseek-memory/actions/runs/48591264160)。这两项均没有调用真实模型，也不等于 Windows Desktop 已验收。

升级前如果曾手动插入 `dsh-character-host`，请移除重复插入（不要删除角色数据），改用 Bundle 内同一 id；如需自定义配置，覆盖已有 id 而不是插入第二个。当前尚未复验原生 Windows Desktop 的标准安装路径。

**撤销本次安装**：关闭 DSH，从 Profile 的 `dsh.profile.bundles` 只移除 `@local/dsh-memory`，保留其他配置。若依赖仍在 Profile 中，在该目录运行 `pnpm remove @local/dsh-memory` 后重启；若已手动删掉依赖条目，可改用 `pnpm install` 更新锁文件。官方 Profile 的 hoisted 链接器可能留下缓存链接；以重启后侧栏不再显示插件为准，不用手动删目录。若原本已安装旧版，改回原链接并恢复先前的启用状态。不要删 `dsh-memory` 数据目录、角色或账本；撤销源码链接不等于跨版本降级。见[标准 Web Profile 验收](docs/ops/dsh-memory-standard-profile-smoke.md)。

要离线复核链接安装与撤销，在仓库根目录运行 `node --test scripts/ai-brain-profile-link.test.mjs`（需要 pnpm；Windows 可用 `AI_BRAIN_PNPM_CLI` 指定 pnpm 的绝对 JS 入口路径）。它只使用临时 Profile 和合成角色，不会修改现用 DSH。

`packages/dsh-memory/cordis.patch.yml` 会把 Host 半边插入 composition，无需改 DSH 根配置（根 `cordis.yml` 在启动时会被写成空数组）。

## 工具

| 工具 | 作用 |
|---|---|
| `dsh_memory_ping` | 探测 Host 是否加载、SQLite/FTS5 是否可用 |
| `memory_search` | 只读检索当前可注入的记忆 |
| `memory_propose` | 提出新增/更新/合并/撤回，**不写账本**，等用户在面板接受 |

## HTTP

Host 在回环地址注册 `/api/dsh-memory/*`。读、写都要求回环 socket、回环 Host，并拒绝跨站。

写请求另外要带 `x-dsh-memory-token`，令牌由 `GET /state` 发给同源页面。跨站页面读不到 `/state` 响应体，自定义头会触发 Host 不放行的预检，所以不能替用户改账本。本机进程仍能读到令牌，它不是对抗本机恶意程序的凭据。

正式写入（`/add` `/update` `/retract` `/review` `/migrate` 以及接受提案）在缺少 `sessionQuery` 时返回 `503 evidence-unavailable`，不再静默跳过证据校验。`/update`、`/retract` 和 merge 必须带非空 `expectedBaseChangeId`，否则 `400 missing-base`。

常用路径：`/ping` `/state` `/history` `/changes` `/candidates` `/review` `/add` `/update` `/retract` `/objections` `/settings` `/proposals` `/injections` `/export` `/migrate`。

契约见 [docs/design/dsh-memory-host-api.md](docs/design/dsh-memory-host-api.md)。个别字段可能落后于代码，以 `packages/dsh-memory/host/http-app.js` 为准。

## 观察一条消息的流转

三个只读脚本，用来回答「我发一句话，记忆到底做了什么、往 prompt 里注入了什么」。它们不写账本、不改状态。`memory-flow-trace.mjs` 和 `memory-flow-watch.mjs` 直接复用 `host/retrieval.js` 的渲染，所以和真正进入 prompt 的原文一致。实时对照打印的是埋点当时记下的注入原文，也就是 provider 返回的那一段。

### 实时对照（推荐）—— `scripts/memory-flow-live.mjs`

跟着事件流，把一轮真正的记忆步骤收成三块，方便对照「为什么这么排」：

- **进去**：会话、轮次、你的原文。这一步只抄下来，不改对话。
- **做了什么**：规则抽出几条、账本快照、常驻约束、提示词接口有没有挂上。读账本放在步边界，是因为后面组装提示词是同步的，不能在那里等 Git。
- **出来**：注入了多少字（或 0 字 / 还没有）、候选几条、策略是留待审还是仅仅「尝试写入」。注入只读快照，不写账本；抽出来的句子默认也不进账本。

本脚本自己每秒的 `GET /trace`，以及面板刷新用的 `GET /state`、`GET /candidates` 等，默认不打印。Host 对每个路由都会记一条 `http`，所以这些轮询原来会把真正的记忆路径埋住。启动时打印的说明和每一轮卡片上的三块标题是同一套话。

**先开埋点**（用标记文件，开关不需要重启 DSH）：

```powershell
node scripts/memory-trace-switch.mjs        # 查看状态
node scripts/memory-trace-switch.mjs --on   # 打开
node scripts/memory-trace-switch.mjs --off  # 关闭
```

标记文件是 `~/.dsh/dsh-memory/trace-on`：存在即开，删除即关，每个事件检查一次，所以运行中的 Host 也会立即响应。

也可以用环境变量 `DSH_MEMORY_TRACE=1`（固定整个进程生命周期，需重启 DSH 才生效；显式设为 `0` 可否决标记文件）。优先级：显式参数 > 环境变量 > 标记文件。

然后：

```powershell
node scripts/memory-flow-live.mjs                # 对照视图，跟随最新事件
node scripts/memory-flow-live.mjs --from-start   # 从头回放
node scripts/memory-flow-live.mjs --raw-http     # 连只读轮询的原始 HTTP 也打
node scripts/memory-flow-live.mjs --compact      # 一行一条（仍然藏起轮询）
```

事件类型：

| 事件 | 含义 |
|---|---|
| `pre-step:enter` | 消息进入，带会话/轮次/消息数 |
| `observe` | 观察到的原文、lookup 路径、提取到的候选数 |
| `candidate` | 候选入队（id、类型、置信度、规则） |
| `candidate:policy` | 候选策略决策（自动接受 / 待审 / 冲突） |
| `snapshot` | 快照刷新（记忆数、被屏蔽数、head） |
| `constraints` | 约束解析结果 |
| `inject` | **真正注入 prompt 的原文**、选中/排除每条及原因、池占用 |
| `http` | 面板或本脚本的 HTTP。只读轮询默认不显示；写入会单独成一块 |
| `propose` | AI 提案入队（不写账本） |
| `search` | `memory_search` 调用结果 |

埋点是 append-only 的 `trace.jsonl`（8 MiB 上限，超出轮转一次），每次写盘失败只记 drop 计数，绝不打断对话。

### `scripts/memory-flow-trace.mjs` —— 按 14 步打印真实数据

```powershell
# 跟踪最近一轮
node scripts/memory-flow-trace.mjs

# 预演：指定一句话，走完整个流程
node scripts/memory-flow-trace.mjs --query "记住：我习惯用 pwsh 而不是 bash"

# 常驻，每轮新注入就重新追踪
node scripts/memory-flow-trace.mjs --live

# 看指定轮次 / 指定端口
node scripts/memory-flow-trace.mjs --turn 8 --port 43337
```

每一步都打真实数据，而不是示意图：

| 步 | 内容 |
|---|---|
| 1 | `agent/pre-step` 瀑布钩子签名 |
| 2 | `observe()` 取到的原文、字数、scope 形状、观察路径 |
| 3 | `extractCandidates()` 切句结果、每句是否被拒、候选的 rule/confidence |
| 4 | `turnUserMessageSeq()` 账本里真实的 `source_refs`（seq、会话、引文哈希） |
| 5 | `proposeForReview()` 候选队列真实条数、`enabled`/`autoAccept` |
| 6 | `handleCorrection()` 异议条数与被屏蔽记忆 |
| 7 | `ensureFresh()` 快照时间、TTL、快照记忆数 |
| 8 | `refreshConstraints()` 配置加载状态、fallback、约束预算 |
| 9 | `flushInjections()` 落盘结果、累计写入、calls/empty/records |
| 10 | `ensureContext()` provider 是否注册、调用次数、`skipped` 原因 |
| 11 | `buildText()` 查询切词、lookup 路径、每条的打分与排除原因 |
| 12 | `formatInjection()` 最终注入原文方框 + 长度校验 |
| 13 | prompt 发给模型、回复不进记忆的原因 |
| 14 | 接受候选后的四道闸门与真实 `changes` 历史 |

### `scripts/memory-flow-watch.mjs` —— 轻量监听

只要「这一轮注入了哪几条、占多少预算、最终原文是什么」时用它：

```powershell
node scripts/memory-flow-watch.mjs          # 常驻监听
node scripts/memory-flow-watch.mjs --once   # 只看最近一轮
node scripts/memory-flow-watch.mjs --all    # 历史全打一遍
node scripts/memory-flow-watch.mjs --query "你叫什么名字？"   # 预演
```

三个脚本都自动探测端口（`--port` 可指定），并在找不到 Host 或埋点未开时明确报错而不是静默失败。

完整的数据流转说明见 [docs/message-flow.md](docs/message-flow.md)。

## 测试

Windows 下不要把目录传给 `node --test`，按文件跑：

```powershell
node --test --test-force-exit packages/dsh-memory/test/*.test.mjs
node --test scripts/memory-flow-live.test.mjs
node --test packages/provider-git-ledger/test/*.js
node --test packages/l0-conversation/test/*.js
```

提取规则的离线评估（只测量，退出码恒为 0）：

```powershell
node packages/dsh-memory/eval/run-extraction-eval.mjs
```

阶段 1 安全边界验收时：插件约 400、账本 31、L0 7。只读审计基线（414）见 [phase0](docs/status/phase0-readonly-audit.md)。以当时 `node --test` 输出为准。

## 设计约束

1. **证据优先**：active 记忆必须带 `source_refs`；结论强度不能超过证据。
2. **单一 Writer**：只有 `MemoryLedger.apply()` 写正式记忆；Client 不直接碰 Git。
3. **失败不影响对话**：插件每条注册单独 try；提取/写入是 fire-and-forget。
4. **异议优先**：用户标记有误后，该记忆立即退出普通检索和注入，不必等 Git 撤回。
5. **AI 不批准自己**：`memory_propose` 只进运行时队列。

记忆类型：`fact` `preference` `constraint` `decision` `goal` `event` `open_loop` `hypothesis`。提取规则里的 `instruction` 会映射为 `constraint`。

## 当前缺口

- Client 仍有一份 localStorage 副本，界面已标明「未进账本」；正式记忆以 Git 账本为准
- 提取主要认中文显式说法（记住 / 决定 / 我更喜欢…）；英文和隐式偏好会漏
- 正式记忆目前都是 `global` scope，没有 workspace 隔离
- L2/L3 纯函数已有（`host/scenarios.js`、`host/persona.js`），界面尚未挂上
- `MemoryWriter` 的 gated ADD 已实现，默认 `writesEnabled: false`，生产 HTTP 仍走加固后的旧入口，尚未切到统一写入路径

阶段 0 审计见 [phase0-readonly-audit.md](docs/status/phase0-readonly-audit.md)。阶段 1 写围栏、证据闸门、抑制 fail-closed 的修复与活体验收见 [phase1-security-boundary-report.md](docs/status/phase1-security-boundary-report.md) 和 [phase1-acceptance-report.md](docs/status/phase1-acceptance-report.md)。

## 文档

完整索引：[docs/README.md](docs/README.md)。按用途：

| 目录 | 用途 | 入口 |
|---|---|---|
| [docs/investigation/](docs/investigation/) | 宿主调查 | [原生插件调查](docs/investigation/dsh-native-memory-plugin-investigation.md) |
| [docs/design/](docs/design/) | 目标架构 | [v2.1 路线图](docs/design/dsh-memory-roadmap-v2.md) |
| [docs/status/](docs/status/) | 实现与审计 | [进度](docs/status/dsh-memory-v2-progress.md) · [阶段 0](docs/status/phase0-readonly-audit.md) · [阶段 1](docs/status/phase1-security-boundary-report.md) |
| [docs/ops/](docs/ops/) | 本机验收 | [隔离验收](docs/ops/dsh-memory-phase4-acceptance.md) |

`docs/status/dsh-memory-plugin-report.md` 是 2026-10-28 的快照，内容已过时。

## 许可

本仓库当前为私有本地包（`private: true`），未声明开源许可证。
