# 已安装 DSH 的角色空间浏览器验收

`AI Brain installed DSH browser acceptance` 是单独的 Linux Web 验收，不替代既有宿主/普通 Profile 回归。GitHub Actions 使用 DSH 0.2.2-rc.5、Node 24.16.0、pnpm 11.25.0 和 Playwright 1.62.1 对应的 Chromium。公开依赖与浏览器在隔离前安装；之后宿主和浏览器只在一个新的、仅有 loopback 的网络命名空间运行。

测试走 DSH 正常 Profile 和源码 Bundle，不注入 `--patch`，不拦截/伪造浏览器 API，不使用个人资料、签入凭证或付费模型。只通过真实角色界面：

1. 打开 DSH 侧栏「角色空间」，看到未创建状态。用有标签的必填输入创建合成角色，确认创建后尚未启用，再点击启用。
2. 在「此刻」按 Tab 和 Enter 打开「日记」，验证键盘焦点、当前页标记、真实空态和 360 CSS 像素下没有横向溢出。
3. 检查「关于她」的角色档案、共同经历和成长入口。
4. 从「管理」打开自动记忆设置，保持模型整理关闭，保存暂停并确认「此刻」显示暂停、日记仍可访问。

通过时才保存五张角色面板截图。只上传合成截图，保留七天。不记录浏览器 trace、cookie、请求正文、启动 URL 或用户聊天；失败只打印受控步骤和错误类型。截图不证明模型对话、非空日记、原生 Windows Desktop 或手机应用验收。

本地复验需先备好上述固定工具，并把下列命令放在一个只开 loopback、没有其他服务的独立 Linux 网络命名空间里。输出应指定尚不存在的目录：

```bash
node scripts/ai-brain-role-browser.mjs /abs/node_modules/@deepseek-ai/dsh \
  /abs/node_modules/pnpm/bin/pnpm.mjs /usr/bin/git /abs/node_modules/playwright \
  /abs/playwright-browser-cache /abs/new-synthetic-screenshots
```

验收状态以当前提交对应的 Actions 运行结果为准。依据：[rc.5 侧栏可访问入口](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/ui-sidebar/README.md#global-panel-entries)、[Playwright Headless Shell](https://playwright.dev/docs/browsers#chromium-headless-shell)。
