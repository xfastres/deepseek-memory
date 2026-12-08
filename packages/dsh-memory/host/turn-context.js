import { EngineError } from '../../memory-engine/src/index.js';
import { assertReasonKind } from '../../memory-engine/src/tools.js';
import { classifyModelLocality, modelTargetOf, sessionIdOf } from './inference-guard.js';
import { isHumanMessage, plainMessageText, quoteDigest, syntheticFlags } from './session-evidence.js';

const save = /记住|帮我记|记下来|记录|偏好|以后都|始终|\b(?:remember|save to memory|keep in mind|note that|my preference)\b/iu;
const forget = /忘掉|忘记|删除这条记忆|删掉记忆|别再记|清除记忆|\b(?:forget|delete memory|remove memory)\b/iu;
const update = /更新记忆|修改记忆|\b(?:update memory|edit memory)\b/iu;
const merge = /合并记忆|合并这|\bmerge memor/iu;
const taskLeadIn = /^(?:[-*]\s+)?(?:(?:task|request|instruction|任务|请求)\s*[:：]\s*)?/iu;
const englishTaskLeadIn = /^(?:(?:first|then|also)\s+)?(?:please[ ,]+)?(?:(?:could|can|would) you\s+|(?:i (?:need|want|would like)|i['’]d like) (?:you )?to\s+|let['’]s\s+)?(?:please[ ,]+)?(?:help me\s+(?:to\s+)?)?(?:(?:first|then|also)\s+)?/iu;
const englishTask = /^(?:summari[sz]e|read|review|analy[sz]e|translate|explain|what|how|why|(?:give|write|provide|produce)\s+(?:me\s+)?(?:(?:a|an|the|brief|short|concise|detailed)\s+)*(?:summary|analysis|translation))\b/iu;
const chineseTask = /^(?:然后|接着|并且|再|先)?\s*(?:请帮我|请你|帮我|麻烦你|我需要你|我想让你|请)?\s*(?:再|先)?\s*(?:总结|概括|摘要|阅读|分析|翻译|解读|解释|为什么|如何|怎么)/u;
const question = /[?？]\s*$|(?:是什么|是什么意思|吗|呢)\s*$/u;
const saveCommand = /^(?:\s*[-*]\s*)?(?:also\s+)?(?:please[ ,]+)?(?:do\s+not\s+forget|don['’]t forget|remember|save to memory|keep in mind|note that)\b|^(?:另外|并且|然后|同时|也)?\s*(?:请|帮我)?\s*(?:记住|记下|记录)/iu;
const forgetCommand = /^(?:\s*[-*]\s*)?(?:also\s+)?(?:please[ ,]+)?(?:forget|delete memory|remove memory)\b|^(?:另外|并且|然后|同时|也)?\s*(?:请|帮我)?\s*(?:忘掉|忘记|删除这条记忆|删掉记忆|别再记|清除记忆)/iu;
const denied = /^(?:\s*[-*]\s*)?(?:please[ ,]+|请\s*)?(?:never\b|do not\b|don['’]t\b|avoid\b|勿|不要|不必|无需|禁止|别(?!再记))/iu;
const explicitUpdate = /^(?:please\s+)?(?:update memory|edit memory)\b|^(?:请|帮我)?\s*(?:更新记忆|修改记忆)/iu;
const explicitMerge = /^(?:please\s+)?merge memor|^(?:请|帮我)?\s*(?:合并记忆|合并这)/iu;

const positiveTurn = turn => Number.isSafeInteger(turn) && turn > 0;

function stripDocumentTags(value) {
  const openTags = [];
  let end = 0;
  let instruction = '';
  for (const match of value.matchAll(/<(\/?)(document|tool[-_]result|file|resource)\b[^>]*(?:>|$)/giu)) {
    const [tag, closing, rawName] = match;
    const name = rawName.toLowerCase().replace('-', '_');
    if (!openTags.length) instruction += value.slice(end, match.index);
    if (closing && openTags.at(-1) === name) openTags.pop();
    else if (!closing && !tag.endsWith('/>')) openTags.push(name);
    end = match.index + tag.length;
    if (!openTags.length) instruction += ' ';
  }
  return openTags.length ? instruction : instruction + value.slice(end);
}

export function instructionText(message) {
  const withoutFences = plainMessageText(message)
    .replace(/\r\n?/gu, '\n')
    .replace(/(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)|$)/gu, '$1')
    .replace(/`{3,}[\s\S]*?(?:`{3,}|$)/gu, ' ');
  return stripDocumentTags(withoutFences)
    .replace(/^[ \t]*>.*$/gmu, '')
    .split(/\n[ \t]*(?:-{3,}|={3,}|_{3,})[ \t]*(?:\n|$)|(?:以下(?:是文档|内容|文档|文本|材料|文章)|下面(?:这段|的?内容|文档)|原文(?:如下)?|正文|文档内容)\s*[:：]|\b(?:Document|Content|Passage|Excerpt|Article|Text)\s*[:：]|---\s*BEGIN DOCUMENT\s*---/iu, 1)[0]
    .trim();
}

function splitClauses(userText) {
  return userText.split(/[\n.!;。！；]+|(?:,\s*|，|\band\s+)(?=(?:please\b|also\b|then\b|summari[sz]e\b|read\b|analy[sz]e\b|translate\b|请|另外|并且|然后))/iu)
    .map(clause => clause.trim()).filter(Boolean);
}

function isTask(clause) {
  const instruction = clause.replace(taskLeadIn, '');
  return chineseTask.test(instruction) || englishTask.test(instruction.replace(englishTaskLeadIn, ''));
}

function authorization(userText) {
  const lead = userText.split(/[:：][ \t]*\n|\n[ \t]*\n/u, 1)[0];
  const leadingClauses = splitClauses(lead);
  const clauses = leadingClauses.some(isTask) ? leadingClauses : splitClauses(userText);
  const firstTask = clauses.findIndex(clause => isTask(clause) || question.test(clause));
  const asksAboutContent = firstTask !== -1;
  // A document task ends the instruction prefix. A colon or line break can
  // start pasted content even when the message has no formal delimiter.
  const instructions = asksAboutContent ? splitClauses(userText.split(/[:：\n]/u, 1)[0]).slice(0, firstTask) : clauses;
  const action = instructions.filter(clause => !denied.test(clause) && !isTask(clause) && !question.test(clause));
  const allowedOps = [];
  const allowedReasonKinds = [];

  const asksToForget = clause => forgetCommand.test(clause)
    || /^(?:i (?:want|need) you to|请你|麻烦你)\s*/iu.test(clause) && forget.test(clause);
  if (action.some(asksToForget)) allowedOps.push('forget');
  const explanations = action.filter(clause => !asksToForget(clause) && !saveCommand.test(clause)).join('\n');
  if (!asksAboutContent && explanations) {
    for (const kind of ['correction', 'evolution']) {
      try {
        assertReasonKind(kind, explanations);
        assertReasonKind(kind, userText);
        allowedReasonKinds.push(kind);
      } catch (error) {
        if (error.code !== 'REASON_KIND_MISMATCH') throw error;
      }
    }
  }
  if (allowedReasonKinds.length || action.some(clause => (asksAboutContent ? explicitUpdate : update).test(clause))) allowedOps.push('update');
  if (action.some(clause => (asksAboutContent ? explicitMerge : merge).test(clause))) allowedOps.push('merge');
  if (instructions.some(clause => saveCommand.test(clause) && !question.test(clause))
      || (!asksAboutContent && action.some(clause => !asksToForget(clause)
        && !update.test(clause) && !merge.test(clause) && save.test(clause)))) allowedOps.push('save');

  // Explicit memory authority is sufficient for Phase 1.
  return { allowedOps: Object.freeze(allowedOps), allowedReasonKinds: Object.freeze(allowedReasonKinds), writeOrigin: 'user-explicit' };
}

export function createTurnContextRegistry({ getService, getSettings, getEvidence, inferenceGuard,
  maxSessions = 256, maxTurns = 32 }) {
  const sessions = new Map();

  function observe(payload) {
    const sessionId = sessionIdOf(payload);
    const turn = positiveTurn(payload?.turn) ? payload.turn : positiveTurn(payload?.agent?.turn) ? payload.agent.turn : undefined;
    if (typeof sessionId !== 'string' || !sessionId || !positiveTurn(turn)) return;
    const session = sessions.get(sessionId) ?? { activeTurn: 0, inFlightTurn: null, endedTurn: 0, turns: new Map() };
    if (!session.turns.has(turn) && turn >= session.activeTurn) {
      if (session.inFlightTurn !== null && session.inFlightTurn !== turn) session.turns.get(session.inFlightTurn)?.controller?.abort();
      const controller = new AbortController();
      const messages = Array.isArray(payload.messages) ? payload.messages.filter(message =>
        (message?.turn === undefined || message.turn === turn)
        && (message?.sessionId === undefined || message.sessionId === sessionId)) : [];
      const user = syntheticFlags(payload) ? undefined : messages.find(isHumanMessage);
      const userText = user ? instructionText(user) : '';
      const sourceKind = user ? 'user' : messages.find(message => message?.source?.kind)?.source.kind ?? 'synthetic';
      session.turns.set(turn, Object.freeze({
        ...authorization(userText), userText, sourceKind, synthetic: !user,
        quote: user ? quoteDigest(plainMessageText(user)) : undefined,
        requestId: payload.requestId ?? `turn:${turn}`,
        deadline: payload.deadline, controller, signal: controller.signal,
      }));
      session.activeTurn = turn;
      if (session.turns.size > maxTurns) session.turns.delete(session.turns.keys().next().value);
    }
    if (turn === session.activeTurn && turn > session.endedTurn) {
      session.inFlightTurn = turn;
      session.workspaceId = payload.workspaceId ?? payload.agent?.workspaceId ?? session.workspaceId;
    }
    sessions.delete(sessionId);
    sessions.set(sessionId, session);
    if (sessions.size > maxSessions) {
      const oldestId = sessions.keys().next().value;
      const oldest = sessions.get(oldestId);
      if (oldest?.inFlightTurn != null) oldest.turns.get(oldest.inFlightTurn)?.controller?.abort();
      sessions.delete(oldestId);
    }
    return { sessionId, turn, userText: session.turns.get(turn)?.userText ?? '' };
  }

  function endTurn(sessionId, turn) {
    const session = sessions.get(sessionId);
    if (session?.inFlightTurn != null && (turn === undefined || session.inFlightTurn === turn)) {
      const ended = session.inFlightTurn;
      session.turns.get(ended)?.controller?.abort();
      session.endedTurn = ended;
      session.inFlightTurn = null;
    }
  }

  function lookup(exec, { requireExplicitTurn = false } = {}) {
    const sessionId = sessionIdOf(exec);
    const session = sessions.get(sessionId);
    const explicitTurn = positiveTurn(exec?.turn) ? exec.turn : positiveTurn(exec?.agent?.turn) ? exec.agent.turn : undefined;
    if (requireExplicitTurn && !positiveTurn(explicitTurn)) throw new EngineError('NO_TURN_CONTEXT');
    if (explicitTurn == null && exec?.agent?.status === 'idle') throw new EngineError('NO_TURN_CONTEXT');
    const turn = explicitTurn ?? session?.inFlightTurn;
    if (turn == null || turn !== session?.inFlightTurn || turn <= (session?.endedTurn ?? 0)) throw new EngineError('NO_TURN_CONTEXT');
    const state = session?.turns.get(turn);
    if (!state || state.signal?.aborted) throw new EngineError('NO_TURN_CONTEXT');
    return { sessionId, session, turn, state, implicit: explicitTurn == null };
  }

  function contextFor(service, exec, { sessionId, session, turn, state }, ref) {
    const { enabled, inferencePolicy } = getSettings();
    const isActive = () => {
      const current = sessions.get(sessionId);
      return current?.inFlightTurn === turn && turn > current.endedTurn && state.signal?.aborted !== true;
    };
    const sourceKinds = ['user', 'synthetic', 'plugin', 'goal-continuation', 'tool', 'assistant', 'doc'];
    const target = modelTargetOf(exec);
    const modelLocality = target === undefined ? inferenceGuard.getSessionLocality(sessionId) : classifyModelLocality(target);
    return service.createTurnContext({
      ownerId: service.ownerId, workspaceId: exec.workspaceId ?? session.workspaceId ?? null, sessionId,
      turnId: String(turn), requestId: exec.requestId ?? state.requestId,
      deadline: exec.deadline ?? state.deadline,
      signal: exec.signal ? AbortSignal.any([state.signal, exec.signal]) : state.signal, isActive,
      inferencePolicy, modelLocality,
      sourceKind: sourceKinds.includes(state.sourceKind) ? state.sourceKind : 'synthetic',
      synthetic: state.synthetic, userText: state.userText,
      sourceRefs: ref ? [ref] : [], turnRef: ref,
      writeOrigin: 'user-explicit', allowedOps: enabled === true ? state.allowedOps : [],
      allowedReasonKinds: state.allowedReasonKinds,
    });
  }

  return {
    observe,
    endTurn,
    promptObservation(exec) {
      const { sessionId, turn, state, session } = lookup(exec, { requireExplicitTurn: true });
      return { agentId: sessionId, turn, text: state.userText, workspaceId: exec.workspaceId ?? session.workspaceId };
    },
    async bindTurnContext(exec, { write = false } = {}) {
      const observed = lookup(exec);
      const service = getService();
      const assertActive = () => {
        const current = sessions.get(observed.sessionId);
        if (current?.inFlightTurn !== observed.turn || observed.turn <= (current?.endedTurn ?? 0) || observed.state.signal?.aborted) {
          throw new EngineError('NO_TURN_CONTEXT');
        }
      };
      await service.open();
      assertActive();
      let ref;
      if (!observed.state.synthetic) {
        try {
          ref = await getEvidence()?.resolve({ sessionId: observed.sessionId, turn: observed.turn });
          if (ref?.session_id !== observed.sessionId || (ref.quote_sha256 && ref.quote_sha256 !== observed.state.quote)) ref = undefined;
        } catch {
          // Reads still use the verified session identity when its log is unavailable.
        }
        assertActive();
      }
      if (write && !ref && !observed.state.synthetic) throw new EngineError('NO_TURN_CONTEXT');
      assertActive();
      return {
        turnContext: contextFor(service, exec, observed, ref),
        callId: exec.callId ?? exec.toolCallId, idempotencyKey: exec.idempotencyKey,
      };
    },
    bindPromptContext(exec) {
      // DSH builds the prompt before writing this step's evidence event.
      return contextFor(getService(), exec, lookup(exec, { requireExplicitTurn: true }));
    },
  };
}
