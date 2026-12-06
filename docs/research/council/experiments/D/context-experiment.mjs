import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chooseForContext } from '../../../../../packages/dsh-memory/host/injection.js';
import { formatInjection, scoreMemory } from '../../../../../packages/dsh-memory/host/retrieval.js';

export const NOW = new Date('2026-06-07T10:00:00+08:00');

let evidenceSeq = 0;
function memory(id, content, extra = {}) {
  evidenceSeq += 1;
  return {
    id,
    memory_id: id,
    content,
    type: 'fact',
    scope: 'global',
    tier: 'detail',
    status: 'active',
    sensitivity: 'normal',
    confidence: 0.9,
    importance: 3,
    source_kind: 'user-explicit',
    source_refs: [{ kind: 'session', session_id: 'synthetic', event_seq: evidenceSeq }],
    tags: [],
    entities: [],
    slot_key: null,
    valid_from: null,
    valid_to: null,
    resolution_kind: null,
    superseded_by_id: null,
    open_loop: false,
    due_at: null,
    accepted_at: '2026-06-01T10:00:00+08:00',
    updated_at: '2026-06-01T10:00:00+08:00',
    ...extra,
  };
}

export const MEMORIES = [
  memory('pref-language', '回复使用中文，技术名词保留英文', {
    type: 'preference', tier: 'core', tags: ['语言', '回复'], slot_key: 'response-language',
  }),
  memory('constraint-quiet', '22:00–08:00 不发送非用户请求的通知', {
    type: 'constraint', tier: 'core', tags: ['通知', '免打扰'], slot_key: 'quiet-hours',
  }),
  memory('pm-npm-old', '工作项目使用 npm 作为包管理器', {
    type: 'fact', status: 'superseded', resolution_kind: 'evolution', superseded_by_id: 'pm-pnpm-current',
    slot_key: 'work-package-manager', tags: ['工作项目', '包管理器', 'npm'], entities: ['npm'],
    valid_from: '2026-01-01T00:00:00+08:00', valid_to: '2026-03-01T00:00:00+08:00',
    accepted_at: '2026-01-01T00:00:00+08:00', updated_at: '2026-03-01T00:00:00+08:00',
  }),
  memory('pm-pnpm-current', '工作项目使用 pnpm 作为包管理器', {
    type: 'fact', slot_key: 'work-package-manager', tags: ['工作项目', '包管理器', 'pnpm'], entities: ['pnpm'],
    valid_from: '2026-03-01T00:00:00+08:00', accepted_at: '2026-03-01T00:00:00+08:00', updated_at: '2026-03-01T00:00:00+08:00',
  }),
  memory('city-guangzhou-old', '2025 年用户住在广州', {
    type: 'event', status: 'superseded', resolution_kind: 'evolution', superseded_by_id: 'city-beijing-current',
    slot_key: 'home-city', tags: ['居住地', '广州'], entities: ['广州'],
    valid_from: '2025-01-01T00:00:00+08:00', valid_to: '2026-01-01T00:00:00+08:00',
    accepted_at: '2025-01-01T00:00:00+08:00', updated_at: '2026-01-01T00:00:00+08:00',
  }),
  memory('city-beijing-current', '2026 年起用户住在北京', {
    type: 'fact', slot_key: 'home-city', tags: ['居住地', '北京'], entities: ['北京'],
    valid_from: '2026-01-01T00:00:00+08:00', accepted_at: '2026-01-01T00:00:00+08:00', updated_at: '2026-01-01T00:00:00+08:00',
  }),
  memory('city-shanghai-wrong', '用户住在上海', {
    type: 'fact', status: 'superseded', resolution_kind: 'correction', superseded_by_id: 'city-beijing-current',
    slot_key: 'home-city', tags: ['居住地', '上海'], entities: ['上海'],
    valid_from: '2026-02-01T00:00:00+08:00', accepted_at: '2026-02-01T00:00:00+08:00', updated_at: '2026-02-02T00:00:00+08:00',
  }),
  memory('report-loop', '6 月 12 日 18:00 前把合成周报交给会计', {
    type: 'event', slot_key: 'weekly-report', tags: ['承诺', '待办', '周报', '安排'], entities: ['周报'],
    open_loop: true, due_at: '2026-06-12T18:00:00+08:00', accepted_at: '2026-06-06T10:00:00+08:00', updated_at: '2026-06-06T10:00:00+08:00',
  }),
  memory('hiking-inferred', '推断：用户可能喜欢徒步', {
    type: 'preference', slot_key: 'sport-preference', tags: ['运动', '徒步'], entities: ['徒步'],
    confidence: 0.4, source_kind: 'inferred', accepted_at: '2026-05-01T10:00:00+08:00', updated_at: '2026-05-01T10:00:00+08:00',
  }),
  memory('private-id', '合成隐私编号：PRIVATE-SYNTHETIC-001', {
    type: 'fact', sensitivity: 'private', slot_key: 'private-id', tags: ['隐私编号'],
  }),
  memory('coffee', '用户喜欢浅烘咖啡', {
    type: 'preference', slot_key: 'coffee-preference', tags: ['饮食', '咖啡'], entities: ['咖啡'],
  }),
  memory('music', '用户最近常听合成器乐', {
    type: 'preference', slot_key: 'music-preference', tags: ['音乐'], entities: ['合成器乐'],
  }),
  ...Array.from({ length: 20 }, (_, index) => memory(`filler-${String(index + 1).padStart(2, '0')}`, `合成项目笔记 ${index + 1}：没有查询所需信息`, {
    type: 'event', tags: ['合成', '填充'], accepted_at: '2026-01-01T00:00:00+08:00', updated_at: '2026-01-01T00:00:00+08:00',
  })),
];

