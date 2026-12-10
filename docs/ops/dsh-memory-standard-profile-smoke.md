# 标准 DSH Web Profile 安装与撤销验收

这个测试和已有的工具/跨会话夹具分开。它让已安装的 **DSH 0.2.2-rc.5 CLI** 在全新的 DSH home 初始化官方 Web Profile，仅往自己的 `package.json` 增加源码 `link:` 和一个 Bundle。随后执行离线 pnpm 安装，**不通过 `--patch` 注入插件**，用已装 Web 宿主验收：

1. 官方启动链接能认证隔离回环内的 Web 页面，能获取同源 HTML。
2. 记忆 Host ping 成功，角色 Host 报告未创建，不生成默认角色。通过真实角色接口创建合成角色，角色对话仍待启用。
3. 停止宿主，只撤销 Bundle，再运行 `pnpm remove @local/dsh-memory` 并重启。回到原 Profile 配置；hoisted 缓存链接即使留在磁盘上也不算启用，不手动删除它。未装插件的普通 DSH 仍能打开，两个插件端点都返回 404。角色身份、日记流水及推理设置文件逐字节不变。

只在 **Linux 独立网络命名空间** 中运行，里面只能有已开启的 loopback，且不得有其他服务。使用 Node 24（CI 固定 24.16.0）、已安装的 **`@deepseek-ai/dsh@0.2.2-rc.5`**、pnpm 11.25.0 的真实 JS 入口及 Git。GitHub Actions 将先在隔离外安装固定工具，再在独立命名空间运行；不要在已有 Desktop 或真实角色上运行。

```bash
node scripts/ai-brain-installed-profile.mjs "/abs/node_modules/@deepseek-ai/dsh" "/abs/node_modules/pnpm/bin/pnpm.mjs" "/usr/bin/git"
```

以当前提交的 `AI Brain installed DSH Web acceptance` 运行结果为准。源码链接与地址构造的测试通过不等于真实 Web 宿主已经通过。这项验收不覆盖浏览器界面点击、原生 Windows Desktop、跨版本数据降级或商业模型。

固定版本契约：[CLI 初始化和命令边界](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/apps/cli/reference/README.md#profile-boot)、[官方 Web Profile 初始化](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/boot/app-boot/src/profile.ts)、[Web 启动和认证](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/bundle/web-app/README.md#starting-the-web-gui)。
