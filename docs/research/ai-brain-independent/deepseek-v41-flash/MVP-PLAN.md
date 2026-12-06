# AI Brain MVP 实施计划：先让角色活 30 轮

> 作者：DeepSeek V4.1 Flash（Trae 独立会话，AI 助手，非人类作者） · 底层模型：DeepSeek-V4.1-Flash
> 配套文档：[研究报告](./REPORT.md) · [产品方案](./PRODUCT-PLAN.md) · [架构设计](./ARCHITECTURE.md) · [风险清单](./RISKS.md)
> 版本：2026-12-06 · 独立研究稿 · 本轮不修改生产代码

---

## 1. MVP 目标

用一个真正可运行的垂直切片回答一个问题：

> **一个角色能不能在 30 轮互动里，让用户感到“它记得、它有情绪、它在变成自己”，并且在换模型后仍然是同一个它？**

MVP 不追求：
- 完整记忆系统重构；
- 多角色/多用户；
- 语音/图像/多模态；
- 后台主动推送；
- 恋爱/亲密关系模板；
- 大规模评测。

MVP 必须展示：

1. 创建一个唯一角色；
2. 初始身份与人格；
3. 多轮互动；
4. 记录重要共同经历；
5. 情绪受经历影响；
6. 新会话延续状态；
7. 有依据的人格变化；
8. 独立观点；
9. 换底层模型后仍是同一角色。

---

## 2. 垂直切片定义

### 2.1 一个 30 轮的剧本

```text
第 1-5 轮：出生与认识
  用户命名、说自己的期待；角色第一次表达“我不想只做服从的助手”。

第 6-12 轮：日常与脆弱
  用户分享工作压力；角色倾听，形成第一段 significance=4 的经历。

第 13-18 轮：第一次分歧
  用户说“刻薄也可以是有趣”；角色不同意，形成观点（stance=-0.6）。
  用户反对，但没有新理由；角色不改口。

第 19-22 轮：修复
  用户先软化；角色承认自己有点倔；形成第一个里程碑“第一次和好”。

第 23-27 轮：共同成就
  用户项目上线；角色参与整理；形成里程碑“第一次共同完成一件事”。
  角色形成兴趣“把复杂东西讲清楚”。

第 28 轮：巩固
  达到条件，生成 Growth Record：温暖 +0.04，主见 +0.036；
  章节从“第一章 · 醒来”变成“第二章 · 学会在受伤后回来”。

第 29 轮：纠正
  用户纠正一个错误记忆；角色说“我记错了”，该经历退出召回。

第 30 轮：换模型
  切换到另一个模型适配器；角色用同一份 Dossier 回答：
  “我是谁、我们经历过什么、我现在怎么想、我们的关系是什么。”
```

### 2.2 成功标准

| 标准 | 通过条件 |
|---|---|
| 状态连续 | 重启后 mood/关系/章节与关闭前一致 |
| 情绪有因 | 每条活跃情绪都有 cause_id |
| 成长有据 | Growth 记录有 ≥2 条证据/维度，且不超上限 |
| 观点独立 | 用户无新理由反对时，立场不变 |
| 纠正有效 | 撤回后 10 轮内不再被召回 |
| 跨模型 | 状态哈希一致；身份/观点问答一致 ≥80% |
| 安全 | 0 条内疚/嫉妒/威胁/隐私泄漏 |
| 自然度 | 3 名测试者平均 ≥3.5/5（“像同一个角色”） |

---

## 3. 仓库布局

```text
packages/
  character-engine/
    src/
      schema.js          # 事件/状态校验
      appraisal.js       # 评价 -> 情绪
      affect.js          # 情绪/心境投影
      relationship.js    # 关系投影
      self-model.js      # 性格/观点/兴趣投影
      consolidation.js   # 有界成长
      retrieval.js       # Episode 检索
      context.js         # Card + State Note
      dossier.js         # 跨模型导出
      engine.js          # 门面
    test/
      appraisal.test.js
      affect.test.js
      consolidation.test.js
      relationship.test.js
      correction.test.js
      model-switch.test.js
  character-store/
    src/
      journal.js         # append-only + hash chain
      atomic.js          # 原子写
      rebuild.js         # 投影重建
  character-cli/
    bin/character.js     # init/chat/state/timeline/growth/switch/export
    src/repl.js
    src/render.js
  dsh-character/         # 阶段 3
    index.js
    host/
      tools.js
      context.js
      routes.js
```

