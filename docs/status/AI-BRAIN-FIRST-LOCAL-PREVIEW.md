# AI Brain 01：本地可玩版

这是 AB-10 / AB-12 首个可操作切片：真实 S3 角色，不是之前的静态 HTML。保留已有身份、日志、可见性和追加锁；新的入口不依赖 DSH，不会运行模型，也没有后台任务。以 `main@09c5472a9ccadf11c203a9725565f1979730ef8a` 为基线，不包括 #16 的未合并实验功能。

## 五分钟试用

完整解压后 Windows 双击 `Start-AI-Brain.cmd`，Linux 用 `sh start.sh`。要求 Node 24.14.1+，不需要 npm install。第一次输入：

```text
创建 小灯
记录 蓝瓷铃 | 我们把蓝瓷铃挂到窗边，下次继续贴标签。
退出
```

重开同一启动器，输入 `继续` 和 `继续 1`，无需记标题或关键词。输入 `来源` 看谁记的、何时记的；输入 `进展 贴好了绿色标签。` 保存进展。更正和撤回用 `帮助` 查看；本版只允许每条经历更正一次，不删除历史原始字节。

只用虚构数据。解压目录的 `preview-data` 是本版专用数据；不指向已有的 DSH 或其他角色。需要保留试玩就备份整个 `preview-data`，不建议放在同步盘里。这不是生产 M2、实装宿主验收或自由对话版。

## 从源码复现可携带文件夹

在源码根运行以下命令，目标目录必须不存在：

```sh
node scripts/build-ai-brain-first-preview.mjs <new-output-dir>
node scripts/ai-brain-first-preview/smoke.mjs <new-output-dir>
node --test --test-reporter=tap packages/character-core/test/companion-local.test.js
```

构建只复制少量运行文件与随包资源，不复制任何数据库、会话、凭据或日志，不替换用户已有文件夹。冒烟验证包括独立进程重启、身份、出处、进展、更正、撤回和拒绝非体验目录。回归通过与否见对应提交和 CI 日志；不以模拟回复冒充实际角色认知。
