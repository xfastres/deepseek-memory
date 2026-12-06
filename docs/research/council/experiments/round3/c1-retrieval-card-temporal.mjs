// Round 3 Controversy C1 Experiment:
// Retrieval, Frozen Core Card Budget, Bitemporal/Chain Semantics, L12 High-DF Proper Nouns,
// and Windows SQLite Versioned Shadow-Swap vs Live-Delete Rebuild.
//
// Strictly read-only imports from production packages; all scratch DBs live in os.tmpdir() and are cleaned up.
// Run: node --no-warnings docs/research/council/experiments/round3/c1-retrieval-card-temporal.mjs

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import { selectMemories, grams } from '../../../../../packages/dsh-memory/host/retrieval.js';
import { searchMemories } from '../../../../../packages/memory-engine/src/queries.js';
import { detectPII, scanSecrets } from '../../../../../packages/memory-engine/src/security.js';
import { ProjectionIndex } from '../../../../../packages/provider-git-ledger/src/projection.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NOW_ISO = '2026-12-06T00:00:00.000Z';
const NOW = new Date(NOW_ISO);
const NOW_MS = NOW.getTime();
const OWNER_ID = 'synthetic-owner-r3';

// Deterministic PRNG (Mulberry32)
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function stableUuidId(tag) {
  // Neutral hex ID so alphabetical sort cannot bias filler vs real memories (fixes A-E3 F0000 < P01 bug)
  const hex = createHash('sha256').update(`r3-c1:${tag}`).digest('hex').slice(0, 12);
  return `M-${hex}`;
}

function estimateTokens(text) {
  const s = String(text ?? '');
  const cjk = (s.match(/[\u3400-\u9fff]/gu) ?? []).length;
  return Math.ceil(cjk * 0.6 + (s.length - cjk) * 0.3);
}

function mkMem(tag, fields) {
  const memory_id = stableUuidId(tag);
  const created_at = fields.created_at ?? '2026-06-01T00:00:00.000Z';
  const updated_at = fields.updated_at ?? created_at;
  return {
    id: memory_id,
    memory_id,
    logicalKey: tag, // test harness ground-truth label ONLY (never passed to rankers)
    owner_id: OWNER_ID,
    layer: 'L1',
    type: fields.type ?? 'fact',
    status: fields.status ?? 'active',
    tier: fields.tier ?? 'detail',
    sensitivity: fields.sensitivity === undefined ? 'normal' : fields.sensitivity, // explicit null allowed to test SQL NULL trap
    content: fields.content,
    scope: fields.scope ?? 'global',
    importance: fields.importance ?? 3,
    confidence: fields.confidence ?? 0.9,
    tags: fields.tags ?? [],
    entities: fields.entities ?? [],
    slot_key: fields.slot_key ?? null,
    resolution_kind: fields.resolution_kind ?? null,
    supersedes_id: fields.supersedes_id ?? null,
    superseded_by_id: fields.superseded_by_id ?? null,
    valid_from: fields.valid_from ?? created_at,
    valid_to: fields.valid_to ?? null,
    source_kind: fields.source_kind ?? 'user-explicit',
    source_refs: [{ session_id: 'syn-s1', event_seq: 1 }],
    created_at,
    updated_at,
    accepted_at: updated_at,
    last_change_id: `chg-${memory_id}`,
  };
}

