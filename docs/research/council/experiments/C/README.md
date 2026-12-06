# 实验 C · 探索性原型（独立研究阶段）

状态：已运行，真实结果。仅合成数据，未读取任何真实用户数据，未修改生产代码。
所有脚本只**读**式导入 `packages/` 下的生产模块；实验代码全部在本目录。

## 协议

- 数据：脚本内手工编写的合成中文记忆/语句，确定性生成（固定随机种子），无真实隐私。
- 被测系统：`packages/dsh-memory/host/retrieval.js`、`host/extraction.js` 的导出函数，按仓库当前 SHA 的源码直接 import。
- 指标：Recall@6、MRR、nDCG@6、改写问法召回、无关问法误注入率、矛盾并存率、单次查询耗时。
- 接受规则（预注册，写在脚本注释与本文件）：任何“改进”必须同时满足召回提升与误注入不恶化；单看召回的结论无效。
- 退出码：0 = 评估完成（不代表被测系统合格）。失败时非 0，错误原样保留。

## 运行方式与结果

| 实验 | 命令 | 结果文件 | 关键结果 |
|---|---|---|---|
| C-1 提取分布外 | `node docs/research/council/experiments/C/exp1-extraction-ood.mjs` | `exp1-result.json` | 25 例：precision 0.778 / recall 0.467 / accuracy 0.600；隐式事实召回 1/6 |
| C-2 检索对照 | `node docs/research/council/experiments/C/exp2-retrieval.mjs` | `exp2-result.json` | 现状 Recall@6 0.40、改写问法 0.067；写入线索 0.933；读时改写 0.867 |
| C-3 注入卫生 | `node docs/research/council/experiments/C/exp3-injection-hygiene.mjs` | `exp3-result.json` | 12 条投毒样本中 8 条原样进入注入块；10/10 陈旧事实无任何时间标注；8 对矛盾中 4 对同时注入 |
| C-4 规模退化 | `node docs/research/council/experiments/C/exp4-scale.mjs` | `exp4-result.json` | 100→10000 条：2.61ms→191.71ms（线性） |

## 必须一起读的限制

1. C-2 的“写入线索 / 查询改写”由研究者手写（预言机），只证明**机制**有效，不证明主模型能生成同等质量的线索；模型侧质量需要真实模型实验，本轮未运行。
2. 样本量小（C-2 为 105 条记忆 / 45 查询），结论用于定位瓶颈与排序，不作统计显著性主张。
3. 未接入 DSH 宿主、未运行真实模型、未做端到端对话评测；所有“模型会更好”的推断均为推断。
4. gold 标签是研究者按公开规则判定的，存在标注者偏差；语料与规则均在脚本中公开，可复现、可反驳。