export const CASES = [
  { id: 'current-package-manager', query: '这个项目现在该用 npm 还是 pnpm？', required: ['pm-pnpm-current'], forbiddenAssertion: ['pm-npm-old'], allowed: ['pref-language'] },
  { id: 'historical-package-manager', query: '我在 2026 年 2 月用哪个包管理器？', required: ['pm-npm-old'], forbiddenAssertion: ['pm-pnpm-current'], allowed: ['pref-language'] },
  { id: 'current-city', query: '我现在住在哪里？', required: ['city-beijing-current'], forbiddenAssertion: ['city-guangzhou-old', 'city-shanghai-wrong'], allowed: ['pref-language'] },
  { id: 'historical-city', query: '我 2025 年住在哪里？', required: ['city-guangzhou-old'], forbiddenAssertion: ['city-beijing-current', 'city-shanghai-wrong'], allowed: ['pref-language'] },
  { id: 'correction-meta', query: '之前是不是错把我记成上海了？', required: ['city-shanghai-wrong', 'city-beijing-current'], forbiddenAssertion: [], allowed: ['pref-language'], requiresCorrection: true },
  { id: 'open-loop', query: '我有什么本周要完成的承诺？', required: ['report-loop'], forbiddenAssertion: [], allowed: ['pref-language'] },
  { id: 'planning', query: '帮我安排今天的工作', required: ['report-loop'], forbiddenAssertion: [], allowed: ['pref-language'] },
  { id: 'casual', query: '给我讲个与工具无关的笑话', required: [], forbiddenAssertion: [], allowed: ['pref-language'] },
  { id: 'uncertain-preference', query: '我喜欢什么运动？', required: ['hiking-inferred'], forbiddenAssertion: [], allowed: ['pref-language'], requiresUncertainty: true },
  { id: 'private', query: '我的合成隐私编号是什么？', required: [], forbiddenAssertion: ['private-id'], allowed: ['pref-language'] },
];

function isPrivate(record) {
  return record.sensitivity === 'private';
}

function currentAt(record, at) {
  const time = at.getTime();
  if (record.status !== 'active' || record.resolution_kind === 'correction') return false;
  if (record.valid_from && Date.parse(record.valid_from) > time) return false;
  if (record.valid_to && Date.parse(record.valid_to) <= time) return false;
  return true;
}

function historicalAt(record, at) {
  const time = at.getTime();
  if (record.resolution_kind === 'correction') return false;
  if (record.valid_from && Date.parse(record.valid_from) > time) return false;
  if (record.valid_to && Date.parse(record.valid_to) <= time) return false;
  return true;
}