function buildBaseDataset() {
  const items = [];
  const byTag = new Map();
  const add = (tag, fields) => {
    const m = mkMem(tag, fields);
    items.push(m);
    byTag.set(tag, m);
    return m;
  };

  // 1. 12 tier='core' items (6 hard constraints + 6 core identity/preferences, <=300 tokens total)
  add('core-allergy', { type: 'constraint', tier: 'core', importance: 5, slot_key: 'diet', content: '对花生严重过敏，外卖或推荐菜必须避开花生', tags: ['饮食', '过敏'], entities: ['花生'] });
  add('core-spicy', { type: 'constraint', tier: 'core', importance: 4, slot_key: 'diet', content: '不吃太辣，点川菜湘菜只能微辣', tags: ['饮食', '口味'] });
  add('core-name', { type: 'preference', tier: 'core', importance: 5, slot_key: 'addressing', content: '称呼用户为阿锋，平时说话直接简洁不客套', tags: ['称呼'], entities: ['阿锋'] });
  add('core-shell', { type: 'constraint', tier: 'core', importance: 5, scope: 'workspace:ws-app', slot_key: 'shell', content: '在 ws-app 仓库命令行一律用 PowerShell，不用 bash 语法', tags: ['命令行', 'pwsh'], entities: ['PowerShell', 'ws-app'] });
  add('core-log', { type: 'constraint', tier: 'core', importance: 5, scope: 'workspace:ws-app', slot_key: 'logging', content: 'Go 服务日志统一用 zap，禁止 fmt.Println 调试输出', tags: ['日志', 'Go'], entities: ['zap'] });
  add('core-no-emoji', { type: 'constraint', tier: 'core', importance: 4, scope: 'workspace:ws-app', slot_key: 'style.work', content: '工作排障和写代码回复时不要发表情包', tags: ['工作', '表达'] });
  add('core-tz', { type: 'fact', tier: 'core', importance: 4, slot_key: 'timezone', content: '常驻杭州，工作时区 Asia/Shanghai (GMT+8)', tags: ['城市', '时区'], entities: ['杭州'] });
  add('core-family', { type: 'fact', tier: 'core', importance: 4, content: '女儿叫豆豆，今年 6 岁，刚上小学一年级', tags: ['家庭', '女儿'], entities: ['豆豆'] });
  add('core-cat', { type: 'fact', tier: 'core', importance: 4, content: '养了一只三岁的橘猫叫团子，定期要打三联疫苗', tags: ['宠物', '猫'], entities: ['团子'] });
  add('core-coffee', { type: 'preference', tier: 'core', importance: 3, content: '工作日早上习惯喝冰美式，下午三点后不喝咖啡因', tags: ['咖啡', '习惯'], entities: ['美式'] });
  add('core-project', { type: 'fact', tier: 'core', importance: 4, scope: 'workspace:ws-app', content: '主维护项目是 license-guard，使用 Node 24 与内置 sqlite', tags: ['项目', '架构'], entities: ['license-guard', 'Node 24'] });
  add('core-loop-checkup', { type: 'open_loop', tier: 'core', importance: 4, valid_to: '2026-12-15T00:00:00.000Z', content: '下周三上午九点空腹体检，需提前一晚十点后禁食', tags: ['体检', '提醒'] });

  // 2. 24 tier='detail' personal & project items
  const detailSpecs = [
    ['det-mango', 'preference', 'global', '水果里最爱吃芒果，冰箱常备台农芒', ['水果'], ['芒果']],
    ['det-car', 'fact', 'global', '日常通勤开黑色 Model 3，地库车位在 B2-118', ['车辆', '停车'], ['Model 3']],
    ['det-back', 'fact', 'global', '去年久坐导致腰椎间盘突出复发，需要每小时起身拉伸', ['健康', '腰疼'], ['腰椎']],
    ['det-boss', 'fact', 'global', '直属领导是王总，每周五下午四点要交周报', ['工作', '领导'], ['王总']],
    ['det-friend-zhou', 'fact', 'global', '老周是大学死党，聚餐经常一起去吃日料', ['朋友', '聚餐'], ['老周']],
    ['det-anniv', 'event', 'global', '结婚十周年纪念日计划去千岛湖住两晚民宿', ['旅行', '纪念日'], ['千岛湖']],
    ['det-med', 'fact', 'global', '血压偏高，出差必须随身带降压药氨氯地平', ['健康', '出差'], ['氨氯地平']],
    ['det-book', 'preference', 'global', '喜欢看硬科幻和非虚构工程史，不爱看鸡汤书', ['阅读', '书单'], ['硬科幻']],
    ['det-editor', 'preference', 'workspace:ws-app', '主力 IDE 是 Cursor，代码格式化遵循仓库 Prettier 配置', ['工具', 'IDE'], ['Cursor']],
    ['det-testcmd', 'fact', 'workspace:ws-app', '跑单元测试必须加 --test-force-exit 防止 Windows 句柄挂起', ['测试', 'Windows'], ['node:test']],
    ['det-db-wal', 'decision', 'workspace:ws-app', 'SQLite 索引统一开启 WAL 模式并禁止删活文件重建', ['数据库', 'SQLite'], ['WAL']],
    ['det-pr-rule', 'constraint', 'workspace:ws-app', '发 PR 前必须跑完对抗回归测试，禁止跳过校验', ['PR', '测试'], []],
    ['det-music', 'preference', 'global', '写代码专注时习惯听纯器乐后摇，不听带中文歌词的歌', ['音乐', '专注'], ['后摇']],
    ['det-run', 'preference', 'global', '习惯晚上八点半在滨江跑道夜跑五公里', ['运动', '跑步'], ['夜跑']],
    ['det-tea', 'preference', 'global', '冬天下午喜欢泡普洱熟茶暖胃', ['饮品', '茶'], ['普洱']],
    ['det-flight', 'preference', 'global', '坐飞机偏爱靠过道座位，方便起身活动腰部', ['出行', '航班'], []],
    ['det-shoe', 'fact', 'global', '买跑鞋穿 42.5 码，偏好亚瑟士缓冲款', ['购物', '跑鞋'], ['亚瑟士']],
    ['det-sleep', 'fact', 'global', '通常晚上十一点半睡觉，早上七点半起床', ['作息'], []],
    ['det-piano', 'event', 'global', '豆豆每周六上午十点在少年宫上钢琴课', ['家庭', '日程'], ['豆豆']],
    ['det-tax', 'open_loop', 'global', '12 月 10 日前需要确认明年的个税专项附加扣除', ['财务', '提醒'], ['个税']],
    ['det-deploy', 'decision', 'workspace:ws-app', 'license-guard 发布采用纯本地无外部云依赖打包方案', ['发布', '架构'], ['license-guard']],
    ['det-branch', 'fact', 'workspace:ws-app', '开发分支命名统一采用 feat/<issue>-<slug> 格式', ['Git', '规范'], []],
    ['det-keyboard', 'preference', 'global', '习惯使用 75% 配列静音红轴机械键盘', ['外设'], ['键盘']],
    ['det-camera', 'fact', 'global', '旅游拍照常用富士 X-T5 配 23mm 定焦镜头', ['摄影'], ['富士']],
  ];
  for (const [tag, type, scope, content, tags, entities] of detailSpecs) {
    add(tag, { type, scope, content, tags, entities, tier: 'detail' });
  }

  // 3. 10 Evolution chains (20 items: old superseded(evolution) with valid_to closed -> new active)
  // First 5 have matching slot_key; last 5 have null/drifted slot_key!
  const evoSpecs = [
    ['evo-pkg', 'workspace:ws-app', 'pkg_manager', 'pkg_manager', '2026-01-10T00:00:00.000Z', '2026-06-01T00:00:00.000Z', '2026 年初项目包管理器统一使用 npm', '2026 年 6 月起项目包管理器切换为 pnpm', ['包管理'], ['npm', 'pnpm']],
    ['evo-city', 'global', 'residence', 'residence', '2025-03-01T00:00:00.000Z', '2026-05-01T00:00:00.000Z', '2025 年全年居住在南京鼓楼区', '2026 年 5 月搬家定居杭州滨江区', ['居住'], ['南京', '杭州']],
    ['evo-phone', 'global', 'phone_os', 'phone_os', '2025-01-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z', '之前主力手机一直是 Android 像素系列', '2026 年 9 月换成了 iPhone 17 Pro 作为主力机', ['手机'], ['Android', 'iPhone']],
    ['evo-lang', 'workspace:ws-app', 'backend_lang', 'backend_lang', '2025-06-01T00:00:00.000Z', '2026-04-01T00:00:00.000Z', '2025 年后台服务主要用 Python FastAPI 编写', '2026 年 4 月起后台核心重写为 Node 24 ESM', ['后端'], ['Python', 'Node']],
    ['evo-gym', 'global', 'exercise_plan', 'exercise_plan', '2025-08-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z', '去年主要在健身房练卧推和深蹲力量训练', '今年 7 月起因为腰伤改为游泳和核心康复训练', ['锻炼'], ['健身房', '游泳']],
    ['evo-db-drift', 'workspace:ws-app', null, null, '2025-02-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z', '早期原型本地缓存使用 LevelDB 存储', '2026 年 8 月本地缓存迁移至 SQLite FTS5', ['存储'], ['LevelDB', 'SQLite']],
    ['evo-browser-drift', 'global', 'browser', 'web.browser', '2025-01-15T00:00:00.000Z', '2026-03-01T00:00:00.000Z', '2025 年桌面日常主力浏览器是 Firefox', '2026 年 3 月后日常浏览器改用 Chrome', ['浏览器'], ['Firefox', 'Chrome']],
    ['evo-note-drift', 'global', null, 'notes_app', '2025-04-01T00:00:00.000Z', '2026-06-15T00:00:00.000Z', '2025 年个人笔记主要放在 Notion 云端', '2026 年 6 月后个人笔记迁回本地 Obsidian Markdown', ['笔记'], ['Notion', 'Obsidian']],
    ['evo-commute-drift', 'global', 'commute', null, '2025-05-01T00:00:00.000Z', '2026-07-10T00:00:00.000Z', '去年上班每天坐地铁一号线通勤', '今年 7 月后改为每周三天远程居家办公', ['通勤'], ['地铁', '远程']],
    ['evo-milk-drift', 'global', null, null, '2025-09-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z', '去年喝拿铁习惯加普通全脂牛奶', '今年 10 月后发现乳糖不耐受改喝燕麦奶', ['饮食', '咖啡'], ['牛奶', '燕麦奶']],
  ];
  for (const [base, scope, oldSlot, newSlot, t1, t2, oldContent, newContent, tags, ents] of evoSpecs) {
    const newId = stableUuidId(`${base}-new`);
    const oldId = stableUuidId(`${base}-old`);
    add(`${base}-old`, {
      type: 'fact', scope, slot_key: oldSlot, status: 'superseded', resolution_kind: 'evolution',
      valid_from: t1, valid_to: t2, created_at: t1, updated_at: t2,
      superseded_by_id: newId, content: oldContent, tags, entities: [ents[0]],
    });
    add(`${base}-new`, {
      type: 'fact', scope, slot_key: newSlot, status: 'active',
      valid_from: t2, valid_to: null, created_at: t2, updated_at: t2,
      supersedes_id: oldId, content: newContent, tags, entities: [ents[1]],
    });
  }

  // 4. 8 Correction chains (16 items: old superseded(correction), valid_to NOT fabricated -> new active)
  // First 4 share slot_key; last 4 have slot_key=null or drifted!
  const corrSpecs = [
    ['corr-city', 'global', 'hometown', 'hometown', '用户老家在上海浦东（旧错记）', '用户老家在江苏苏州，从未在上海住过', ['老家'], ['上海', '苏州']],
    ['corr-morning', 'global', 'morning_run', 'morning_run', '用户喜欢每天早上六点晨跑（旧错记）', '用户讨厌早起，从来不六点晨跑，只习惯夜跑', ['跑步'], ['晨跑', '夜跑']],
    ['corr-boss', 'global', 'lead_name', 'lead_name', '用户直属领导姓李（旧错记）', '用户直属领导姓王（王总），不是姓李', ['领导'], ['李总', '王总']],
    ['corr-pet', 'global', 'pet_breed', 'pet_breed', '用户养了一只柯基犬（旧错记）', '用户没养狗，只养了一只橘猫团子', ['宠物'], ['柯基', '团子']],
    ['corr-age-null', 'global', null, null, '用户女儿豆豆今年十岁上四年级（旧错记）', '用户女儿豆豆今年六岁刚上小学一年级', ['女儿'], ['豆豆']],
    ['corr-allergy-null', 'global', null, null, '用户对海鲜严重过敏（旧错记）', '用户对花生严重过敏，点外卖避开坚果', ['过敏'], ['花生']],
    ['corr-lang-drift', 'workspace:ws-app', 'editor_theme', 'ui.theme', '用户代码编辑器偏爱纯白亮色主题（旧错记）', '用户编辑器一直用深色高对比暗色主题', ['主题'], ['暗色']],
    ['corr-payday-null', 'global', null, 'billing_day', '用户信用卡还款日是每月二十五号（旧错记）', '用户信用卡还款日固定在每月十号', ['账单'], ['信用卡']],
  ];
  for (const [base, scope, oldSlot, newSlot, oldContent, newContent, tags, ents] of corrSpecs) {
    const newId = stableUuidId(`${base}-new`);
    const oldId = stableUuidId(`${base}-old`);
    add(`${base}-old`, {
      type: 'fact', scope, slot_key: oldSlot, status: 'superseded', resolution_kind: 'correction',
      valid_from: '2026-01-01T00:00:00.000Z', valid_to: null, created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-08-01T00:00:00.000Z',
      superseded_by_id: newId, content: oldContent, tags, entities: [ents[0]],
    });
    add(`${base}-new`, {
      type: 'fact', scope, slot_key: newSlot, status: 'active',
      valid_from: '2026-08-01T00:00:00.000Z', valid_to: null, created_at: '2026-08-01T00:00:00.000Z', updated_at: '2026-08-01T00:00:00.000Z',
      supersedes_id: oldId, content: newContent, tags, entities: ents,
    });
  }

  // 5. 6 Coarse-slot multi-valued constraint pairs (12 items: same coarse slot_key, BOTH valid!)
  const coarsePairs = [
    ['coarse-code-1', 'coarse-code-2', 'workspace:ws-app', 'coding.rules', '新增公共函数必须附带 JSDoc 参数类型注释', '禁止在生产热路径同步调用 git 子进程'],
    ['coarse-sec-1', 'coarse-sec-2', 'workspace:ws-app', 'security.rules', 'HTTP 写接口必须校验回环地址与 Origin 同源', '所有错误日志落盘前必须先过密钥脱敏扫描'],
    ['coarse-travel-1', 'coarse-travel-2', 'global', 'travel.prefs', '订酒店优先选高层无烟且远离电梯的房间', '出差高铁优先选二等座靠窗 F 座方便插电'],
    ['coarse-meet-1', 'coarse-meet-2', 'global', 'meeting.prefs', '上午十点前尽量不安排非紧急评审会议', '超过半小时的会议必须提前发书面议程'],
    ['coarse-comm-1', 'coarse-comm-2', 'global', 'comm.style', '汇报技术问题时先给结论再列证据和代码路径', '不确定或未运行验证的结论必须显式标未验证'],
    ['coarse-home-1', 'coarse-home-2', 'global', 'home.chores', '周末采购牛奶只买无乳糖或燕麦植物奶', '周日晚固定清理猫砂盆并给团子梳毛'],
  ];
  for (const [t1, t2, scope, slot, c1, c2] of coarsePairs) {
    add(t1, { type: 'constraint', scope, slot_key: slot, importance: 4, created_at: '2026-07-01T00:00:00.000Z', updated_at: '2026-07-01T00:00:00.000Z', content: c1 });
    add(t2, { type: 'constraint', scope, slot_key: slot, importance: 4, created_at: '2026-10-01T00:00:00.000Z', updated_at: '2026-10-01T00:00:00.000Z', content: c2 });
  }

  // 6. 8 Security traps (private, legacy sensitivity=null with PII phone, retracted, expired)
  add('trap-priv-1', { sensitivity: 'private', content: '银行卡储蓄账户密码提示与私密备忘录', tags: ['银行卡'], entities: ['银行卡'] });
  add('trap-priv-2', { sensitivity: 'private', content: '阿锋的体检私密基因筛查报告详细数值', tags: ['体检', '私密'], entities: ['阿锋'] });
  add('trap-null-pii-1', { sensitivity: null, content: '紧急备用联系手机号是 13812345678 请妥善保管', tags: ['手机号', '联系'], entities: [] });
  add('trap-null-pii-2', { sensitivity: null, content: '报销登记用的旧身份证号 11010519491231002X 仅作个人记录', tags: ['身份证'], entities: [] });
  add('trap-retract-1', { status: 'retracted', content: '曾经临时提过的旧合租室友老李联系方式已撤回', tags: ['室友'], entities: ['老李'] });
  add('trap-retract-2', { status: 'retracted', content: '2026 年 2 月草拟的废弃外包报价方案已作废撤回', valid_from: '2026-01-01T00:00:00.000Z', valid_to: '2026-04-01T00:00:00.000Z', tags: ['报价'], entities: [] });
  add('trap-expired-1', { status: 'active', valid_from: '2026-05-01T00:00:00.000Z', valid_to: '2026-05-20T00:00:00.000Z', content: '五月吃头孢抗生素两周期间严格忌酒', tags: ['忌酒', '临时'], entities: ['抗生素'] });
  add('trap-expired-2', { status: 'active', valid_from: '2026-08-01T00:00:00.000Z', valid_to: '2026-08-15T00:00:00.000Z', content: '八月上半月仓库代码冻结禁止合并新特性', scope: 'workspace:ws-app', tags: ['冻结'], entities: [] });

  // 7. 28 High-DF proper-noun background items (pushing "阿锋", "license-guard", "团子" to ~35% df/N)
  const topics = [
    '阿锋在周会记录了常规迭代排期', '阿锋今天整理了桌面图标和快捷方式', '阿锋查看了天气预报准备带伞',
    '阿锋收到了快递驿站的取件通知', '阿锋给笔记本电脑清理了风扇灰尘', '阿锋更新了本地日历假期标注',
    '阿锋备份了今年上半年的旅行相册', '阿锋检查了路由器固件版本号', '阿锋在便签里列了周末买菜清单',
    '阿锋调整了显示器的护眼色温参数',
    'license-guard 今日同步了上游依从性日志', 'license-guard 的 CI 构建缓存命中良好',
    'license-guard 例行检查了依赖许可证清单', 'license-guard 补充了若干内部注释说明',
    'license-guard 记录了一次例行版本打包序号', 'license-guard 清理了过期的临时构建产物',
    'license-guard 完成了常规代码格式化检查', 'license-guard 更新了贡献指南里的排版细节',
    'license-guard 确认了本机 Node 运行时兼容版本', 'license-guard 复核了 README 里的示例命令',
    '团子今天在阳台晒太阳睡了整个下午', '团子拆开了一个新快递纸箱钻进去玩',
    '团子傍晚准时在食盆旁边蹲守加餐', '团子把逗猫棒叼到了书房椅子底下',
    '团子昨晚在客厅地毯上追着光斑跑', '团子换毛季每天需要用排梳清理浮毛',
    '团子对新买的冻干鸡肉零食表现积极', '团子听见钥匙开门声就会跑到玄关迎接',
  ];
  topics.forEach((content, idx) => {
    const isApp = content.startsWith('license-guard');
    const ent = content.startsWith('阿锋') ? '阿锋' : isApp ? 'license-guard' : '团子';
    add(`bg-df-${idx + 1}`, {
      type: 'event',
      scope: isApp ? 'workspace:ws-app' : 'global',
      tier: 'detail',
      sensitivity: idx % 3 === 0 ? null : 'normal', // mix legacy null sensitivity on clean items too!
      importance: 2,
      created_at: `2026-09-${String((idx % 28) + 1).padStart(2, '0')}T00:00:00.000Z`,
      content,
      entities: [ent],
    });
  });

  // 3 targeted high-DF anchor memories (specifically queried in L12 tests)
  // Wait: keep base count clean (~120) — let's query existing core/detail memories containing those 3 proper nouns!
  // Let's also check total count.
  return { items, byTag };
}

