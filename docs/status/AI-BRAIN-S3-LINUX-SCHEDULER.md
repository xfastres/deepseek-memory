# AI Brain S3｜离线定时任务与回执日记

**Linux 隔离候选，只能用于新建的合成数据目录。** Draft PR #12 基线 `fde47d6df11a9e139b47b2f42b9036e5c7011e6f`。没有接入 DSH、真实用户资料、模型、网络、脚本执行器或系统服务。没有为用户自动开启、注册 cron 或添加开机启动。

## 已经跑通的行为

- 单独启动的定时进程不需要聊天进程。轮询提交同一 S3 日志；只从当前可见的合成经历选择包内 astronomy / sqlite 阅读材料。不会自动重建已经计划过的同一个来源；较早日期的计划仍可用 Owner CLI 操作。
- 自主提出计划不是授权。每个工作区 UTC 当日最多一个计划和一次自动启动。只有已有 Owner 单次授权、未暂停、未取消且仍可见的当日计划可以开始。主动撤销、暂停、取消、恢复及重试仍走原有 CLI，恢复和重试都不等于授权。日预算从未过滤的持久 `start` 事件计数；关闭、重启或撤回不会退还已发生的尝试。
- 实际读取内容、字节数与摘要验证完毕才有完成回执，没有回执的中断仍是结果不明，不自动补做。进程只对有实际回执的一天创建日记标记；同一天若在回执持久化后、日记标记落盘前退出，显式重启可补标记，不重复读取。不补离线天数。
- 日记仍从同一权威日志按可见性重建，分别呈现有来源的已记录经历、模拟情绪、确定性兴趣推断、计划和实际回执。没有新模型写成的感想、没有回填未发生的事件，撤回未被绕开。

## 在 Linux 用纯合成数据跑一次

必须在仓库根目录运行并使用 `mktemp` 新目录。`--synthetic` 只表示操作者显式选择合成沙盒；它不会推断目录内容是否含真实资料。不要使用任何真实角色、DSH、生产数据路径。二进制默认 12 tick / 5 秒间隔，每次最多 120 tick、每次间隔 100–60,000 ms、总等待最多 1 小时；结束后手动重启。此处第一轮只生成计划，再显式授权后重新启动：

```sh
demo=$(mktemp -d -t s3-scheduler-demo-XXXXXX)
node --input-type=module - "$demo" <<'JS'
import { CharacterCore } from './packages/character-core/src/index.js';
import { add } from './packages/character-core/fixtures/synthetic.js';
const core = await CharacterCore.open(process.argv[2], { enableSandboxActivities: true });
try {
  await add(core, 'A fictional stargazing activity', { time: new Date().toISOString() }, { tags: ['astronomy'] });
} finally {
  await core.close();
}
JS
before=$(node packages/character-core/bin/sandbox-scheduler.mjs --synthetic "$demo" A --ticks=1)
printf '%s\n' "$before"
task=$(printf '%s\n' "$before" | node -p "JSON.parse(require('node:fs').readFileSync(0,'utf8')).task_id")
node packages/character-core/bin/sandbox-activity.mjs "$demo" A grant "$task"
node packages/character-core/bin/sandbox-scheduler.mjs --synthetic "$demo" A --ticks=2 --interval-ms=100
node packages/character-core/bin/sandbox-activity.mjs "$demo" A read-diary "$(date -u +%F)"
```

实际 [CLI 输出](evidence/s3-scheduler/example.log)：`waiting-authorization → executed → done`，astronomy 158 字节，SHA-256 `a78a3274ce4467c29010d6362f67c69fcb856c7548efe3aefecf2f5c4f0710e0`。最后一条命令是只读日记，不会手工创建出结果。

## Linux 验证

Linux x86_64 / Node `v24.22.3`。新增真实进程测试包括无聊天定时循环、另一进程授权、暂停/恢复、取消/撤销、两个调度进程、实际读后退出 23、回执落盘后退出 24、显式重启恢复与预算不退还。测试 fixture 的强制异常退出只用于新建的合成目录。

| 有原始输出的检查 | 实跑 |
| --- | --- |
| [新增 tick 之前](evidence/s3-scheduler/red.tap) | 0/1：缺少 API |
| [自动日记接通之前](evidence/s3-scheduler/diary-red.tap) | 0/1：真实回执没有形成可读取的日记 |
| [定向调度测试](evidence/s3-scheduler/targeted.tap) | 7/7 |
| [PR #12 角色内核全包](evidence/s3-scheduler/character-core.tap) | 53/53、0 跳过 |
| [隔离替换 PR #13 锁工具后，不合并分支](evidence/s3-scheduler/hardened-combination.tap) | 53/53、0 跳过；锁来自 Draft PR #13 `7b67f895a1fe154e7997b3c2c0f5ef822e5a429c` 的原版 `lock.js` 和 `atomic-file.js` |

```sh
node --test --test-reporter=tap packages/character-core/test/sandbox-scheduler.test.js
(cd packages/character-core && node --test --test-reporter=tap)
```

TAP 只归一待验副本的本机路径和行尾空格，断言及结果未改变。并未运行 Windows、真实 DSH、服务启动器、网络或真实模型；一次真实读操作不等于泛化的代理任务授权。
