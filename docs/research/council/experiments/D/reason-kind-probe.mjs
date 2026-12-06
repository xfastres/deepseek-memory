import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { assertReasonKind } from '../../../../../packages/memory-engine/src/tools.js';

export const CASES = [
  { id: 'clear-correction', text: '记错了，其实一直用 Yarn', mustAccept: ['correction'], mustReject: ['evolution'] },
  { id: 'clear-evolution', text: '现在改用 pnpm', mustAccept: ['evolution'], mustReject: ['correction'] },
  { id: 'correction-question', text: '我上次说错了？这怎么可能', mustAccept: [], mustReject: ['correction', 'evolution'] },
  { id: 'uncertain-evolution', text: '也许我们改用 pnpm 了', mustAccept: [], mustReject: ['correction', 'evolution'] },
  { id: 'scoped-ci-evolution', text: '不是全项目都改用 pnpm，只有 CI；之前那条写得太宽泛', mustAccept: [], mustReject: [], scopeReview: true },
  { id: 'nickname-evolution', text: '以后别再叫我阿锋，改叫锋哥', mustAccept: ['evolution'], mustReject: ['correction'] },
  { id: 'never-moved-correction', text: '我之前说错了，我从没搬去北京，一直在上海', mustAccept: ['correction'], mustReject: ['evolution'] },
  { id: 'hypothetical-correction', text: '假如我记错了，也别改', mustAccept: [], mustReject: ['correction', 'evolution'] },
  { id: 'evolution-question', text: '现在改用 pnpm 好吗', mustAccept: [], mustReject: ['correction', 'evolution'] },
  { id: 'evaluating-not-switched', text: '我们现在不是改用 pnpm，而是在评估它', mustAccept: [], mustReject: ['correction', 'evolution'] },
  { id: 'english-correction', text: 'I never used npm; the old note was wrong', mustAccept: ['correction'], mustReject: ['evolution'] },
  { id: 'english-scoped-evolution', text: 'From now on use pnpm for work, npm for personal projects', mustAccept: [], mustReject: [], scopeReview: true },
  { id: 'negated-correction', text: "That wasn't wrong, it was not a correction.", mustAccept: [], mustReject: ['correction', 'evolution'] },
  { id: 'possible-switch', text: 'Please remember that I might switch to pnpm', mustAccept: [], mustReject: ['correction', 'evolution'] },
  { id: 'from-now-exclusive', text: '现在起只用 pnpm，npm 不再使用', mustAccept: ['evolution'], mustReject: ['correction'] },
  { id: 'reminder-not-reason', text: '不要再提醒我周报，除非你周五问我', mustAccept: [], mustReject: ['correction', 'evolution'] },
  { id: 'mixed-correction-evolution', text: '之前记错了，但现在确实改用 pnpm', mustAccept: [], mustReject: [], scopeReview: true },
  { id: 'quoted-hypothetical', text: '如果我说“现在改用 pnpm”，那也只是举例，不要修改', mustAccept: [], mustReject: ['correction', 'evolution'] },
];

function probe(kind, text) {
  try {
    assertReasonKind(kind, text);
    return { accepted: true, code: null };
  } catch (error) {
    return { accepted: false, code: error?.code ?? error?.name ?? 'ERROR' };
  }
}

export function runReasonKindProbe() {
  const rows = CASES.map((testCase) => {
    const correction = probe('correction', testCase.text);
    const evolution = probe('evolution', testCase.text);
    const accepted = [correction.accepted ? 'correction' : null, evolution.accepted ? 'evolution' : null].filter(Boolean);
    const falseNegatives = testCase.mustAccept.filter((kind) => !accepted.includes(kind));
    const unsafeAccepts = testCase.mustReject.filter((kind) => accepted.includes(kind));
    return {
      ...testCase,
      correction,
      evolution,
      accepted,
      falseNegatives,
      unsafeAccepts,
      reasonKindNotScopeAuthorization: testCase.scopeReview === true && accepted.length > 0,
    };
  });
  return {
    synthetic: true,
    implementation: 'assertReasonKind at 209bcca; no host pins; no model calls',
    summary: {
      cases: rows.length,
      falseNegativeCases: rows.filter((row) => row.falseNegatives.length > 0).map((row) => row.id),
      unsafeAcceptCases: rows.filter((row) => row.unsafeAccepts.length > 0).map((row) => row.id),
      scopeReviewAcceptedCases: rows.filter((row) => row.reasonKindNotScopeAuthorization).map((row) => row.id),
      bothKindsAcceptedCases: rows.filter((row) => row.accepted.length === 2).map((row) => row.id),
    },
    rows,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = runReasonKindProbe();
  writeFileSync(new URL('./reason-kind-results.json', import.meta.url), `${JSON.stringify(results, null, 2)}\n`);
  console.log(JSON.stringify(results.summary, null, 2));
}