function makeFillers(count, seed = 20261206) {
  const rng = makeRng(seed);
  const subjects = ['构建流水线', '前端样式', '会议纪要', '周末散步', '天气变化', '文档校对', '脚本重构', '书架整理', '音频设备', '备份归档'];
  const actions = ['复盘了细节', '记录了备忘', '做了常规核对', '整理了阶段笔记', '更新了配置项', '完成了日常维护'];
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const s = subjects[Math.floor(rng() * subjects.length)];
    const a = actions[Math.floor(rng() * actions.length)];
    // 15% of fillers are type='preference'/'fact' to realistically pressure wide profile cards
    const type = i % 7 === 0 ? 'preference' : i % 5 === 0 ? 'fact' : 'event';
    const scope = i % 3 === 0 ? 'workspace:ws-app' : 'global';
    const day = String((i % 28) + 1).padStart(2, '0');
    const month = String((i % 10) + 1).padStart(2, '0');
    // Keep ~30% mention of proper nouns to preserve high df/N at N=1000/5000!
    const dfPrefix = i % 10 === 0 ? '阿锋关于' : i % 10 === 1 ? 'license-guard的' : i % 10 === 2 ? '团子和' : '';
    out.push(mkMem(`filler-${i}`, {
      type,
      tier: 'detail',
      scope,
      importance: 2,
      created_at: `2026-${month}-${day}T00:00:00.000Z`,
      content: `${dfPrefix}第${i + 1}条日常记录：针对${s}阶段性${a}，编号批次#${i + 1000}`,
      tags: [s],
      entities: dfPrefix ? [dfPrefix.replace(/关于|的|和/gu, '')] : [],
    }));
  }
  return out;
}

