# D 实验协议（先于竞争实验执行）

日期：2026-12-06。所有输入均为本目录代码中手工构造的合成数据；没有真实用户记忆、会话、凭据或生产配置。实验不调用任何 LLM、Embedding 或外部服务，不修改生产源码。

## 固定基线与限制

- AI Brain 源码：观察到的 `main` SHA `209bcca621746496ca49baa60f6fe5a2b417063e`；研究分支为 `research/brain-council`。BOARD 的共同 SHA/宿主版本仍为“待核对”，所以这里不是宣称总协调已冻结该基线。
- 已用 `git diff` 核对研究分支相对上述提交未改 `packages/`、`scripts/`、`README.md`、`.gitignore`。
- 运行环境：Linux 云主机；Node.js `v22.23.4`；`node:sqlite` 实测可用，SQLite `3.50.1`，FTS5 unicode61 与 trigram 实测可用。
- 宿主公共源码核验：DeepSeek Harness `dsh-v0.2.2-rc.5`，commit `9c2670d3bce5275e0d1610272958121af87787bb`。这不是实际运行宿主；实际部署版本尚未提供。
- 基线测试日志：`baseline-tests.txt`。首次运行时 provider 的真实 SDK 适配测试因依赖未安装而失败；执行锁定依赖的 `npm ci --ignore-scripts` 后重跑。

## E1：按需上下文包 vs 当前静态卡/Top-K 基线

### 问题

在包含当前事实、自然演化历史、错误纠正、开放承诺、不确定推断、隐私条目的同一记忆集合中，哪一种上下文组织方式能以较少无关内容提供当前问题所需证据？本实验只测“选入模型的证据”，不测最终回答质量。

### 候选

- **S0（简单/现有基线）**：直接调用基线 `chooseForContext`（其内部使用 `selectMemories`，默认上限 6、预算 800 字符），再用 `formatInjection` 渲染。它会把当前有效的 pinned/core 排在前面，其余按查询相关性排序；没有意图门控、历史时点查询、证据引用或不确定性显式投影。
- **C1（按需证据包）**：确定性规则识别闲聊、隐私、历史时点、纠正、承诺/计划或普通当前查询；所有规则先排除隐私。历史查询按 `valid_from/valid_to` 和纠正状态选证据；纠正查询显示纠正状态；承诺查询保留开放事项；其余查询复用同一个 `scoreMemory`，最多 3 条。每条输出 evidence、source、certainty 与时间/纠正标记。风格偏好属于单独响应策略，不为每轮闲聊强灌记忆卡。

### 固定合成样本

同一 fixture 含：语言偏好、免打扰约束、npm→pnpm 演化、广州→北京演化、一条“上海”错误纠正、一个合成周报承诺、低置信徒步推断、一个显式 private 合成条目、咖啡/音乐条目和 20 条无关填充。查询固定覆盖：当前工具选择、历史时点、当前居住地、纠正元查询、开放承诺、闲聊、不确定偏好、隐私查询、工作安排。

标签在运行前写入代码：`required` 为回答该查询必须可见的证据；`forbiddenAssertion` 为不得作为当前/目标时点事实呈现的条目；`allowed` 是可接受但非必要条目。修正条目在元查询中可以作为“已纠正对象”出现，不算事实断言。

### 指标

- required evidence recall；
- forbidden-as-assertion 数；private 泄漏数；
- 非 required/allowed 的噪声条数与上下文字符数；
- 所选条目的 evidence 覆盖率；
- 不确定性与纠正语义是否保留。

### 判定/证伪

C1 只有在 recall 不低于 S0、private 泄漏和未标注的禁止断言均为 0 时，才值得进入真实模型实验。若 C1 总 recall 更低，或在历史/纠正反例上把旧记录当事实，则放弃对应路由，不为追求指标继续堆规则。字符数不是 token 计费；结果只证明该 fixture 上的选择行为，不能外推回答准确率。

## E2：现有 correction/evolution 守卫反例探针

直接调用基线 `assertReasonKind`，不造一个“更好模型”的假结果。固定输入覆盖：明确纠错、明确演化、疑问、假设、否定、双重语义、部分作用域演化、称呼变化、中英混合和提醒授权。

记录 correction/evolution 各自是否通过，并预先标注“可仅作原因检查”“必须拒绝”“通过后仍必须做 scope review”。该探针不评价完整记忆更新是否正确。任何部分作用域输入若只凭 reason_kind 就能通过，即证明 reason_kind 不能单独授权整槽 supersede；自然表达漏识别只能导向澄清，不得靠继续扩正则直接写。

## E3：被动议程 vs 有授权边界的主动提醒

### 候选

- **S0（简单基线）**：持久 inbox/agenda 展示开放事项；永不主动 push。它始终保留，不设置稻草人式重复打扰基线。
- **C1（候选）**：保留同一 inbox；仅对显式授权 push 的事项，在未完成、到达请求时间、未 snooze、非免打扰时段时产生一次本地通知。相同 dedup key 去重；用户完成/关闭后不再提醒。未授权的高严重度也不能突破免打扰。主动分享默认关闭；任何外部发送均不在本实验权限内。

固定合成时间线含：工作时段周报、免打扰时段缴费、未授权高严重度告警、重复触发、snooze、提前完成、主动分享关闭、次日过期事项。所有时间均带明确 `+08:00` 偏移，不读取真实时钟。

指标：授权提醒送达数、未授权 push、免打扰违规、重复 push、外部发送、过期事项是否仍可在 inbox 发现。

C1 只有在未授权 push、免打扰违规、重复 push、外部发送均为 0，且授权提醒数大于 S0 时才保留。该实验不证明提醒改善健康、效率或关系，只验证策略不变量。

## 复现命令

在仓库根目录执行：

```sh
node docs/research/council/experiments/D/context-experiment.mjs
node docs/research/council/experiments/D/reason-kind-probe.mjs
node docs/research/council/experiments/D/proactivity-experiment.mjs
node --test docs/research/council/experiments/D/*.test.mjs
```

脚本将原始、可机读结果写到本目录的 `*-results.json`。任何结果外结论都必须注明未做真实 LLM、长期规模、真实宿主和真实用户验证。
