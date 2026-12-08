# S0-2｜可信提取的宿主与会话生命周期复核

**状态：PR #13 隔离候选；不是实装 DSH、最终 HTTP 传输或生产 M2 验收。** 基线 `46cb304bf221e78604fae559bf4b5c66166aa5b9`，实跑 Linux x86_64 6.18.64、Node v24.22.3。对照的是 GitHub 已发布的 guard/test blob；未使用真实用户资料或模型。普通 active-model 资格不在本轮新增；生产提取路由 allowlist 仍为空。

| 闭合的边界 | 实际行为 |
| --- | --- |
| 守卫是否就绪 | 可信提取的检查/调度同时要求当前 LLM service 的出站方法仍被本实例包裹，以及 `session/disposed` 注册返回可注销句柄。缺服务、裸服务、注册不可证、方法替换、卸载或输入畸形一律拒绝。不会自行填入 `baseURL` 或扩大 allowlist。 |
| 排队任务/已准备调用 | 一次调度绑定当前安装、service 对象和已验证的方法集合。保留在同一异步上下文中的可信提取在宿主 middleware、调用配置、prepare、prepared stream 的检查继续复核；更换 LLM service，不使用已准备旧请求发送。信任限定于包能够包装的调用；不将回调或远端接收器当作物理网络拦截。 |
| 会话结束 | 使用实装探针见过的 `session/disposed(session)` 事件形状注销该 identity 的本机可信路由与干净状态，并抑制后续注入。重复的 agent start 通知不能复活相同标识。不会仅因 agent 出现 idle 或 disposed 就撤掉可能继续存在的 session。 |

## Linux 运行结果

- [先验既有 guard 套件](evidence/s0-extraction-lifecycle/prior.tap)：21/21。
- [未修，两个仅检查准入的定向断言](evidence/s0-extraction-lifecycle/red.tap)：0/2（缺少当前服务检查；没有会话注销监听）。只调用布尔/拒绝契约，没有模型请求。
- [候选定向结果](evidence/s0-extraction-lifecycle/targeted.tap)：25/25，新增的 4 个测试使用合成宿主对象。检验无服务、已替换方法、无可注销注册句柄、格式无效、会话注销、prepared service 更换、await 后的写实生命周期；确认一个正常已验证的固定夹具仍可进到本机计数器，不打开网络连接。
- [DSH 插件全包](evidence/s0-extraction-lifecycle/dsh-package.tap)：419/419，0 跳过。此为 Linux 使用本机 fixture 的单包回归，不是已安装 DSH。

```sh
node --test --test-reporter=tap packages/dsh-memory/test/trusted-extraction-lifecycle.test.mjs packages/dsh-memory/test/slice-1-3-guards.test.mjs
node --test --test-reporter=tap packages/dsh-memory/test/*.test.mjs
```

TAP 可分享版仅归一了机器上的工作目录和行末空格，不改断言或结果。仍未验证 Windows、实装 RC.5 实际 hook 可用性、原生准备流的完整路由三元组、提供方 adapter 的可信 `baseURL`、最终 HTTP network 行为，或任意不经本插件包裹的 host 路径。不能用这些本机夹具关闭 P0-3；S0 未通过生产准入，M2 仍阻塞。
