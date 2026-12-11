# DeepSeek Memory / AI Brain（项目归档）

> **状态：停止继续施工，进入逻辑归档。**
>
> 归档日期：2026-12-11  
> 归档基线：`main@5d591e30c9965dd26d8541485a14b09e10d6c8d4`  
> 最终复盘：[AI Brain 项目最终评语与失败原因复盘](docs/archive/AI-BRAIN-PROJECT-RETROSPECTIVE-2026-12-11.md)

本仓库记录了从 DSH 长期记忆插件到 AI Brain 长期角色系统的一轮产品与工程实验。它积累了可复用的代码、宿主研究、安全边界和测试材料，但**没有完成最初设想的、经过真实用户验收的长期 AI 角色产品**。当前仓库作为历史工程档案保留，不再默认继续开发，也不代表正式发布版本。

## 当前结论

- 项目已停止新增功能和扩大架构；后续若重新定义产品，应重新审视需求，不把本仓库架构视为必须继承的设计。
- 现有代码和 Git 历史保留，避免破坏研究证据、历史实现和可追溯性。
- 截至归档基线，没有开放 PR。6 个非主分支相对 `main` 均无独有提交；相关已合并改动已在主分支。
- 最新主分支 Node 24 回归的 Ubuntu、Windows 作业通过；安装版 DSH 浏览器验收仍有失败项。不能据此宣称完整产品验收通过。
- 真实商业模型端到端行为、Windows 原生 DSH Desktop 完整验收、模型生成日记闭环和正式自主活动体验，均没有足够证据证明已完成。

## 仓库里有什么

| 路径 | 职责 / 历史范围 |
|---|---|
| `packages/dsh-memory/` | DSH 插件 Host / Client、记忆和角色宿主集成 |
| `packages/l0-conversation/` | 对话证据与完成轮时间线读取 |
| `packages/provider-git-ledger/` | Git 记忆账本 Provider |
| `packages/memory-engine/` | 记忆引擎及相关协议、检索和安全逻辑 |
| `packages/character-core/` | 角色身份、事件记录、状态投影、日记与合成活动沙盒 |
| `scripts/` | 安装检查、宿主探针、浏览器验收和诊断脚本 |
| `docs/` | 产品、架构、调查、状态、运维、研究与归档文档 |

这些包的存在不等于它们已全部组成一个完整、经过产品验收的运行系统。具体能力和证据边界以源代码、测试及有日期的验收记录为准。

## 从哪里了解项目

1. **先读最终复盘**：[/docs/archive/AI-BRAIN-PROJECT-RETROSPECTIVE-2026-12-11.md](docs/archive/AI-BRAIN-PROJECT-RETROSPECTIVE-2026-12-11.md)
2. **查看文档导航**：[/docs/README.md](docs/README.md)
3. **了解历史产品使命**：[/docs/product/AI-BRAIN-MISSION.md](docs/product/AI-BRAIN-MISSION.md)（历史愿景，不代表当前产品决策）
4. **查看最后施工快照**：[/docs/status/PRODUCT-REBUILD.md](docs/status/PRODUCT-REBUILD.md)（历史记录，不是待执行任务）
5. **查看归档前审计**：[/docs/status/AI-BRAIN-SYSTEM-AUDIT-2026-12-11.md](docs/status/AI-BRAIN-SYSTEM-AUDIT-2026-12-11.md)

## 重要边界

- 历史研究、原型测试、合成 Host、安装版 DSH Web、Windows 原生 Desktop 和真实商业模型测试属于不同证据等级，不能互相替代。
- 绿色单元测试或 CI 不代表用户体验已经完成。
- 产品使命、设计稿、路线图和研究方案不代表已经实现。
- 角色情绪、人格和日记中的主观表达是系统模拟，不构成真实意识的证据。
- 任何新项目都应重新验证用户价值、产品范围和最小闭环，不应仅因为已有代码而继续扩张。

## 归档策略

本次只整理项目入口、文档导航和状态说明，不批量移动或删除历史文件。当前 `docs/` 中存在大量相互引用的研究与状态记录；批量改路径会破坏相对链接和历史证据。旧文件保留原路径，在文档索引中明确其历史性质。源代码目录也暂不搬迁，避免在项目停止施工时引入无价值的重构风险。