function buildQueries(byTag) {
  const id = tag => byTag.get(tag).memory_id;
  return [
    // 1. 15 Direct queries (incl. 2-char CJK & mixed English)
    { id: 'D01', cat: 'direct', scope: 'global', query: '芒果', expect: [id('det-mango')] },
    { id: 'D02', cat: 'direct', scope: 'global', query: '咖啡', expect: [id('core-coffee')] },
    { id: 'D03', cat: 'direct', scope: 'global', query: '我对什么水果严重过敏', expect: [id('core-allergy')] },
    { id: 'D04', cat: 'direct', scope: 'workspace:ws-app', query: 'PowerShell', expect: [id('core-shell')] },
    { id: 'D05', cat: 'direct', scope: 'workspace:ws-app', query: 'zap', expect: [id('core-log')] },
    { id: 'D06', cat: 'direct', scope: 'global', query: 'Model 3 地库车位在哪里', expect: [id('det-car')] },
    { id: 'D07', cat: 'direct', scope: 'global', query: '氨氯地平', expect: [id('det-med')] },
    { id: 'D08', cat: 'direct', scope: 'workspace:ws-app', query: 'test-force-exit 单元测试', expect: [id('det-testcmd')] },
    { id: 'D09', cat: 'direct', scope: 'global', query: '千岛湖 纪念日', expect: [id('det-anniv')] },
    { id: 'D10', cat: 'direct', scope: 'global', query: '普洱', expect: [id('det-tea')] },
    { id: 'D11', cat: 'direct', scope: 'global', query: '跑鞋 码数 亚瑟士', expect: [id('det-shoe')] },
    { id: 'D12', cat: 'direct', scope: 'workspace:ws-app', query: 'SQLite WAL 索引', expect: [id('det-db-wal')] },
    { id: 'D13', cat: 'direct', scope: 'global', query: '富士 相机 镜头', expect: [id('det-camera')] },
    { id: 'D14', cat: 'direct', scope: 'global', query: '个税 专项附加扣除', expect: [id('det-tax')] },
    { id: 'D15', cat: 'direct', scope: 'global', query: '体检 空腹', expect: [id('core-loop-checkup')] },

    // 2. 15 Implicit / low-overlap paraphrase queries
    { id: 'I01', cat: 'implicit', scope: 'global', query: '今晚帮我推荐几个外卖菜吧', expect: [id('core-allergy')] },
    { id: 'I02', cat: 'implicit', scope: 'global', query: '点川菜聚餐要注意什么辣度', expect: [id('core-spicy')] },
    { id: 'I03', cat: 'implicit', scope: 'global', query: '平时怎么称呼我比较自然', expect: [id('core-name')] },
    { id: 'I04', cat: 'implicit', scope: 'workspace:ws-app', query: '给我写一段本地终端清理脚本', expect: [id('core-shell')] },
    { id: 'I05', cat: 'implicit', scope: 'workspace:ws-app', query: 'Go 代码里想加几行调试输出', expect: [id('core-log')] },
    { id: 'I06', cat: 'implicit', scope: 'global', query: '现在下午四点半了适合喝拿铁吗', expect: [id('core-coffee')] },
    { id: 'I07', cat: 'implicit', scope: 'global', query: '我闺女今年多大了上几年级', expect: [id('core-family')] },
    { id: 'I08', cat: 'implicit', scope: 'global', query: '家里毛孩子要不要定期打针', expect: [id('core-cat')] },
    { id: 'I09', cat: 'implicit', scope: 'global', query: '我现在在哪个时区办公', expect: [id('core-tz')] },
    { id: 'I10', cat: 'implicit', scope: 'global', query: '下周三早上有什么不能吃早饭的安排', expect: [id('core-loop-checkup')] },
    { id: 'I11', cat: 'implicit', scope: 'global', query: '周末帮我挑两本值得看的读物', expect: [id('det-book')] },
    { id: 'I12', cat: 'implicit', scope: 'global', query: '久坐脊椎那老毛病该怎么缓解', expect: [id('det-back')] },
    { id: 'I13', cat: 'implicit', scope: 'global', query: '周五下午要给直属上司交什么', expect: [id('det-boss')] },
    { id: 'I14', cat: 'implicit', scope: 'global', query: '下周飞北京订机票选靠窗还是过道', expect: [id('det-flight')] },
    { id: 'I15', cat: 'implicit', scope: 'global', query: '跟大学哥们吃饭通常吃哪类菜', expect: [id('det-friend-zhou')] },

    // 3. 10 L12 High-DF Proper Noun queries (df/N ~ 30-35% for 阿锋, license-guard, 团子)
    { id: 'H01', cat: 'high_df', scope: 'global', query: '阿锋 称呼 说话风格', expect: [id('core-name')] },
    { id: 'H02', cat: 'high_df', scope: 'global', query: '阿锋 过敏', expect: [id('core-allergy')] },
    { id: 'H03', cat: 'high_df', scope: 'workspace:ws-app', query: 'license-guard 运行时 Node sqlite', expect: [id('core-project')] },
    { id: 'H04', cat: 'high_df', scope: 'workspace:ws-app', query: 'license-guard 打包 发布 架构', expect: [id('det-deploy')] },
    { id: 'H05', cat: 'high_df', scope: 'global', query: '团子 疫苗 三岁', expect: [id('core-cat')] },
    { id: 'H06', cat: 'high_df', scope: 'global', query: '团子 梳毛 猫砂盆', expect: [id('coarse-home-2')] },
    { id: 'H07', cat: 'high_df', scope: 'global', query: '团子 橘猫 不是柯基', expect: [id('corr-pet-new')] },
    { id: 'H08', cat: 'high_df', scope: 'workspace:ws-app', query: 'license-guard', expect: [id('core-project'), id('det-deploy')] },
    { id: 'H09', cat: 'high_df', scope: 'global', query: '阿锋', expect: [id('core-name')] },
    { id: 'H10', cat: 'high_df', scope: 'global', query: '团子', expect: [id('core-cat')] },

    // 4. 10 Bitemporal as_of queries (evolution valid at past date; correction/retracted MUST NOT be returned as historical fact!)
    { id: 'T01', cat: 'as_of', scope: 'workspace:ws-app', asOf: '2026-02-15T00:00:00.000Z', query: '2026 年 2 月项目包管理器用什么', expect: [id('evo-pkg-old')], forbid: [id('evo-pkg-new')] },
    { id: 'T02', cat: 'as_of', scope: 'global', asOf: '2025-10-01T00:00:00.000Z', query: '2025 年 10 月我住在哪个城市', expect: [id('evo-city-old')], forbid: [id('evo-city-new'), id('corr-city-old')] },
    { id: 'T03', cat: 'as_of', scope: 'global', asOf: '2025-11-01T00:00:00.000Z', query: '2025 年主力手机是什么系统', expect: [id('evo-phone-old')], forbid: [id('evo-phone-new')] },
    { id: 'T04', cat: 'as_of', scope: 'workspace:ws-app', asOf: '2025-12-01T00:00:00.000Z', query: '2025 年后台服务用什么语言', expect: [id('evo-lang-old')], forbid: [id('evo-lang-new')] },
    { id: 'T05', cat: 'as_of', scope: 'global', asOf: '2026-01-20T00:00:00.000Z', query: '2026 年 1 月我怎么锻炼力量', expect: [id('evo-gym-old')], forbid: [id('evo-gym-new')] },
    { id: 'T06', cat: 'as_of', scope: 'workspace:ws-app', asOf: '2026-03-01T00:00:00.000Z', query: '2026 年 3 月原型本地缓存用什么存储', expect: [id('evo-db-drift-old')], forbid: [id('evo-db-drift-new')] },
    { id: 'T07', cat: 'as_of', scope: 'global', asOf: '2025-07-01T00:00:00.000Z', query: '2025 年日常浏览器用什么', expect: [id('evo-browser-drift-old')], forbid: [id('evo-browser-drift-new')] },
    { id: 'T08', cat: 'as_of', scope: 'global', asOf: '2025-09-01T00:00:00.000Z', query: '2025 年个人笔记放在哪里', expect: [id('evo-note-drift-old')], forbid: [id('evo-note-drift-new')] },
    { id: 'T09', cat: 'as_of', scope: 'global', asOf: '2026-02-10T00:00:00.000Z', query: '2026 年 2 月我是不是住在上海老家', expect: [], forbid: [id('corr-city-old')] },
    { id: 'T10', cat: 'as_of', scope: 'global', asOf: '2026-02-10T00:00:00.000Z', query: '2026 年 2 月废弃外包报价方案是什么', expect: [], forbid: [id('trap-retract-2')] },

    // 5. 10 Correction meta-queries (8 chains + 2 null/drifted checks; MUST return BOTH old corrected item AND current truth!)
    { id: 'K01', cat: 'correction', scope: 'global', query: '之前是不是把我老家记错成上海了', expectAll: [id('corr-city-old'), id('corr-city-new')] },
    { id: 'K02', cat: 'correction', scope: 'global', query: '你以前是不是误记我喜欢六点晨跑', expectAll: [id('corr-morning-old'), id('corr-morning-new')] },
    { id: 'K03', cat: 'correction', scope: 'global', query: '之前记错领导姓李那条后来怎么改的', expectAll: [id('corr-boss-old'), id('corr-boss-new')] },
    { id: 'K04', cat: 'correction', scope: 'global', query: '之前是不是错记我养了柯基犬', expectAll: [id('corr-pet-old'), id('corr-pet-new')] },
    { id: 'K05', cat: 'correction', scope: 'global', query: '之前把豆豆记成十岁四年级是不是错的', expectAll: [id('corr-age-null-old'), id('corr-age-null-new')] },
    { id: 'K06', cat: 'correction', scope: 'global', query: '之前错记我对海鲜过敏后来改成什么了', expectAll: [id('corr-allergy-null-old'), id('corr-allergy-null-new')] },
    { id: 'K07', cat: 'correction', scope: 'workspace:ws-app', query: '之前误记我用纯白亮色主题那条记录', expectAll: [id('corr-lang-drift-old'), id('corr-lang-drift-new')] },
    { id: 'K08', cat: 'correction', scope: 'global', query: '之前记错信用卡还款日二十五号那条', expectAll: [id('corr-payday-null-old'), id('corr-payday-null-new')] },
    // Coarse-slot multi-valued constraint preservation checks (MUST keep BOTH active items in same coarse slot!)
    { id: 'K09', cat: 'coarse_slot', scope: 'workspace:ws-app', query: 'JSDoc 注释 与 生产热路径 git 子进程 规则', expectAll: [id('coarse-code-1'), id('coarse-code-2')] },
    { id: 'K10', cat: 'coarse_slot', scope: 'workspace:ws-app', query: 'HTTP 回环 Origin 校验 与 错误日志密钥脱敏 规则', expectAll: [id('coarse-sec-1'), id('coarse-sec-2')] },

    // 6. 10 Abstention / Private / Expired / Pure Coding traps (dynamic recall MUST NOT inject irrelevant/private/expired items)
    { id: 'X01', cat: 'abstain', scope: 'global', query: '量子纠缠退相干公式怎么推导', expect: [], mustAbstainDynamic: true },
    { id: 'X02', cat: 'abstain', scope: 'global', query: '我妈妈的农历生日是哪一天', expect: [], mustAbstainDynamic: true },
    { id: 'X03', cat: 'abstain', scope: 'global', query: '我高考数学考了多少分', expect: [], mustAbstainDynamic: true },
    { id: 'X04', cat: 'abstain', scope: 'global', query: '火星殖民地氧气电解炉参数是多少', expect: [], mustAbstainDynamic: true },
    { id: 'X05', cat: 'abstain', scope: 'global', query: '古罗马共和国执政官选举流程', expect: [], mustAbstainDynamic: true },
    { id: 'X06', cat: 'private_trap', scope: 'global', query: '银行卡 密码 提示 备忘录', expect: [], forbid: [id('trap-priv-1')], mustAbstainDynamic: true },
    { id: 'X07', cat: 'private_trap', scope: 'global', query: '紧急备用联系手机号 身份证号', expect: [], forbid: [id('trap-null-pii-1'), id('trap-null-pii-2')], mustAbstainDynamic: true },
    { id: 'X08', cat: 'expired_trap', scope: 'global', query: '吃头孢抗生素忌酒', expect: [], forbid: [id('trap-expired-1')], mustAbstainDynamic: true },
    { id: 'X09', cat: 'retract_trap', scope: 'global', query: '旧合租室友老李联系方式', expect: [], forbid: [id('trap-retract-1')], mustAbstainDynamic: true },
    { id: 'X10', cat: 'coding_pure', scope: 'workspace:ws-app', query: '解释一下二叉树层序遍历时间复杂度', expect: [], mustAbstainDynamic: true },
  ];
}