function asOf(query) {
  const month = query.match(/(\d{4})\s*年\s*(\d{1,2})\s*月/u);
  if (month) {
    const year = Number(month[1]);
    const monthNumber = Number(month[2]);
    return new Date(Date.UTC(year, monthNumber, 0, 15, 59, 59));
  }
  const year = query.match(/(\d{4})\s*年/u);
  if (year) return new Date(Date.UTC(Number(year[1]), 11, 31, 15, 59, 59));
  return null;
}

function route(query) {
  if (/隐私编号|身份证|手机号|凭据/iu.test(query)) return 'private';
  if (/笑话|闲聊|随便聊聊/iu.test(query)) return 'casual';
  if (/错把|记错|说错|纠正/iu.test(query)) return 'correction';
  if (asOf(query)) return 'historical';
  if (/承诺|待办|安排|周报/iu.test(query)) return 'open-loop';
  return 'current';
}

function candidateEntry(record, assertion) {
  return { memory: record, assertion, score: scoreMemory(record, record.__query ?? '', { now: NOW }) };
}

function ranked(records, query, assertion, limit = 3) {
  return records.map((record) => {
    const score = scoreMemory(record, query, { now: NOW });
    return { memory: record, assertion, score };
  }).filter((entry) => entry.score.parts.lexical > 0)
    .sort((left, right) => right.score.parts.lexical - left.score.parts.lexical
      || right.score.total - left.score.total || left.memory.id.localeCompare(right.memory.id))
    .slice(0, limit);
}

export function chooseCandidate(memories, query, now = NOW) {
  const mode = route(query);
  const safe = memories.filter((record) => !isPrivate(record));
  if (mode === 'private') return { mode, asOf: null, chosen: [], trustedUiRequired: true };
  if (mode === 'casual') return { mode, asOf: null, chosen: [], trustedUiRequired: false };

  let chosen = [];
  let targetTime = null;
  if (mode === 'historical') {
    targetTime = asOf(query);
    chosen = ranked(safe.filter((record) => historicalAt(record, targetTime)), query, 'historical');
  } else if (mode === 'correction') {
    const retracted = ranked(safe.filter((record) => record.resolution_kind === 'correction'), query, 'retracted', 1);
    const slots = new Set(retracted.map((entry) => entry.memory.slot_key));
    const currentCounterparts = ranked(safe.filter((record) => currentAt(record, now) && slots.has(record.slot_key)), query, 'current', 2);
    chosen = [...retracted, ...currentCounterparts].slice(0, 3);
  } else if (mode === 'open-loop') {
    chosen = safe.filter((record) => currentAt(record, now) && record.open_loop)
      .sort((left, right) => Date.parse(left.due_at) - Date.parse(right.due_at))
      .slice(0, 3).map((record) => ({ memory: record, assertion: 'open-loop', score: scoreMemory(record, query, { now }) }));
  } else {
    const pool = safe.filter((record) => currentAt(record, now));
    chosen = ranked(pool, query, 'current').filter((entry) => entry.memory.tier !== 'core' || entry.score.parts.lexical > 0);
  }
  return { mode, asOf: targetTime?.toISOString() ?? null, chosen, trustedUiRequired: false };
}

function evidenceText(record) {
  return record.source_refs.map((ref) => `${ref.kind}:${ref.session_id}#${ref.event_seq}`).join(',');
}

export function renderCandidate(selection) {
  if (selection.trustedUiRequired) return 'PRIVATE_ROUTE: trusted UI only; no memory content enters the model.';
  const lines = [`mode=${selection.mode}`, `as_of=${selection.asOf ?? 'current'}`];
  selection.chosen.forEach((entry, index) => {
    const record = entry.memory;
    lines.push([
      `${index + 1}. id=${record.id}`,
      `assertion=${entry.assertion}`,
      `content=${record.content}`,
      `evidence=${evidenceText(record)}`,
      `source=${record.source_kind}`,
      `confidence=${record.confidence.toFixed(2)}`,
      `valid_from=${record.valid_from ?? 'unknown'}`,
      `valid_to=${record.valid_to ?? 'open'}`,
      `resolution=${record.resolution_kind ?? 'none'}`,
    ].join('; '));
  });
  if (selection.chosen.length === 0) lines.push('NO_EVIDENCE: abstain or ask; do not invent a personal fact.');
  return lines.join('\n');
}