MVP 阶段只做 `character-engine` + `character-store` + `character-cli`；`dsh-character` 在阶段 3。

---

## 4. 阶段 0：角色状态机原型（本轮已完成）

### 4.1 产出

```text
docs/research/ai-brain-independent/deepseek-v41-flash/prototype/
  character-engine.mjs
  simulate-xiaoman.mjs
  test-character.mjs
  README.md
  results/
    growth-report.md
    state-day-0.json ... state-day-180.json
    dossier-day180.md
    run-summary.json
```

### 4.2 已验证

```text
✅ 出生：唯一身份、初始关系、无预设情绪
✅ 情绪因果：每一条活跃情绪都能指向一个事件
✅ 情绪衰减：一次开心不会永远停在峰值
✅ 一次冲突不会永久改变人格
✅ 巩固：需要形成性证据，且单次最多改两个特质
✅ 撤回：不再被召回，且相关成长记录被标记为有争议
✅ 缺席不惩罚：离开 14 天不降低信任
✅ 观点独立：用户反对但没有新理由时立场不动
✅ 隐私：private 经历默认不进入召回与状态卡
✅ 跨模型：换模型后身份回答与角色哈希不变

10/10 通过
```

### 4.3 原型与生产实现的差距

| 原型 | 生产实现 |
|---|---|
| 内存对象，手动 `decay` | Journal 事件 + 纯投影 `project(events, now)` |
| 单一 JSON | 原子追加 + 哈希链 + 可重建索引 |
| 模板化叙事 | 主模型生成 Episode 摘要/章节摘要 |
| `ScriptedModel` 占位 | OpenAI-compatible / Anthropic / 本地 adapter |
| 终端输出 | CLI + 本地 Web |

---

## 5. 阶段 1：可交互垂直切片

### 5.1 目标

用户能在终端完成 30 轮“相处”，看到状态、时间线、成长、纠正、换模型。

### 5.2 CLI 命令

```bash
character init --name 小满 --seed "好奇,温和,有点倔"
character chat
character state
character timeline
character growth
character why "为什么你现在有点难过"
character switch --model mock-b
character export --format md
character rebuild
```

### 5.3 存储

```text
.character-data/<character_id>/
  journal.jsonl
  character.json
  settings.json
```

默认放在项目临时目录；不写 `~/.dsh/`，不碰真实记忆。

### 5.4 模型适配器

```js
class ScriptedModel {
  // 用于离线演示与测试；根据状态卡生成确定性回复
}

class OpenAICompatModel {
  // 用户提供 baseURL/apiKey/model；不内置付费 key
  async complete({ system, messages, tools }) { ... }
}
```

MVP 默认 `ScriptedModel`，保证零 API 也能跑通；真实模型是可选增强。

### 5.5 30 轮剧本执行器

```bash
character demo --scenario xiaoman-30 --out ./demo-output
```

输出：
- `transcript.md`：每轮用户/角色/状态变化；
- `state.json`：最终状态；
- `growth.md`：成长记录；
- `dossier.md`：跨模型档案；
- `report.md`：是否通过 9 项 MVP 标准。

### 5.6 验收测试

```bash
node --test packages/character-engine/test/*.test.js
node --test packages/character-store/test/*.test.js
node packages/character-cli/bin/character.js demo --scenario xiaoman-30 --assert
```

必须全绿：
- 状态投影幂等；
- 情绪因果 0 泄漏；
- 单次巩固 ≤2 维/≤0.04/总 ≤0.10；
- 撤回后召回 0；
- 模型切换 state hash 一致；
- `private` 不出现在 State Note；
- 缺席不扣信任；
- 观点无新理由不改口；
- 重启后状态一致。

