# M2-Pre · Windows DSH 0.2.2-rc.5 真实宿主探针

> [!NOTE]
> **当前仓库状态更新（2026-12-09）：** 下文为 PR #12 / #13 合并前的历史 M2-Pre 探针原始证据，全文完整保留。当前基线已完成 PR #13（`6a25e745`）与 PR #12（`54c42ee5`）合并；M2.1 已在真实安装的 DSH `0.2.2-rc.5` 上消除 `outbound:guard-unavailable` 并完成真实宿主集成、最终出站路由绑定及编译后发送前撤回阻断验收，详见 [AI-BRAIN-M2-1-INTEGRATION.md](AI-BRAIN-M2-1-INTEGRATION.md)。

运行日期 2026-12-07。使用本机安装的 Windows x64 Electron/DSH 运行时与隔离的合成输入。模型响应由本轮新建的 HTTP 回环接收器返回固定 SSE，不调用模型服务。Web 轮由实际 Web profile 的 `sessionController` 在宿主进程内发起，执行原生 agent 和 session 路径。浏览器及 RPC 网络传输不属于本轮覆盖面。

## 安装与复现

| 查验项 | 真实结果 |
|---|---|
| 分支环境 | Windows 11 Pro 10.0.26100，Git 2.48.1.windows.1，仓库运行 Node v24.14.1 |
| Windows 卸载登记 | `DeepSeek Harness` 版本 `0.2.2-rc.5`，安装到 `D:\Software\DSH` |
| 安装程序元数据 | `DeepSeek Harness.exe` FileVersion `0.2.2-rc.5`，ProductVersion `0.2.2.0`。内置 `resources/runtime/primary-runtime/runtime.json` 及实际 Electron CLI `--version` 均为 `0.2.2-rc.5` |
| 实际宿主 Node | 安装包内置二进制 `resources/runtime/primary-runtime/dependencies/node/bin/node.exe --version` 为 `v24.21.0` |
| CLI 入口 | `resources/runtime/cli/bin/dsh.cmd` 调用 Electron Node 模式与 `resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js`。开始时 PATH 无 `dsh` 命令，使用绝对安装路径运行 |
| 用户目录中的版本 | 仅读取 `%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\runtime.json` 的版本字段，为 `0.2.1-rc.3`。探针启动使用安装目录内的 RC.5 |

```powershell
Get-Command dsh,dsh.exe,dsh-desktop -All -ErrorAction SilentlyContinue
(Get-Item 'D:/Software/DSH/DeepSeek Harness.exe').VersionInfo | Select-Object FileVersion,ProductVersion
(Get-Content 'D:/Software/DSH/resources/runtime/primary-runtime/runtime.json' -Raw | ConvertFrom-Json).desktopVersion
node scripts/ai-brain-m2-pre.mjs 'D:/Software/DSH' (Get-Command git.exe).Source
```

探针每次分配全新临时目录，为三个运行隔离 `DSH_HOME` 和 `DSH_MEMORY_DATA_DIR`，清除继承的凭据与代理环境，关闭 telemetry，限制 Node 网络连接为本次请求接收器的单个 `127.0.0.1` 端口。仅 `dsh-memory` 可通过本机 Git 在本轮临时数据子目录初始化合成空账本。脚本屏蔽临时 Web 登录令牌。实测目录前缀 `ai-brain-m2-pre-YZTq7A`。未读取真实用户会话、记忆、`.env` 或 `.credentials.yaml`。

## 四组宿主证据

| 组 | 真实运行结果 | 仍需核验 |
|---|---|---|
| ① 路由字段 | 实装 RC.5 的 `prepareCall(...).config` 与 `llm/stream` 均给出 `probe-loopback` / `probe-model`。两个入口的 `baseURL` 均缺失。回环接收器实收 `POST /v1/chat/completions`，与隔离适配器显式配置一致。 | **BLOCKED** 从这两个拦截点直接获得完整三元组。M2 仍需从宿主受信路由配置获取并绑定实际 endpoint，测试改路由时的失效。 |
| ② CLI / Web 来源 | 真实 Web 控制器发起的三轮持久用户消息均为 `source.kind=user` 且有 `rpcId`。原生 `headless` CLI 跑通合成输入，`pre-step` 中为 `source.kind=user`、无 `rpcId`，退出 0。角色提取器不可把这一类别当成人类原话。 | **BLOCKED** 交互 TUI 的强人类标记。真实 CLI 帮助仍列 `tui`，但 `--profile tui --dump-default-config` 退出 1，提示 `profile "tui" does not exist`。实际 headless 证据足以区分它与 Web，仍缺交互 TUI 路径。 |
| ③ 生命周期和空闲 LLM | 原生 SessionStore 派发 `session/created` 时会话可查，派发 `session/disposed` 时已移出 store，之后 `flush(session)` 被拒。空闲 `ctx.llm.stream` 无 `sessionId` 仍实际发送 174 字节 POST 并完成 `stop`。Web 两支经真实 DSH SIGINT 处理退出 130，无超时。加载原版 `dsh-memory` 的 trace 记录 `outbound:guard-unavailable`，空闲请求仍只到达隔离接收器。 | **BLOCKED** 以现有守卫作为后台不会出站的保证。角色调度器、生产单守卫兼容和生命周期跨进程补采尚待 S0/M2。 |
| ④ 冷启动与快照 | 原版 `dsh-memory` 挂载真实宿主，空合成账本的首次 `pre-step:enter → snapshot → pre-step:exit` 为 **720 ms**，第 2、3 轮按日志毫秒时钟为 **1、0 ms**。三轮均完成。逐轮合并上下文内容净增 **1,035 / 0 / 1,131 UTF-8 字节**，对应序列化 session 事件 **2,631 / 0 / 2,727 字节**。第 1、3 轮在同一条持久 `runtime-context` 消息中同时观测到两段注册文本。第 2 轮回调内容不变，第 3 轮只改其中一段。 | **未验证** 非空真实账本、压缩落盘物理字节与模型供应商 cache 使用量。量化开销只适用于这组隔离合成输入和回调。 |

真实宿主发给本轮回环接收器的请求体字节分别是原生 Web `174,42659,42766,44104`，含旧 `dsh-memory` 的 Web `174,46300,46407,47745`，headless `26821`。首个 174 字节请求来自空闲探针，其余 Web 请求分别对应三轮。请求体包含宿主完整提示、工具和会话上下文。快照事件计数单独计算。

运行入口见 [探针脚本](../../scripts/ai-brain-m2-pre.mjs) 和 [宿主观察器](../../scripts/lib/ai-brain-host-observer.mjs)。M2-Pre 获得四类真实宿主观察，路由完整绑定与交互 TUI 来源仍有缺口。M2 保持阻塞。