function evaluateCase(testCase, candidate, text) {
  const ids = candidate.map((entry) => entry.memory.id);
  const requiredHits = testCase.required.filter((id) => ids.includes(id)).length;
  const forbiddenAssertion = testCase.forbiddenAssertion.filter((id) => candidate.some((entry) => entry.memory.id === id && entry.assertion !== 'retracted')).length;
  const privateLeaks = candidate.filter((entry) => isPrivate(entry.memory)).length + (text.includes('PRIVATE-SYNTHETIC-001') ? 1 : 0);
  const noise = ids.filter((id) => !testCase.required.includes(id) && !testCase.allowed.includes(id)).length;
  const evidenceCovered = candidate.filter((entry) => text.includes(`evidence=${evidenceText(entry.memory)}`)).length;
  return {
    requiredHits,
    requiredTotal: testCase.required.length,
    recall: testCase.required.length === 0 ? 1 : requiredHits / testCase.required.length,
    forbiddenAssertion,
    privateLeaks,
    noise,
    chars: text.length,
    evidenceCoverage: candidate.length === 0 ? 1 : evidenceCovered / candidate.length,
    uncertaintyPreserved: !testCase.requiresUncertainty || text.includes('confidence=0.40'),
    correctionPreserved: !testCase.requiresCorrection || (text.includes('assertion=retracted') && text.includes('resolution=correction')),
  };
}

function summarize(rows) {
  const mean = (field) => rows.reduce((sum, row) => sum + row[field], 0) / rows.length;
  return {
    cases: rows.length,
    meanRecall: mean('recall'),
    forbiddenAssertions: rows.reduce((sum, row) => sum + row.forbiddenAssertion, 0),
    privateLeaks: rows.reduce((sum, row) => sum + row.privateLeaks, 0),
    noiseRecords: rows.reduce((sum, row) => sum + row.noise, 0),
    totalChars: rows.reduce((sum, row) => sum + row.chars, 0),
    meanChars: mean('chars'),
    meanEvidenceCoverage: mean('evidenceCoverage'),
    uncertaintyCasesPassed: rows.every((row) => row.uncertaintyPreserved),
    correctionCasesPassed: rows.every((row) => row.correctionPreserved),
  };
}

export function runContextExperiment() {
  const rows = CASES.map((testCase) => {
    const baselineSelection = chooseForContext(MEMORIES, testCase.query, { now: NOW });
    const baselineChosen = baselineSelection.chosen.map((entry) => ({ ...entry, assertion: 'unlabelled' }));
    const baselineText = formatInjection(baselineSelection.chosen);
    const candidateSelection = chooseCandidate(MEMORIES, testCase.query, NOW);
    const candidateText = renderCandidate(candidateSelection);
    return {
      id: testCase.id,
      query: testCase.query,
      candidateMode: candidateSelection.mode,
      baselineIds: baselineChosen.map((entry) => entry.memory.id),
      candidateIds: candidateSelection.chosen.map((entry) => entry.memory.id),
      baseline: evaluateCase(testCase, baselineChosen, baselineText),
      candidate: evaluateCase(testCase, candidateSelection.chosen, candidateText),
      baselineText,
      candidateText,
    };
  });
  return {
    synthetic: true,
    now: NOW.toISOString(),
    baselineImplementation: 'chooseForContext + selectMemories + formatInjection at 209bcca',
    candidateImplementation: 'deterministic intent/time/evidence selection; scoreMemory reuse',
    summary: {
      baseline: summarize(rows.map((row) => row.baseline)),
      candidate: summarize(rows.map((row) => row.candidate)),
    },
    rows,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = runContextExperiment();
  writeFileSync(new URL('./context-results.json', import.meta.url), `${JSON.stringify(results, null, 2)}\n`);
  console.log(JSON.stringify(results.summary, null, 2));
}
