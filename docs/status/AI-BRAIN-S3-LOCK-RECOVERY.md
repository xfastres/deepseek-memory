# S3 角色锁与 S0 门闩隔离兼容性

本轮源基线：Draft PR #12 `d6b639ed8ea0e0f179b05a96dffbfd9f5e37035a`，Draft PR #13 `46cb304bf221e78604fae559bf4b5c66166aa5b9`。实测 Linux x86-64 / Node v24.22.3 / Git 2.56.1；未访问真实用户数据、模型或 DSH。

## 修复

共享门闩要求诊断租期到期、同主机所有者进程已证实退出，且可取得 SQLite 排他门闩。角色库此前默认继承 Git 账本的长诊断租期；进程崩溃后，新角色进程会在旧记录尚未到期时先达到自己的等待预算。

仅为 S3 角色存储设定 1 秒缺省诊断租期。角色路径持锁期间在同一进程写日志、侧文件和内置只读活动，不启动 Git 子进程。不改变共享 Git 账本默认租期，不替换 PID 检查、不缩减原生门闩约束。对于仍存活、无法确认、异主机或残缺的所有者记录，不能按时钟直接放行。旧版本已经写入的长租约不被重写，仍按它们原有的到期和所有者规则恢复；不要混用前后版本 writer。

## 实跑

- 新定向用例经真实 S3 持锁进程留下半行后退出，再冷重开；未修时预算内超时，修后能恢复完整前缀、身份和后续追加。另验证诊断年龄不能抢占实际存活的角色写入者。
- PR #12 自带锁：全包 **45/45**。
- 隔离替换两份 PR #13 helper 文件后的 S3 全包：**45/45**；包括旧有独立进程追加、落盘后退出、异常半行、合成任务读后退出、恢复与撤回。上轮原 S3 换锁为 33/35，新活动定向换锁为 7/8，不是生产合并结果。
- 替换文件精确 Git blob：`lock.js` = `00bca4a8aa2a18f933474ed1ed565f17995314aa`，`atomic-file.js` = `eab574a669d5e8c574264ef5e4492280ff006d2b`。

从该测试副本运行 `(cd packages/character-core && node --test --test-reporter=tap)`。原始 TAP 的机器路径已去除，见 [定向失败记录](evidence/s3-lock-recovery/s3-native-red.tap)、[定向通过记录](evidence/s3-lock-recovery/s3-native-green.tap)、[自带锁全包](evidence/s3-lock-recovery/s3-original-lock.tap) 与 [加固门闩全包](evidence/s3-lock-recovery/s3-hardened-all.tap)。

这些结果不覆盖 Windows 文件共享、Git 父进程退出但子进程存活的情况、崩溃时硬件断电、多主机文件系统或真实 DSH。两条候选仍独立，未实施 S0-5，未修改 main，未启动 M2 生产集成。