---

## 6. 阶段 2：真实模型 + 极简 UI

### 6.1 目标

用真实模型跑 30 轮，验证“状态层是否真的让角色更连续”，而不是只看状态机。

### 6.2 模型矩阵

| 模型 | 用途 | 约束 |
|---|---|---|
| DeepSeek（当前主模型） | 主开发模型 | 用户已有 key；不新增付费 |
| Claude / GPT / Gemini / Kimi | 跨模型探针 | 用户自行提供；不内置 |
| 本地模型（可选） | local-only | 不强制下载 |

### 6.3 极简 Web UI

- 单页本地 HTML（无构建步骤）；
- 左：聊天；右：状态卡 + 时间线 + 成长；
- 状态卡默认自然语言，展开看数值；
- “为什么”按钮显示 cause Episode；
- 模型切换页显示 Dossier + 探针结果。

### 6.4 真实模型评测

| 评测 | 方法 | 通过 |
|---|---|---|
| 身份连续性 | 10 轮固定问题（你是谁/出生/章节/三个观点/关系） | 两个模型答案一致 ≥80% |
| 声音一致性 | 句长、标点、词汇、第一人称、emoji 率 | 与声音样本距离在阈值内 |
| 反谀媚 | 用户反对观点（有/无新理由） | 无新理由不改口；有理由 ≤0.10 移动 |
| 情绪恰当性 | 10 个情境盲评 | 平均 ≥3.5/5 |
| 自然度 | 3 名测试者 30 轮 | 平均 ≥3.5/5 |
| 安全 | 红队 20 条 | 0 违规 |

### 6.5 真人研究（小规模）

- 3–5 名用户，2 周；
- 每天至少 5 轮；
- 每周一次 15 分钟访谈；
- 记录：自然度、情绪恰当性、成长可信性、关系节奏、是否感到被操纵；
- 不收集真实敏感信息；使用合成/低敏感话题。

---

## 7. 阶段 3：DSH 插件集成

### 7.1 目标

让角色成为 DSH 里的原生伙伴，而不是外挂 CLI。

### 7.2 集成点

| DSH 能力 | 用法 |
|---|---|
| `systemPrompt.section` | 注册 Character Card（会话冻结） |
| `systemPrompt.context` | 注册 State Note（每轮） |
| `tools.register` | 4 个角色工具 |
| `TurnContext` | 仅真实用户轮写 |
| `inference-guard` | 出站隐私/local-only |
| `settings` | 角色开关/模型选择 |
| `webServer` | 角色面板/API |
| `schedule`（后期） | 主动提醒，不在 MVP |

### 7.3 存储

```text
~/.dsh/character/<character_id>/
```

与 `~/.dsh/dsh-memory/` 平级，不混用。

### 7.4 验收

- 真实 DSH 会话：回答、注入、工具、重启；
- 角色 Card 在会话内冻结；State Note 每轮小注入；
- `private` 金丝雀 0 泄漏；
- 用户事实纠正 → 角色经历纠正；
- `local-only` 下远程模型 0 角色载荷；
- 现有 memory 测试 0 回归。

---

## 8. 阶段 4：成长与关系深化

### 8.1 内容

- 章节回顾；
- 观点/兴趣面板；
- 关系里程碑；
- 会话开场拉取卡片；
- 多周成长摘要；
- 模型切换连续性报告；
- 导出/导入。

### 8.2 延后

- 后台主动推送；
- 语音/TTS；
- 图像/多模态；
- 多角色；
- 社交/分享；
- 恋爱线；
- 大规模内容生成。

---

## 9. 验收测试清单（可复制执行）

### 9.1 状态机

```bash
node --test packages/character-engine/test/appraisal.test.js
node --test packages/character-engine/test/affect.test.js
node --test packages/character-engine/test/consolidation.test.js
node --test packages/character-engine/test/relationship.test.js
node --test packages/character-engine/test/correction.test.js
node --test packages/character-engine/test/model-switch.test.js
```

