# 研究员 A 的实验

全部数据为手写合成数据（虚构人物“阿锋”及其家人、项目），不含任何真实用户记忆、会话或凭据。实验以只读方式 `import` 生产代码，不修改 `packages/`。所有命令在仓库根目录运行，Node ≥ 22（`node:sqlite` 用于 E3）。

| 编号 | 问题 | 文件 | 结果 |
|---|---|---|---|
| E1 | 生产写授权器对自然说法放行哪些写操作？ | `e1-cases.mjs`、`e1-write-authorization.mjs` | `results/e1.txt` |
| E1b | 低信任“推断写入”用什么确定性门控才挡得住注入/误归属？ | `e1b-cases.mjs`、`e1b-grounding.mjs` | `results/e1b.txt` |
| E1c | 少量追加短语能否补齐显式 save/forget 漏放且不新增误放？ | `e1c-authorizer-candidate.mjs` | `results/e1c.txt` |
| E3 | 回答所需记忆是否进入提示词？词法 / FTS5 / 画像卡 / 组合 | `e3-corpus.mjs`、`e3-queries.mjs`、`e3-recall.mjs` | `results/e3.txt`、`results/e3.json` |
| E3b | 本地小向量模型能否补上改写/隐式召回缺口？ | `e3b-embedding.mjs` | `results/e3b-*.txt`、`results/e3b-variance.txt` |
| E4 | Git Ledger 单次写入耗时、内存线性检索的规模上限 | `e4-write-latency.mjs` | `results/e4.txt` |
| — | 生产测试基线与源码 SHA | — | `results/baseline.txt` |

## 运行

```bash
node --no-warnings docs/research/council/experiments/A/e1-write-authorization.mjs      # [--json]
node --no-warnings docs/research/council/experiments/A/e1b-grounding.mjs               # [--json]
node --no-warnings docs/research/council/experiments/A/e1c-authorizer-candidate.mjs
node --no-warnings docs/research/council/experiments/A/e3-recall.mjs                   # [--fail] [--json]
node --no-warnings docs/research/council/experiments/A/e4-write-latency.mjs

# E3b 需要仓库外安装 transformers.js（--ignore-scripts 跳过 onnxruntime 的 CUDA 下载；CPU 二进制随包附带）
mkdir -p /tmp/e3b && (cd /tmp/e3b && npm init -y >/dev/null && npm install --ignore-scripts @huggingface/transformers@3)
TRANSFORMERS=/tmp/e3b/node_modules/@huggingface/transformers/dist/transformers.node.mjs \
  MODEL=Xenova/bge-small-zh-v1.5 node --no-warnings docs/research/council/experiments/A/e3b-embedding.mjs
# MODEL=Xenova/multilingual-e5-small 同理；首次运行从 Hugging Face 下载模型到 /tmp/e3b/models
```

2026-12-06 在 Linux VM 上全部退出码 0。E1/E1b/E1c/E3 是确定性的，重跑逐字一致；E4 计时有数毫秒抖动；E3b 的“纯向量”一行在相同输入下会差 1–3 条，见 `results/e3b-variance.txt`。

## 度量含义与局限（读结果前必看）

- **E3/E3b 只测“检索上限”**：所需记忆 id 是否全部出现在注入文本中。没有调用任何 LLM，不代表回答质量，也不测模型是否会被无关记忆干扰。
- **标签与规则同一作者**：E1 的 `want`、E1b 的 legit/attack/misattr、E3 的 `need`、E1c 的追加短语及负例都由我手写。E1c 的规则在看过 E1 失败后编写，E1b 的 G3 在看过误归属样例后编写，均不是留出测试，存在过拟合风险。
- **引文由我代写**：E1b 的 `quote` 是“模型可能给出的原文片段”，真实模型的引文逐字率未测。
- **token 为估算**：中文 0.6 token/字、其他 0.3 token/字（DeepSeek 官方换算），非真实 tokenizer。
- **快照/追加 token 是模拟**：E3 按“同一会话 60 轮、每轮注入文本变化即追加一次运行时上下文快照”的 DSH 行为（源码核对见报告）计数，未在真实 DSH 中运行。
- **语料规模小**：70 条人工记忆 + 程序生成的填充记忆（`filler()`，模板化，比真实记忆更同质）。60 条查询分词法/改写/隐式三类各 20。
- **E4 仅 Linux**：Windows 上的 Git 写入延迟未测。

## 方法速查（E3）

- `M0` 生产 `selectMemories()`（CJK 二元组 + 少量别名，800 字符、6 条上限）
- `M1` FTS5 trigram；`M1b` 预切二元组 + unicode61 + bm25
- `M2a` 画像卡（全部 `kind: profile` 条目，按 constraint > preference > fact 排序）按已批准 256 token（≈426 中文字符）截断；`M2` 不截断
- `M3a`/`M3` 卡 + 词法（同一运行时上下文，每轮变化即整段重发）
- `M5` 全量注入（上限参照）
- `M6` 卡 + 全部未完成事项（`open_loop`，语料中 8 条）作为会话内冻结的 system section，词法召回只放运行时上下文且排除卡内条目；快照/追加只按动态部分计
- E3b：`E1` 纯向量 top-k；`E2` 卡 + 向量（卡外）；`E3` 卡 + RRF(词法, 向量 top-20, k=60)
