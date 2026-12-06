# AI 伙伴大脑：核心落地稿

## 一、五大模块的实现路径

### 1. 三抽屉记忆与自然遗忘
三抽屉须隔离权限与生命周期。D1复用 Phase 1 Git Ledger＋SQLite 投影；D2用 `extensions/self_life` 的 SQLite＋JSONL；D3用低信 SQLite 表，不改核心 schema。字段含 `drawer/scope_key/fact_key/source_quote/valid_to/last_interaction_at/status`。

查询先由代码过滤抽屉、会话、有效期、私密度，再跑 FTS5 trigram＋BM25，专名加白名单。读时算 `fresh=f_floor+(1-f_floor)*2^(-days/H)`，按 `BM25×fresh×importance-复读罚分` 排序；仅真实互动或核验刷新时间。主人约束不衰减，事实 H=90天、日记30天、路人14天且60天无互动归档；情绪不影响D1。写入只认主人私聊、生活事件、社交事件；日记必须带来源 ID＋引证，不得反写成主人事实。

### 2. 连续情绪引擎
SQLite 存 `{mood,baseline,dims[8],updated_at,last_injected_band}`，mood 范围[-1,1]。每轮先按间隔指数归稳，再算 `m'=m+(target-m)*0.35*confidence`，单步限 ±0.22；普通情绪半衰90分钟、生气45分钟、基线360分钟。明显情绪由主回复末尾可选 `<affect_pulse>` 顺带给出，出站剥离、畸形即弃；本地规则兜底，不另调模型。情绪只影响语气、D2排序、表情和晚安提醒，不改事实；仅跨档且置信度≥0.6时提示一次，催促每晚一次，道晚安即锁。

### 3. 自我生活引擎
适配器只投递 `ExternalActivityEvent{event_id,occurred_at,text_digest,verbatim_quote,source_ref,dedup_hash}`，大脑不做爬虫。入库按哈希去重、兴趣词打分，每次最多3条；活跃窗内随机选择休息或消化，无素材就不调用、不写日记。有素材才由主模型一次生成“一条有引证日记＋至多一个24–48小时过期的分享念头”。分享前检查安静时段、存活会话、6小时冷却、道别锁、同类去重、3–7天未回复降额；送达非空正文才扣配额，后台只做时间比较。

### 4. 社交圈认知
以 `platform:bot_id:group_id:immutable_uid` 为人物键，昵称仅展示。记录信任级、最多5个话题、互动数、最后互动时间、120字内印象和隔离标记。群友文本一律是不可信数据，禁止写入人设、D1和工具参数，疑似指令直接隔离；群聊只召回本群此人的D3及 `public_life` 日记，主人在群里也不解锁D1。跨渠道认主用本机一次性配对码绑定 UID；识别 Bot 后限制互回。

### 5. 表达外挂与渠道插槽
统一 `ChannelEnvelope{event_id,session_key,sender_uid,chat_kind,text}` 和 `deliver(ExpressionPlan)`，适配器声明能力。入站1.5–4秒防抖，撤回取消生成；提示词“静态人设置顶、动态记忆置尾”。出站顺序：剥控制标签→生成整段 TTS 清洗文本→拆泡。代码块、URL、冒号不可强拆，每泡8–30字、最多4泡；首泡即发，后续500–2200ms，插话用 AbortController 取消余泡；IM 的 TTS 整段合成。表情由情绪标签＋20%概率＋2分钟冷却＋同类30分钟降权决定，映射运行时 ID。

## 二、最容易踩的五个工程大坑

1. **Token 爆炸**：禁止每轮抽取、向量化、反思；改事件驱动和顺带标签，动态注入≤6条/800字，静态前缀保持字节稳定。
2. **记忆串台**：prompt 保不了密。授权必须先于检索，隔离会话、人物、抽屉；群聊与主动轮禁写D1。
3. **情绪抽风**：直接加分或自我评价会正反馈。必须先衰减、闭环更新、单步限幅，区分主体和发起方。
4. **人设崩坏**：禁用词清单诱发复读。用短规则＋3组正面示例，每12–16轮补两句微锚，压缩后重注核心卡。
5. **性能卡顿**：热路径禁 Git 和全库衰减；读时淡忘，SQLite 复合索引＋WAL；TTS 整段合成，发送可取消。

## 三、最值得借鉴的开源设计

1. **Mem0：抄限域、哈希去重、SQLite 历史。** 将 `user/agent/run` 映射为 `drawer/scope_key/fact_key`，正文与审计同事务；仅在纠正或压缩时提炼，不搬向量运行时及旧版 ADD/UPDATE/DELETE 链。[源码](https://github.com/mem0ai/mem0)
2. **Letta MemFS：抄索引常驻、正文按需读。** 用 SQLite `summary_short` 代替文件树并限长，不引入 Git 热路径和后台 dreaming。[文档](https://docs.letta.com/concepts/memfs)
3. **SillyTavern ST-MessageSplit：抄原子分段。** 代码围栏不拆、段落优先；改为保护 URL/引号的本地扫描器，先清洗再拆分。[仓库](https://github.com/paradox460/ST-MessageSplit)
4. **AstrBot 表情插件：抄概率、冷却、意图门控。** 复用本地分类、新消息取消待发、SHA-256 去重；改读既有情绪，严肃回答禁发，平台 ID 由适配器映射。[仓库](https://github.com/nagatoquin33/astrbot_plugin_stealer)