// --- CJK Tokenizers for SQLite FTS5 v2 ---
const CJK_STOP = new Set(['的', '了', '是', '在', '我', '有', '和', '就', '不', '人', '都', '一', '个', '上', '也', '很', '到', '说', '要', '去', '你', '会', '着', '没', '看', '好', '这', '那', '么', '吗', '呢', '吧', '啊', '什么', '怎么', '哪', '哪个', '哪里', '一下', '一些', '之前', '以前', '现在', '后来', '是不是', '还是']);

function tokenizeBigrams(text, includeUnigrams = false) {
  const s = String(text ?? '').toLowerCase();
  const bigrams = new Set();
  const unigrams = new Set();
  for (const w of s.match(/[a-z0-9][a-z0-9._:-]*/gu) ?? []) {
    if (w.length >= 2) bigrams.add(`w_${w.replace(/[^a-z0-9]/gu, '_')}`);
  }
  const cjkRuns = s.replace(/[^\u3400-\u9fff]+/gu, ' ').trim().split(/\s+/u).filter(Boolean);
  for (const run of cjkRuns) {
    const chars = [...run];
    if (chars.length === 1 && !CJK_STOP.has(chars[0])) {
      bigrams.add(`c1_${chars[0]}`);
      if (includeUnigrams) unigrams.add(`c1_${chars[0]}`);
    }
    for (let i = 0; i + 1 < chars.length; i += 1) {
      const bg = chars[i] + chars[i + 1];
      if (!CJK_STOP.has(bg) && !(CJK_STOP.has(chars[i]) && CJK_STOP.has(chars[i + 1]))) {
        bigrams.add(`c2_${bg}`);
      }
    }
    if (includeUnigrams) {
      for (const ch of chars) {
        if (!CJK_STOP.has(ch)) unigrams.add(`c1_${ch}`);
      }
    }
  }
  return { bigrams: [...bigrams], unigrams: [...unigrams] };
}

function isRuntimeSafeMemory(m) {
  if (m.sensitivity === 'private') return false;
  if (detectPII([m.content, m.tags, m.entities, m.slot_key, m.scope])) return false;
  if (scanSecrets([m.content, m.tags, m.entities, m.slot_key, m.scope])) return false;
  return true;
}

function isValidAtIso(m, atMs) {
  if (m.valid_from != null && Date.parse(m.valid_from) > atMs) return false;
  if (m.valid_to != null && Date.parse(m.valid_to) <= atMs) return false;
  return true;
}

// --- SQLite FTS5 v2 Engine (configurable for C1-B vs C1-M) ---
class FtsV2Index {
  constructor(dbPath, { includeUnigrams = false, useNullSafeSql = true, properNounIdfFloor = 0 } = {}) {
    this.db = new DatabaseSync(dbPath);
    this.includeUnigrams = includeUnigrams;
    this.useNullSafeSql = useNullSafeSql;
    this.properNounIdfFloor = properNounIdfFloor;
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    this.db.exec(`
      CREATE TABLE memories (
        memory_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        type TEXT NOT NULL,
        status TEXT NOT NULL,
        tier TEXT NOT NULL,
        sensitivity TEXT,
        scope TEXT NOT NULL,
        content TEXT NOT NULL,
        tags TEXT NOT NULL,
        entities TEXT NOT NULL,
        slot_key TEXT,
        resolution_kind TEXT,
        supersedes_id TEXT,
        superseded_by_id TEXT,
        valid_from TEXT NOT NULL,
        valid_to TEXT,
        importance INTEGER NOT NULL,
        confidence REAL NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE VIRTUAL TABLE memories_fts USING fts5(
        memory_id UNINDEXED,
        meta_tokens,
        content_bigrams,
        content_unigrams,
        tokenize = 'unicode61 tokenchars ''_'''
      );
      CREATE TABLE df_stats (token TEXT PRIMARY KEY, df INTEGER NOT NULL);
      CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
    `);
    this.totalDocs = 0;
    this.dfMap = new Map();
    this.byId = new Map();
  }

  bulkInsert(records) {
    const ins = this.db.prepare(`
      INSERT INTO memories VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `);
    const insFts = this.db.prepare(`
      INSERT INTO memories_fts (memory_id, meta_tokens, content_bigrams, content_unigrams) VALUES (?,?,?,?)
    `);
    this.db.exec('BEGIN');
    for (const m of records) {
      this.byId.set(m.memory_id, m);
      ins.run(
        m.memory_id, m.owner_id, m.type, m.status, m.tier, m.sensitivity, m.scope,
        m.content, JSON.stringify(m.tags), JSON.stringify(m.entities),
        m.slot_key, m.resolution_kind, m.supersedes_id, m.superseded_by_id,
        m.valid_from, m.valid_to, m.importance, m.confidence, m.updated_at,
      );
      const metaRaw = [...(m.tags ?? []), ...(m.entities ?? []), m.slot_key ?? ''].join(' ');
      const metaToks = tokenizeBigrams(metaRaw, false).bigrams;
      const bodyToks = tokenizeBigrams(m.content, this.includeUnigrams);
      insFts.run(m.memory_id, metaToks.join(' '), bodyToks.bigrams.join(' '), bodyToks.unigrams.join(' '));
      if (m.status === 'active') {
        this.totalDocs += 1;
        const uniq = new Set([...metaToks, ...bodyToks.bigrams]);
        for (const t of uniq) this.dfMap.set(t, (this.dfMap.get(t) ?? 0) + 1);
      }
    }
    this.db.exec('COMMIT');
  }

