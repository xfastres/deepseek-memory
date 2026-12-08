# S3 Linux｜CLI 跨进程撤回与真实 HTTP 回环收据

**隔离验收，非原生 DSH 宿主。** Draft PR #12 基线 `f4570ce543148450316b26e0d3b4b34df9ac434d`。使用与 GitHub blob 哈希一致的角色包与本地依赖，在 Linux x86_64 / Node v24.22.3 运行；未改生产路径。

1. 调用正式 S3 CLI 的独立进程，写入两个合成共同经历。
2. 保持一个执行标准 `CharacterCore` / `LoopbackProvider` 的独立子进程长期打开。它在第一次聊天和提取时连接到真实 `127.0.0.1` HTTP 接收器。实际 chat JSON 中含待撤回经历，提取只返回零候选夹具。
3. 另一个正式 CLI 进程完成 `/withdraw` 并退出；测试先核对持久 journal 的 retract 行，不模拟发送中竞态。
4. 同一个已打开的子进程处理新一轮，接收器仍实际收到有效请求；后一轮所有请求内容中没有已撤回标记。关闭再重开后，身份不变，无关经历仍能召回。

实测收到 **4 个 TCP HTTP POST**，顺序 `chat → extract → chat → extract`，peer 确认为 `127.0.0.1`；路径 `/v1/character`、JSON、请求体字节数及 chat context 摘要见 [定向 TAP](evidence/s3-linux-loopback/targeted.tap)。冷启及全部独立角色包回归 [46/46，0 跳过](evidence/s3-linux-loopback/character-core.tap)。

```sh
node --test --test-reporter=tap packages/character-core/test/linux-loopback-lifecycle.test.js
(cd packages/character-core && node --test --test-reporter=tap)
```

这里只测试“外部进程已完成撤回 → 下一轮使用新视图”。不能追回已经发出的 HTTP，也不证明准备请求与并行撤回的最终发送边界。接收器返回固定合成结果，不是模型；没有外部 endpoint、真实用户数据、凭据、后台服务或 Windows/DSH 集成。
