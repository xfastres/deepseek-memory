# Linux DSH 宿主候选与回环证据

## 执行基线

Linux 云机是常规开发与回归环境。Windows 验收只保留 Windows 文件共享、Electron 桌面和目标安装包专属情形。S0 和 M2 的真实出站、交互来源与撤回验收不依赖 Windows，可在实装 Linux DSH 上继续；在实测前不放行。

[官方 RC.5 CLI 文档](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/apps/cli/README.md)确认 Web、headless 和 SDK。该发行线 npm 包要求 Node >=24.9；实际云机 Node v24.22.3 符合。固定的 `@deepseek-ai/dsh@0.2.2-rc.5` npm 元数据、直接 tarball 和安装请求返回 HTTP 403。官方 [Python 原生运行包](https://pypi.org/project/deepseek-harness-runtime-bin/) 还提供 Linux x64，但当前可核实的 0.2.3a3 属另一版本，其官方下载也返回 403。没有安装或运行 Linux DSH，不用 fixture 或其他版本替代真实宿主验收。当前云机虽能创建网络命名空间，但启用其中的 lo 时被 netlink 权限拒绝；不关闭探针的隔离门槛。

## 探针

沿用 [PR #12 已有的 Linux 启动与隔离流程](AI-BRAIN-M2-PRE-LINUX.md)，不另造启动入口。固定 RC.5，新 HOME/DSH_HOME 和合成凭据，要求独立仅回环的网络命名空间、显式 Git 路径：

```bash
unshare --user --map-root-user --net sh -c 'ip link set lo up && node scripts/ai-brain-m2-pre.mjs /absolute/test-prefix/node_modules/@deepseek-ai/dsh /usr/bin/git'
```

检查回环接收记录、来源和 `adapter-route` 诊断。原生启动校验与新增观察器测试合计 3/3；只覆盖版本检查、命名空间输入和最小日志字段，未对真实宿主作运行断言。

RC.5 的 [pi-ai 适配器](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/llm/llm-pi-ai/src/adapter.ts#L248-L272)会把解析后的 provider/model/baseURL 传给 `llm-pi-ai/request-headers`，这是比前置 `prepareCall/llm/stream` 更接近 SDK 发送的观察点。新增观察器只比对已知合成回环路由，不读取请求头、不记录任意 URL/正文，不将此事件用作授权或放宽现有守卫。仍须在实装 DSH 对照真正接收的 HTTP 请求，覆盖来源、准备流和路由变化；它不证明所有适配器最终出站或发送竞态已关闭。

## 实际 Linux 结果

- S3 新 [真实 HTTP 回环测试](AI-BRAIN-S3-LINUX-LOOPBACK.md)：独立进程完成撤回后，同一个已打开的角色进程的下一轮不再发送已撤回内容；冷启动保留身份与无关记忆。真实回环接收器收到四次 POST，未调用模型。
- S3 当前全包：独立复跑 **46/46**；隔离换用 PR #13 的同一锁与原子写 helper 后也是 **46/46**，未合并 Draft。
- Linux 探针本身的定向检查 **3/3**：既有启动器 2 条及新增观察器 1 条，见[日志](evidence/dsh-linux-probe/linux-probe-harness.tap)。不等于实装 DSH。回环断言针对已完成的撤回，不覆盖发送中的撤回。