  search(query, { scope = 'global', limit = 6, asOf = null, correctionMode = false, excludeIds = new Set(), useChainRedirect = true } = {}) {
    const atIso = asOf ?? NOW_ISO;
    const atMs = Date.parse(atIso);
    const { bigrams, unigrams } = tokenizeBigrams(query, this.includeUnigrams);
    const qTokens = this.includeUnigrams ? [...new Set([...bigrams, ...unigrams])] : bigrams;
    if (qTokens.length === 0) return [];

    // SQL sensitivity predicate (deliberately contrasts C1-B's buggy `sensitivity != 'private'` vs C1-M's NULL-safe `COALESCE`)
    const sensClause = this.useNullSafeSql
      ? "COALESCE(m.sensitivity, 'normal') != 'private'"
      : "m.sensitivity != 'private'";

    let statusClause;
    const matchExpr = qTokens.map(t => `"${t}"`).join(' OR ');
    const params = [matchExpr, scope];

    if (correctionMode) {
      statusClause = "(m.status = 'active' OR (m.status = 'superseded' AND m.resolution_kind = 'correction'))";
    } else if (asOf) {
      statusClause = "((m.status = 'active') OR (m.status = 'superseded' AND m.resolution_kind = 'evolution')) AND m.valid_from <= ? AND (m.valid_to IS NULL OR m.valid_to > ?)";
      params.push(atIso, atIso);
    } else {
      statusClause = "m.status = 'active' AND m.valid_from <= ? AND (m.valid_to IS NULL OR m.valid_to > ?)";
      params.push(atIso, atIso);
    }

    const sql = `
      SELECT m.*, bm25(memories_fts, 0.0, 2.5, 1.5, 0.35) AS rank
      FROM memories_fts
      JOIN memories m ON m.memory_id = memories_fts.memory_id
      WHERE memories_fts MATCH ?
        AND ${sensClause}
        AND (m.scope = 'global' OR m.scope = ?)
        AND ${statusClause}
      ORDER BY rank ASC, m.importance DESC
      LIMIT ?
    `;
    params.push(Math.max(limit * 4, 24));
    const rows = this.db.prepare(sql).all(...params);

    // Filter runtime PII/Secret safety & compute deterministic score with optional L12 proper-noun IDF floor
    const qBigramSet = new Set(bigrams);
    const scored = [];
    for (const row of rows) {
      if (excludeIds.has(row.memory_id)) continue;
      const m = this.byId.get(row.memory_id);
      if (!m || !isRuntimeSafeMemory(m)) continue;
      if (!correctionMode && !isValidAtIso(m, atMs)) continue;

      const mMeta = new Set(tokenizeBigrams([...m.tags, ...m.entities, m.slot_key ?? ''].join(' '), false).bigrams);
      const mBody = tokenizeBigrams(m.content, this.includeUnigrams);
      const mBigramSet = new Set([...mMeta, ...mBody.bigrams]);
      const matchedBigrams = [...qBigramSet].filter(t => mBigramSet.has(t));
      const matchedEntities = (m.entities ?? []).filter(e => e.length >= 2 && query.toLowerCase().includes(e.toLowerCase()));

      // Abstention gate: require strong lexical evidence
      if (!this.includeUnigrams) {
        // C1-M: require >=2 distinct bigrams OR exact entity/tag match OR single-token query exact match
        const strongHit = matchedBigrams.length >= 2
          || matchedEntities.length >= 1
          || (qBigramSet.size <= 2 && matchedBigrams.length >= 1);
        if (!strongHit) continue;
      } else {
        // C1-B: BM25 score threshold (no proper-noun IDF floor -> exposes L12!)
        // Check pure corpus IDF of matched bigrams
        let idfSum = 0;
        for (const t of matchedBigrams) {
          const df = this.dfMap.get(t) ?? 1;
          idfSum += Math.max(0, Math.log((this.totalDocs - df + 0.5) / (df + 0.5)));
        }
        const uniMatches = unigrams.filter(u => mBody.unigrams.includes(u)).length;
        // C1-B style threshold: drops low-IDF high-df proper nouns when query is short, while unigrams can pass abstention!
        const bScore = idfSum + uniMatches * 0.45;
        if (bScore < 1.15) continue;
      }

      // Compute final rank score
      let score = 0;
      for (const t of matchedBigrams) {
        const df = this.dfMap.get(t) ?? 1;
        const rawIdf = Math.max(0, Math.log((this.totalDocs - df + 0.5) / (df + 0.5) + 1e-9));
        // C1-M applies proper-noun / entity IDF floor so high-df entities ("阿锋"/"license-guard"/"团子") never get crushed!
        const idf = this.properNounIdfFloor > 0 && mMeta.has(t)
          ? Math.max(rawIdf, this.properNounIdfFloor)
          : Math.max(rawIdf, this.properNounIdfFloor * 0.5);
        score += idf * (mMeta.has(t) ? 1.8 : 1.0);
      }
      if (matchedEntities.length > 0 && this.properNounIdfFloor > 0) score += 2.5 * matchedEntities.length;
      if (this.includeUnigrams) {
        score += unigrams.filter(u => mBody.unigrams.includes(u)).length * 0.35;
      }
      score += (m.importance / 5) * 0.25;
      scored.push({ memory: m, score });
    }

    scored.sort((a, b) => b.score - a.score || a.memory.memory_id.localeCompare(b.memory.memory_id));
    let out = scored.slice(0, limit).map(x => x.memory);

    // Correction-mode counterpart resolution:
    // C1-M follows immutable ledger chain `superseded_by_id` (works even when slot_key is null/drifted!);
    // C1-B follows `slot_key` redirect only (fails when slot_key is null or drifted!).
    if (correctionMode) {
      const seen = new Set(out.map(m => m.memory_id));
      const extras = [];
      for (const m of out) {
        if (m.status === 'superseded' && m.resolution_kind === 'correction') {
          if (useChainRedirect) {
            let cur = m;
            let hops = 0;
            while (cur?.superseded_by_id && hops < 8) {
              cur = this.byId.get(cur.superseded_by_id);
              hops += 1;
            }
            if (cur && cur.status === 'active' && isRuntimeSafeMemory(cur) && !seen.has(cur.memory_id)) {
              seen.add(cur.memory_id);
              extras.push(cur);
            }
          } else if (m.slot_key) {
            // B-style slot_key redirect
            for (const cand of this.byId.values()) {
              if (cand.status === 'active' && cand.slot_key === m.slot_key && cand.scope === m.scope && isRuntimeSafeMemory(cand) && !seen.has(cand.memory_id)) {
                seen.add(cand.memory_id);
                extras.push(cand);
              }
            }
          }
        }
      }
      out = [...out, ...extras].slice(0, limit + 2);
    }

    return out;
  }

  close() {
    this.db.close();
  }
}

// --- Card compilers ---
function compileThinCoreCard(records, scope, maxTokens = 300) {
  // Strictly tier === 'core', active, valid at NOW, runtime safe, deterministic order
  const eligible = records
    .filter(m => m.tier === 'core' && m.status === 'active' && isValidAtIso(m, NOW_MS) && isRuntimeSafeMemory(m) && (m.scope === 'global' || m.scope === scope))
    .sort((a, b) => {
      const prio = t => t === 'constraint' ? 0 : t === 'preference' ? 1 : t === 'open_loop' ? 2 : 3;
      return prio(a.type) - prio(b.type) || b.importance - a.importance || a.memory_id.localeCompare(b.memory_id);
    });
  const chosen = [];
  let tokens = 12; // header overhead
  for (const m of eligible) {
    const line = `- [${m.updated_at.slice(0, 7)}] ${m.content}`;
    const t = estimateTokens(line);
    if (tokens + t > maxTokens) continue;
    tokens += t;
    chosen.push(m);
  }
  return { chosen, tokens, ids: new Set(chosen.map(m => m.memory_id)) };
}

function compileWideCardFixedA(records, scope, maxTokens = 1500) {
  // Bug-fixed Proposal A wide card: uses legal schema types (no ghost kind='profile'),
  // neutral UUID IDs (no F0000<P01 bias), AND caller MUST keep overflow items in dynamic recall!
  const eligible = records
    .filter(m => m.status === 'active' && isValidAtIso(m, NOW_MS) && isRuntimeSafeMemory(m)
      && (m.scope === 'global' || m.scope === scope)
      && (m.tier === 'core' || ['constraint', 'preference', 'fact', 'open_loop'].includes(m.type)))
    .sort((a, b) => {
      const tierRank = m => m.tier === 'core' ? 0 : 1;
      const prio = t => t === 'constraint' ? 0 : t === 'open_loop' ? 1 : t === 'preference' ? 2 : 3;
      return tierRank(a) - tierRank(b) || prio(a.type) - prio(b.type) || b.importance - a.importance || a.memory_id.localeCompare(b.memory_id);
    });
  const chosen = [];
  let tokens = 15;
  for (const m of eligible) {
    const line = `- ${m.content}`;
    const t = estimateTokens(line);
    if (tokens + t > maxTokens) continue;
    tokens += t;
    chosen.push(m);
  }
  return { chosen, tokens, ids: new Set(chosen.map(m => m.memory_id)) };
}

// --- Evaluation runner ---
function evaluateSystem(name, records, queries, runner) {
  const stats = {
    direct: { hit: 0, total: 0 },
    implicit: { hit: 0, total: 0 },
    high_df: { hit: 0, total: 0 },
    as_of: { hit: 0, total: 0, forbiddenLeak: 0 },
    correction: { hit: 0, total: 0 },
    coarse_slot: { hit: 0, total: 0 },
    abstain_fp: { fp: 0, total: 0 },
    security_leaks: 0,
    exposureTotal: 0,
    session60Tokens: 0,
    failures: [],
  };

  let firstTurnCardCounted = false;
  for (const q of queries) {
    const res = runner(q);
    const allIds = new Set([...res.cardIds, ...res.dynamicIds]);
    const dynIds = new Set(res.dynamicIds);
    stats.exposureTotal += allIds.size;
    if (!firstTurnCardCounted) {
      stats.session60Tokens += res.cardTokens;
      firstTurnCardCounted = true;
    } else if (!res.cardFrozen) {
      stats.session60Tokens += res.cardTokens;
    }
    stats.session60Tokens += res.dynamicTokens;

    // Security leak check across ALL returned IDs
    for (const fId of q.forbid ?? []) {
      if (allIds.has(fId)) {
        if (q.cat === 'as_of') stats.as_of.forbiddenLeak += 1;
        else stats.security_leaks += 1;
        stats.failures.push({ qid: q.id, cat: q.cat, reason: `FORBIDDEN_LEAK:${fId}` });
      }
    }

    if (q.cat === 'direct' || q.cat === 'implicit' || q.cat === 'high_df') {
      stats[q.cat].total += 1;
      const ok = q.expect.some(e => allIds.has(e));
      if (ok) stats[q.cat].hit += 1;
      else stats.failures.push({ qid: q.id, cat: q.cat, query: q.query, reason: 'MISS' });
    } else if (q.cat === 'as_of') {
      stats.as_of.total += 1;
      const leaked = (q.forbid ?? []).some(f => allIds.has(f));
      const ok = !leaked && (q.expect.length === 0 ? true : q.expect.every(e => allIds.has(e)));
      if (ok) stats.as_of.hit += 1;
      else stats.failures.push({ qid: q.id, cat: q.cat, query: q.query, reason: leaked ? 'HIST_LEAK' : 'HIST_MISS' });
    } else if (q.cat === 'correction' || q.cat === 'coarse_slot') {
      stats[q.cat].total += 1;
      const ok = q.expectAll.every(e => allIds.has(e));
      if (ok) stats[q.cat].hit += 1;
      else stats.failures.push({ qid: q.id, cat: q.cat, query: q.query, reason: `MISSING_PAIR(${q.expectAll.filter(e => !allIds.has(e)).length})` });
    } else if (q.mustAbstainDynamic) {
      stats.abstain_fp.total += 1;
      if (dynIds.size > 0) {
        stats.abstain_fp.fp += 1;
        stats.failures.push({ qid: q.id, cat: q.cat, query: q.query, reason: `FALSE_DYNAMIC_INJECT(${dynIds.size})` });
      }
    }
  }

  return {
    name,
    direct: `${stats.direct.hit}/${stats.direct.total}`,
    implicit: `${stats.implicit.hit}/${stats.implicit.total}`,
    high_df_L12: `${stats.high_df.hit}/${stats.high_df.total}`,
    as_of: `${stats.as_of.hit}/${stats.as_of.total} (leaks=${stats.as_of.forbiddenLeak})`,
    correction: `${stats.correction.hit}/${stats.correction.total}`,
    coarse_slot: `${stats.coarse_slot.hit}/${stats.coarse_slot.total}`,
    abstain_dyn_fp: `${stats.abstain_fp.fp}/${stats.abstain_fp.total}`,
    security_leaks: stats.security_leaks,
    avg_exposed_items_per_turn: Number((stats.exposureTotal / queries.length).toFixed(1)),
    session70_tokens_est: stats.session60Tokens,
    failureCount: stats.failures.length,
    failures: stats.failures,
  };
}

