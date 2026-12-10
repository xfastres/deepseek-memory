# AI Brain 产品施工状态
- 目标：唯一持续成长的角色；普通用户能够创建、交流、回顾成长；会话只是窗口。
- 基线：1bfc54c5bfe4262b2a59d2f1ef4e7807d1744b76（本文件所在提交是下一步；用 git rev-parse HEAD 获取当前 SHA，避免自引用）。
- 已合并 PR #23：a3cf127b3b548cc95bba27778b6bbaf72e6b5338；既有合成宿主证据及日记来源导航。
- 近期召回第一步：79691643e6d95f6ce76ea0a5bce92ed9e63682c3；显式续聊提示最多两条近48小时可见经历，非完整语义连续性。
- CI：main 推送触发 Ubuntu/Windows Node 24；本批次测试尚未取得结果。
- 本批次：已在启用角色工作台且无显式出生配置的宿主加入受保护创建流程、唯一身份持久化、既有角色只读兼容与角色档案入口。初始寄语为本地预设，不是模型生成。生产安装仍需角色宿主已启用；未改变默认隐私授权。
- 已提交 ceab492：同工作区下一轮 pre-step 等待已完成轮次的 pending writes；新增 owner HTTP、前端回调及立即切换测试。后续设置 3 秒防卡死降级；CI 正在运行。
- 本批次：默认旧角色的可选补全使用 S3 原账本追加两个 owner UI 事件（非聊天证据）；不修改 birth_hash/ID，详细资料仅本地，保留旧经历。新增档案兴趣及观点，禁止重复补全。待 CI 验证。
- 未完成：标准安装入口及真实宿主创建到聊天验收、双方消息语义理解、真实模型成长、叙事日记、正式自主生活、实装截图和性能证据。
- 本批次：追加本地双向对话摘录（复用 episode 来源及撤回，未授权向云端发送新摘录）；记录真实助手回复中明确表达的模拟情绪，不新增模型调用、不推断用户情绪。有限的规则驱动，不等于语义评价。CI 待验证。
- 下一步：处理标准安装和角色启用权限（现有 bundle 不启用角色 sibling）；补 legacy HTTP/UI 以及真实宿主出生→聊天验收；实现可靠的授权语义评价与叙事生成。
- 局限：本环境不能网络克隆仓库（DNS失败），通过 GitHub API 读取和提交；CI 负责完整 Node 24 回归。无真实模型授权扩大。无子代理调度。
- 可清理的四个旧分支：docs-m23-windows-acceptance、feat/ai-brain-m23-workbench、feat/ai-brain-m24-diary、feat/ai-brain-named-role-continuity（均无独有提交）；PR #23 分支已合并；当前接口无删分支操作。

## 2026-12-10｜恢复施工与回归修复
- 恢复时 main：e7fb6033ded6c8778dff2eb61d2834b716b0330f。
- 48546547583、48547327058：Windows/Ubuntu 回归均通过（查阅 Actions 作业与 Linux 原始日志）。
- 48548328684：Linux 已安装 DSH Web Host 0.2.2-rc.5 + Node 24.16.0，隔离回环 HTTP 合成回复，10 项断言通过：Owner 创建及启用、两轮不同会话、当日日记和可追溯来源、下一轮实际请求包含角色卡及日记信息。不证明真实模型回答或 Desktop UI 验收。
- 48548328728：Ubuntu Character Core 的 `linux-loopback-lifecycle.test.js` 失败，原始错误 `synthetic CLI failed: secret or PII detected`；Windows 在查询时仍运行。代码审查发现合成 UUID 和撤回指令中的随机事件 ID 可被手机号规则误识别，原失败具体 ID 未记录，不能断言已完全定位唯一原因。
- 4d4291c：合成 CLI 仅对本地生成的 UUID 重试；撤回命令的严格格式 ID 作为结构化目标由 Core 检查，不再作为自然语言证据重复扫描，保留实际 `/withdraw` 意图；不修改全局敏感文本检测。
- 01cc43b：追加确定性的手机号形状 ID、真实形状文本仍被拒绝、无效操作不改变账本的回归断言。新回归 48549458590 查询时运行中；尚未验证通过。此为 CLI 局部修复，不代表生产宿主 ID 误报全部解决。
- 当前生产连续性缺口：`context-compiler.js` 主要使用词法召回与 `recent-continuity.mjs` 的显式续聊提示，`conversation_exchange` 默认 local_only，远端不发送。`character-host-adapter.js` 的正式评价仅接受 fixture，`character-host.js` 默认未配置。L0 入口明确拒绝 compaction checkpoint 作为原始人类证据。不可把当前上下文注入或机械情绪当作语义成长验收。
- 环境限制：本次容器仍无法解析 github.com，Node 为 22.16.0；GitHub 连接器可读取并提交单文件，完整回归交由 Actions。未运行真实模型、未扩大出站权限、未调用子代理、未验收浏览器或 Desktop。