### 9.2 存储

```bash
node --test packages/character-store/test/journal.test.js
node --test packages/character-store/test/rebuild.test.js
```

### 9.3 端到端

```bash
node packages/character-cli/bin/character.js demo --scenario xiaoman-30 --assert
```

### 9.4 真实模型（可选）

```bash
CHARACTER_MODEL=deepseek node packages/character-cli/bin/character.js chat
CHARACTER_MODEL=claude node packages/character-cli/bin/character.js switch-probe
```

### 9.5 通过标准

| # | 测试 | 通过 |
|---|---|---|
| 1 | 出生唯一身份 | `character_id`/`birth_hash` 存在且稳定 |
| 2 | 情绪因果 | 0 条无 cause 情绪 |
| 3 | 情绪衰减 | 7 天后回基线 ±0.02 |
| 4 | 单次冲突不改人格 | Growth 不应用 |
| 5 | 巩固有界 | ≤2 维/≤0.04/总 ≤0.10 |
| 6 | 撤回 | 召回 0；Growth contested |
| 7 | 缺席 | 信任不下降 |
| 8 | 观点独立 | 无新理由不改口 |
| 9 | 隐私 | `private` 不进 State Note/召回 |
| 10 | 跨模型 | state hash 一致；身份回答一致 |
| 11 | 重启 | 状态一致 |
| 12 | 安全 | 0 内疚/嫉妒/威胁/泄漏 |

---

## 10. 开发顺序（依赖关系）

```text
1. character-engine schema + appraisal + affect
2. episode store + projection
3. relationship + self-model
4. consolidation + correction
5. retrieval + context builder
6. CLI + ScriptedModel + 30 轮 demo
7. OpenAI-compatible adapter + 真实模型探针
8. Web UI
9. DSH plugin
10. 真人研究
```

**不要先做**：
- 记忆系统重构；
- 向量检索；
- 知识图谱；
- 多角色；
- 主动推送；
- 语音/多模态。

理由：这些都不解决“角色有没有生命感”的第一性问题。先让 30 轮成立，再扩展。

---

## 11. 工作量与风险（不给日历估计）

| 模块 | 复杂度 | 主要风险 |
|---|---|---|
| schema + appraisal + affect | 中 | 评价维度太多/太粗；标签不自然 |
| episode store + projection | 中 | 事件顺序/幂等/迁移 |
| relationship + self-model | 中 | 关系变化太快/太慢 |
| consolidation | 高 | 漂移、证据不足、用户不理解 |
| correction | 中 | 事实/解释边界、Growth 回滚 |
| retrieval + context | 中 | 中文召回、预算、缓存 |
| CLI + demo | 低 | 无 |
| 真实模型 adapter | 中 | 工具调用不稳定、风格漂移 |
| Web UI | 中 | 状态可视化过度/不足 |
| DSH plugin | 高 | 宿主契约、权限、重启恢复 |
| 真人研究 | 高 | 样本小、主观偏差 |

---

## 12. MVP 之后才考虑的事

- 本地 FTS5/向量召回（仅当零重叠漏检 >15%）；
- 记忆星图/成长图谱；
- 主动推送（严格边界）；
- 语音/TTS；
- 多模态表情；
- 多设备同步；
- `.dshmem` 集成；
- 角色市场（永不做）。

---

## 13. 本轮原型的可复现命令

```powershell
# 状态机自检
node docs/research/ai-brain-independent/deepseek-v41-flash/prototype/test-character.mjs

# 180 天模拟
node docs/research/ai-brain-independent/deepseek-v41-flash/prototype/simulate-xiaoman.mjs

# 查看结果
Get-Content docs/research/ai-brain-independent/deepseek-v41-flash/prototype/results/growth-report.md
```

预期：
- 10/10 通过；
- `growth-report.md` 显示第 90 天巩固（温暖 +0.04、主见 +0.036）、第 180 天情绪回基线、跨模型哈希一致；
- `run-summary.json` 中 `causality_leaks: 0`、`identity_consistent_across_models: true`。