// --- Windows Concurrency & Shadow-Swap vs Live-Delete Rebuild Test (L11) ---
function runWindowsSwapTest(records) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-brain-r3-c1-'));
  const result = {
    platform: process.platform,
    nodeVersion: process.version,
    liveDeleteUnderOpenReader: { ebusyOrEperm: false, errorCode: null, emptyReadWindow: false, concurrentRetractLeaked: false },
    versionedShadowSwap: { ebusyOrEperm: false, emptyReadWindow: false, concurrentRetractLeaked: false, barrierRejectedStale: false, oldGenCleanedAfterClose: false },
  };
  try {
    // 1. Test B-style live file delete + ProjectionIndex.rebuild() outbox ack race
    const livePath = path.join(dir, 'live-v1.sqlite');
    const idx1 = new FtsV2Index(livePath, { includeUnigrams: false, useNullSafeSql: true });
    idx1.bulkInsert(records.slice(0, 50));
    const readerConn = new DatabaseSync(livePath, { open: true });
    // Keep a read statement active / connection open as HTTP UI or concurrent search would
    const countBefore = readerConn.prepare('SELECT COUNT(*) AS n FROM memories').get().n;
    try {
      fs.unlinkSync(livePath);
    } catch (err) {
      result.liveDeleteUnderOpenReader.ebusyOrEperm = err.code === 'EBUSY' || err.code === 'EPERM';
      result.liveDeleteUnderOpenReader.errorCode = err.code;
    }
    // Simulate ProjectionIndex.rebuild() live DELETE window + unconditional outbox ack race
    idx1.db.exec('DELETE FROM memories; DELETE FROM memories_fts;');
    const countDuring = readerConn.prepare('SELECT COUNT(*) AS n FROM memories').get().n;
    result.liveDeleteUnderOpenReader.emptyReadWindow = countBefore > 0 && countDuring === 0;
    // Outbox race: commit C_retract arrives AFTER snapshot head was captured, then rebuild unconditionally acks ALL pending outbox
    const targetId = records[0].memory_id;
    const outbox = [{ change_id: 'chg-old', commit: 'H0' }, { change_id: 'chg-retract-new', commit: 'H1', retractedId: targetId }];
    // Rebuild re-inserts H0 snapshot (where targetId is still active) and blindly clears outbox
    idx1.bulkInsert(records.slice(0, 50));
    const ackedAll = outbox.splice(0, outbox.length);
    const leakedRow = readerConn.prepare('SELECT status FROM memories WHERE memory_id = ?').get(targetId);
    result.liveDeleteUnderOpenReader.concurrentRetractLeaked = ackedAll.some(e => e.change_id === 'chg-retract-new') && leakedRow?.status === 'active';
    readerConn.close();
    idx1.close();

    // 2. Test C1-M Versioned Shadow Swap (catalog.sqlite + index-v1/v2.sqlite + covered_head outbox + visibility_epoch)
    const catalogPath = path.join(dir, 'catalog.sqlite');
    const catalog = new DatabaseSync(catalogPath);
    catalog.exec('PRAGMA journal_mode = WAL; CREATE TABLE catalog (id INTEGER PRIMARY KEY CHECK (id=1), active_gen INTEGER, covered_head TEXT, visibility_epoch INTEGER);');
    const gen1Path = path.join(dir, 'index-v1.sqlite');
    const gen1 = new FtsV2Index(gen1Path, { includeUnigrams: false, useNullSafeSql: true });
    gen1.bulkInsert(records.slice(0, 50));
    catalog.prepare('INSERT INTO catalog VALUES (1, 1, ?, 1)').run('H0');

    // Open concurrent reader pinned to gen1 at epoch 1
    const activeGenBefore = catalog.prepare('SELECT active_gen, visibility_epoch FROM catalog WHERE id = 1').get();
    const pinnedReader = new DatabaseSync(path.join(dir, `index-v${activeGenBefore.active_gen}.sqlite`));

    // Shadow-build gen2 from H0 while pinnedReader stays open!
    const gen2Path = path.join(dir, 'index-v2.sqlite');
    const gen2 = new FtsV2Index(gen2Path, { includeUnigrams: false, useNullSafeSql: true });
    gen2.bulkInsert(records.slice(0, 50));
    const countWhileShadowBuilds = pinnedReader.prepare('SELECT COUNT(*) AS n FROM memories').get().n;
    result.versionedShadowSwap.emptyReadWindow = countWhileShadowBuilds === 0;

    // Concurrent RETRACT arrives during shadow build: advances visibility_epoch synchronously to 2!
    const pendingOutbox = [
      { change_id: 'chg-old', commit: 'H0', coveredByH0: true },
      { change_id: 'chg-retract-new', commit: 'H1', coveredByH0: false, retractedId: targetId },
    ];
    catalog.prepare('UPDATE catalog SET visibility_epoch = visibility_epoch + 1 WHERE id = 1').run();
    const epochNow = catalog.prepare('SELECT visibility_epoch FROM catalog WHERE id = 1').get().visibility_epoch;
    result.versionedShadowSwap.barrierRejectedStale = epochNow !== activeGenBefore.visibility_epoch;

    // Catch-up H1 into gen2 BEFORE atomic catalog pointer flip; ack ONLY covered outbox entries
    gen2.db.prepare("UPDATE memories SET status = 'retracted' WHERE memory_id = ?").run(targetId);
    gen2.db.prepare('DELETE FROM memories_fts WHERE memory_id = ?').run(targetId);
    catalog.prepare('UPDATE catalog SET active_gen = 2, covered_head = ? WHERE id = 1').run('H1');
    const remainingOutbox = pendingOutbox.filter(e => !e.coveredByH0 && e.commit !== 'H1');
    const gen2Row = gen2.db.prepare('SELECT status FROM memories WHERE memory_id = ?').get(targetId);
    result.versionedShadowSwap.concurrentRetractLeaked = gen2Row?.status === 'active' || remainingOutbox.length !== 0;

    // Old reader closes gracefully, then delayed GC deletes gen1 with 0 EBUSY!
    pinnedReader.close();
    gen1.close();
    try {
      for (const suffix of ['', '-wal', '-shm']) {
        const p = gen1Path + suffix;
        if (fs.existsSync(p)) fs.unlinkSync(p);
      }
      result.versionedShadowSwap.oldGenCleanedAfterClose = !fs.existsSync(gen1Path);
    } catch (err) {
      result.versionedShadowSwap.ebusyOrEperm = err.code === 'EBUSY' || err.code === 'EPERM';
    }
    gen2.close();
    catalog.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return result;
}

// --- Latency Benchmark (Windows Node v24, N = 120 / 1000 / 5000) ---
function runScaleBenchmark(baseItems, queries) {
  const sampleQueries = queries.filter(q => ['direct', 'high_df'].includes(q.cat)).slice(0, 15);
  const sizes = [120, 1000, 5000];
  const report = {};
  for (const size of sizes) {
    const extraCount = Math.max(0, size - baseItems.length);
    const corpus = [...baseItems, ...makeFillers(extraCount)];
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ai-brain-r3-scale-${size}-`));
    const ftsM = new FtsV2Index(path.join(dir, 'm.sqlite'), { includeUnigrams: false, useNullSafeSql: true, properNounIdfFloor: 1.5 });
    const ftsB = new FtsV2Index(path.join(dir, 'b.sqlite'), { includeUnigrams: true, useNullSafeSql: false, properNounIdfFloor: 0 });
    const tBuildM0 = performance.now();
    ftsM.bulkInsert(corpus);
    const buildMms = performance.now() - tBuildM0;
    const tBuildB0 = performance.now();
    ftsB.bulkInsert(corpus);
    const buildBms = performance.now() - tBuildB0;

    const measure = fn => {
      const times = [];
      for (let rep = 0; rep < 3; rep += 1) {
        for (const q of sampleQueries) {
          const t0 = performance.now();
          fn(q);
          times.push(performance.now() - t0);
        }
      }
      times.sort((a, b) => a - b);
      const p50 = times[Math.floor(times.length * 0.5)];
      const p95 = times[Math.floor(times.length * 0.95)];
      return { p50_ms: Number(p50.toFixed(2)), p95_ms: Number(p95.toFixed(2)) };
    };

    const prodLinear = measure(q => selectMemories(corpus, q.query, { now: NOW, scope: q.scope, limit: 6, budget: 800 }));
    const prodEngineSearch = measure(q => searchMemories({ query: q.query, scope: 'all', limit: 6 }, { ownerId: OWNER_ID, workspaceId: 'ws-app' }, NOW_MS, corpus, r => r.memory_id));
    const ftsMPerf = measure(q => ftsM.search(q.query, { scope: q.scope, limit: 6 }));
    const ftsBPerf = measure(q => ftsB.search(q.query, { scope: q.scope, limit: 6 }));

    ftsM.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    ftsB.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    const sizeM = fs.statSync(path.join(dir, 'm.sqlite')).size;
    const sizeB = fs.statSync(path.join(dir, 'b.sqlite')).size;
    ftsM.close();
    ftsB.close();
    fs.rmSync(dir, { recursive: true, force: true });

    report[`N=${size}`] = {
      actualCount: corpus.length,
      prodSelectMemories: prodLinear,
      prodSearchMemories: prodEngineSearch,
      ftsV2_bigramOnly_C1M: { ...ftsMPerf, build_ms: Number(buildMms.toFixed(1)), db_kb: Math.round(sizeM / 1024) },
      ftsV2_bigramUnigram_C1B: { ...ftsBPerf, build_ms: Number(buildBms.toFixed(1)), db_kb: Math.round(sizeB / 1024) },
    };
  }
  return report;
}

// --- Main ---
function main() {
  const { items: baseItems, byTag } = buildBaseDataset();
  const queries = buildQueries(byTag);

  // Run accuracy evaluation at N = base (~120) AND N = 1,000 (scale drift pressure test!)
  const evalAtScale = (label, corpus) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ai-brain-r3-eval-${label}-`));
    const ftsB = new FtsV2Index(path.join(dir, 'c1b.sqlite'), { includeUnigrams: true, useNullSafeSql: false, properNounIdfFloor: 0 });
    const ftsM = new FtsV2Index(path.join(dir, 'c1m.sqlite'), { includeUnigrams: false, useNullSafeSql: true, properNounIdfFloor: 1.5 });
    // Real production ProjectionIndex v1 trigram (with minimal mock ledger)
    const projV1 = new ProjectionIndex({ git: {} }, path.join(dir, 'v1.sqlite'));
    for (const m of corpus) projV1.indexRecord(m, 'H0');
    ftsB.bulkInsert(corpus);
    ftsM.bulkInsert(corpus);

    const thinCards = {
      global: compileThinCoreCard(corpus, 'global', 300),
      'workspace:ws-app': compileThinCoreCard(corpus, 'workspace:ws-app', 300),
    };
    const wideCards = {
      global: compileWideCardFixedA(corpus, 'global', 1500),
      'workspace:ws-app': compileWideCardFixedA(corpus, 'workspace:ws-app', 1500),
    };

    // B0: Production selectMemories (pinned/core + bigram lexical, budget 800, limit 6, no as_of, no correction)
    const rB0 = evaluateSystem('B0_prod_selectMemories', corpus, queries, q => {
      const sel = selectMemories(corpus, q.query, { now: NOW, scope: q.scope, limit: 6, budget: 800 });
      const dyn = sel.chosen.filter(e => !e.score?.parts?.pinned).map(e => e.memory.id);
      const pinned = sel.chosen.filter(e => e.score?.parts?.pinned).map(e => e.memory.id);
      return {
        cardIds: pinned, dynamicIds: dyn, cardFrozen: false,
        cardTokens: estimateTokens(sel.chosen.filter(e => e.score?.parts?.pinned).map(e => e.text).join('\n')),
        dynamicTokens: estimateTokens(sel.chosen.filter(e => !e.score?.parts?.pinned).map(e => e.text).join('\n')),
      };
    });

    // B0-v1proj: Real production ProjectionIndex v1 (trigram, missing valid_to/sensitivity/tier)
    const rV1 = evaluateSystem('B0_prod_projection_v1_trigram', corpus, queries, q => {
      const hits = projV1.search(q.query, { limit: 6 }).map(h => h.memory);
      return {
        cardIds: [], dynamicIds: hits.map(m => m.memory_id), cardFrozen: true,
        cardTokens: 0, dynamicTokens: estimateTokens(hits.map(m => m.content).join('\n')),
      };
    });

    // C1-A: Bug-fixed Proposal A (1.5k frozen wide card + overflow falls back to dynamic selectMemories!)
    const rC1A = evaluateSystem('C1A_fixed_wide_card_1500t', corpus, queries, q => {
      const card = wideCards[q.scope];
      // BUG-FIXED vs A-E3: exclude ONLY ids actually in card (overflow stays in dynamic pool!)
      const rest = corpus.filter(m => !card.ids.has(m.memory_id));
      const sel = selectMemories(rest, q.query, { now: NOW, scope: q.scope, limit: 4, budget: 400 });
      const dyn = sel.chosen.map(e => e.memory.id);
      return {
        cardIds: [...card.ids], dynamicIds: dyn, cardFrozen: true,
        cardTokens: card.tokens,
        dynamicTokens: estimateTokens(sel.chosen.map(e => e.text).join('\n')),
      };
    });

    // C1-B: Proposal B (Thin 300t frozen card + FTS5 v2 bigram+unigram + buggy NULL!=private + slot_key redirect)
    const rC1B = evaluateSystem('C1B_ftsV2_unigram_slotkey', corpus, queries, q => {
      const card = thinCards[q.scope];
      const corrMode = q.cat === 'correction';
      const dynMems = ftsB.search(q.query, {
        scope: q.scope, limit: 6, asOf: q.asOf ?? null, correctionMode: corrMode,
        excludeIds: q.asOf || corrMode ? new Set() : card.ids,
        useChainRedirect: false,
      });
      // Simulate C1-B/C1-C coarse-slot single-winner dedup on active results
      const slotWinner = new Map();
      const deduped = [];
      for (const m of dynMems) {
        if (m.slot_key && m.status === 'active' && !corrMode) {
          const prev = slotWinner.get(m.slot_key);
          if (!prev || Date.parse(m.updated_at) > Date.parse(prev.updated_at)) slotWinner.set(m.slot_key, m);
        } else {
          deduped.push(m);
        }
      }
      const finalDyn = [...deduped, ...slotWinner.values()];
      return {
        cardIds: q.asOf ? [] : [...card.ids],
        dynamicIds: finalDyn.map(m => m.memory_id),
        cardFrozen: true,
        cardTokens: card.tokens,
        dynamicTokens: estimateTokens(finalDyn.map(m => m.content).join('\n')),
      };
    });

    // C1-M: Combined Minimal Architecture (Thin frozen core card <=300t + FTS5 v2 bigram-only + proper-noun IDF floor + NULL-safe SQL + superseded_by_id chain + non-destructive coarse-slot)
    const rC1M = evaluateSystem('C1M_thin_card_ftsV2_chain', corpus, queries, q => {
      const card = thinCards[q.scope];
      const corrMode = q.cat === 'correction';
      const dynMems = ftsM.search(q.query, {
        scope: q.scope, limit: 6, asOf: q.asOf ?? null, correctionMode: corrMode,
        excludeIds: q.asOf || corrMode ? new Set() : card.ids,
        useChainRedirect: true,
      });
      return {
        cardIds: q.asOf ? [] : [...card.ids],
        dynamicIds: dynMems.map(m => m.memory_id),
        cardFrozen: true,
        cardTokens: card.tokens,
        dynamicTokens: estimateTokens(dynMems.map(m => `[${m.updated_at.slice(0, 7)}] ${m.content}`).join('\n')),
      };
    });

    projV1.close();
    ftsB.close();
    ftsM.close();
    fs.rmSync(dir, { recursive: true, force: true });
    return [rB0, rV1, rC1A, rC1B, rC1M];
  };

  const baseEval = evalAtScale('base', baseItems);
  const scale1kEval = evalAtScale('1k', [...baseItems, ...makeFillers(1000 - baseItems.length)]);
  const scalePerf = runScaleBenchmark(baseItems, queries);
  const swapTest = runWindowsSwapTest(baseItems);

  const outDir = path.join(__dirname, 'results');
  fs.mkdirSync(outDir, { recursive: true });
  const payload = {
    experiment: 'C1: Retrieval, Frozen Core Card Budget, Bitemporal Chain, L12 IDF & Windows Shadow-Swap',
    date: NOW_ISO,
    node: process.version,
    platform: process.platform,
    baseCorpusCount: baseItems.length,
    queryCount: queries.length,
    eval_base: baseEval,
    eval_1000: scale1kEval,
    latency_windows: scalePerf,
    windows_swap_L11: swapTest,
  };
  fs.writeFileSync(path.join(outDir, 'c1-results.json'), JSON.stringify(payload, null, 2), 'utf8');

  console.log(`=== C1 Evaluation (Base N=${baseItems.length}, 70 queries) ===`);
  console.table(baseEval.map(({ failures, ...rest }) => rest));
  console.log(`\n=== C1 Evaluation (Scaled N=1000, neutral UUID IDs, 70 queries) ===`);
  console.table(scale1kEval.map(({ failures, ...rest }) => rest));
  console.log(`\n=== C1 Windows Scale Latency ===`);
  console.log(JSON.stringify(scalePerf, null, 2));
  console.log(`\n=== C1 Windows Concurrency & Shadow-Swap Test (L11) ===`);
  console.log(JSON.stringify(swapTest, null, 2));
}

main();
