import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { CharacterCore, makeEvidence } from '../src/index.js';

const WORKSPACE = 'local-companion-v1';
const MARKER = '.ai-brain-local-companion';
const MARKER_CONTENT = 'ai-brain/local-companion-preview@1\n';
const MAX_MENU = 8;
const MAX_PROGRESS = 3;
const EVENT_ID = /^ev-[0-9a-f]{24}$/u;
const NON_PRINTING = /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu;
const usage = '用法：node packages/character-core/bin/companion-local.mjs <专用本机体验目录>';
const help = [
  '创建 名字                 首次创建一个角色',
  '记录 标题 | 内容          保存一段共同经历，并选中它',
  '继续                      列出最近的经历，不用记关键词',
  '继续 编号                 从列表选一段继续，也可粘贴完整 ID',
  '进展 内容                 把你输入的进展关联到所选经历',
  '来源 [编号]               查看当前经历或指定记录的原始来源',
  '更正 编号 | 新内容        更正主经历，隐藏旧版本与旧进展',
  '撤回 编号                 从可见经历中移除；不会删除原始日志',
  '角色 / 帮助 / 退出',
].join('\n');
class InputError extends Error {}

function plainInput(value, label, max) {
  if (!value) throw new InputError(label + '不能为空。');
  if (Array.from(value).length > max) throw new InputError(label + '最多 ' + max + ' 个字。');
  if (value.replace(NON_PRINTING, '') !== value) throw new InputError(label + '只能使用普通单行文字。');
  return value;
}

function pair(value, expected) {
  const at = value.indexOf('|');
  const left = value.slice(0, at).trim(), right = value.slice(at + 1).trim();
  if (at < 0 || !left || !right) throw new InputError('用法：' + expected);
  return [left, right];
}

async function inspectDirectory(directory) {
  const stats = await lstat(directory).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stats) return false;
  if (!stats.isDirectory() || stats.isSymbolicLink()) {
    throw new InputError('请提供用于本机体验的实际目录，不要用链接。');
  }
  const files = await readdir(directory);
  if (!files.length) return false;
  const marker = join(directory, MARKER);
  const markerStat = files.includes(MARKER) ? await lstat(marker) : null;
  if (!markerStat?.isFile() || markerStat.size !== Buffer.byteLength(MARKER_CONTENT) ||
      await readFile(marker, 'utf8') !== MARKER_CONTENT) {
    throw new InputError('这个非空目录不是本机体验目录。请选择新的空目录；不会打开其他角色或 DSH 数据。');
  }
  for (const file of ['identity.json', 'journal.jsonl']) {
    if (files.includes(file) && !(await lstat(join(directory, file))).isFile()) {
      throw new InputError('体验目录的角色文件不能是链接或目录。');
    }
  }
  return files.includes('identity.json');
}

async function markDirectory(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // Recheck before claiming a directory, including when another preview starts.
  await inspectDirectory(directory);
  await writeFile(join(directory, MARKER), MARKER_CONTENT, { flag: 'wx', mode: 0o600, flush: true })
    .catch(error => { if (error.code !== 'EEXIST') throw error; });
  await inspectDirectory(directory);
}

const display = text => text.replace(NON_PRINTING, ' ');
const heading = row => row.corrected ? '已更正的经历' : display(row.title);
const preview = text => {
  const chars = Array.from(display(text));
  return chars.length > 48 ? chars.slice(0, 48).join('') + '…' : chars.join('');
};

function catalog(rows) {
  const roots = new Map();
  for (const row of rows) {
    // Corrections preserve the experience's original selector without keeping its old prose.
    if (!row.previous || row.corrected) {
      const rootId = row.previous ?? row.id;
      roots.delete(rootId);
      roots.set(rootId, { ...row, rootId, progress: [] });
    }
  }
  const heads = new Map([...roots.values()].map(row => [row.id, row]));
  const byId = new Map(heads);
  for (const row of rows) {
    const head = row.previous && !row.corrected && heads.get(row.previous);
    if (head) {
      const progress = { ...row, rootId: head.rootId };
      head.progress.push(progress);
      byId.set(row.id, progress);
    }
  }
  return { roots, byId };
}

async function main(directory) {
  let core, selected, menu = [], sequence = 0;
  const sessionId = randomUUID();
  const turnFor = (...parts) => {
    const text = parts.join(' | ');
    let offset = 0;
    const allowed_spans = parts.map(part => {
      const span = { start_offset: offset, end_offset: offset + part.length };
      offset += part.length + 3;
      return span;
    });
    sequence++;
    return { session_id: sessionId, turn_seq: sequence, reason: 'completed', scope: 'workspace',
      workspace_id: WORKSPACE, sensitivity: 'local_only', domain: 'companion', occurred_at: new Date().toISOString(),
      messages: [{ session_id: sessionId, event_seq: sequence, speaker: 'user', host_source: 'human_interactive',
        text, allowed_spans }] };
  };
  const append = (turn, type, payload, { sourceKind = 'user_stated', source } = {}) => {
    const message = turn.messages[0];
    const event = { type, payload, source_kind: sourceKind,
      evidence: message.allowed_spans.map(span => makeEvidence(message, span)),
      facts: [], depends_on: [], derived_from: source && type === 'episode' ? [source] : [], resolves: [] };
    return core.appendOwnerEvent(turn, event, randomUUID(), { requireVisibleLocalEpisode: source });
  };
  const list = async () => catalog(await core.readLocalOwnerEpisodes(WORKSPACE));
  const find = (rows, input) => {
    if (/^[1-9][0-9]*$/u.test(input)) return rows.byId.get(menu[Number(input) - 1]);
    if (EVENT_ID.test(input)) return rows.roots.get(input) ?? rows.byId.get(input);
    throw new InputError('请用“继续”查看编号，或粘贴完整 ID。');
  };
  const required = row => {
    if (!row) throw new InputError('这条经历当前不可用。请重新输入“继续”查看。');
    return row;
  };
  const showRole = async () => {
    const role = await core.identity();
    console.log('角色：' + display(role.born_name) + ' [' + role.character_id + ']');
  };
  const showProgress = row => {
    if (!row.progress?.length) return;
    console.log('最近进展（由你记录）：');
    for (const update of row.progress.slice(-MAX_PROGRESS)) {
      console.log('  ' + display(update.text) + ' [' + update.id + ']');
    }
  };

  try {
    if (await inspectDirectory(directory)) core = await CharacterCore.open(directory);
    console.log('AI Brain 本机体验 | 仅虚构测试内容；不调用模型，不连接 DSH。');
    if (core) {
      await showRole();
      console.log('输入“继续”找回最近经历，或输入“帮助”。');
    } else {
      console.log('输入“创建 名字”开始，或输入“帮助”。');
    }

    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      for await (const line of rl) {
        const input = line.trim();
        if (!input) continue;
        const [cmd] = input.split(/\s+/u, 1);
        const arg = input.slice(cmd.length).trim();
        if (cmd === '退出' || cmd === '/quit') break;
        try {
          if (cmd === '帮助' || cmd === '/help') {
            console.log(help);
          } else if (cmd === '创建') {
            if (core) throw new InputError('这个目录已有一个角色。输入“角色”查看。');
            if (!arg) throw new InputError('用法：创建 名字');
            const name = plainInput(arg, '名字', 32);
            await markDirectory(directory);
            try {
              core = await CharacterCore.open(directory, { bornName: name });
            } catch (error) {
              if (error.message !== 'active character already exists') throw error;
              core = await CharacterCore.open(directory);
              throw new InputError('这个目录已有一个角色。输入“角色”查看。');
            }
            await showRole();
            console.log('现在可以输入“记录 标题 | 内容”。');
          } else if (!core) {
            throw new InputError('请先用“创建 名字”创建角色。');
          } else if (cmd === '角色') {
            await showRole();
          } else if (cmd === '记录') {
            const fields = pair(arg, '记录 标题 | 内容');
            const title = plainInput(fields[0], '标题', 80);
            const text = plainInput(fields[1], '内容', 160);
            selected = await append(turnFor(title, text), 'episode', { title, summary: text,
              significance_tier: 2, tags: [] });
            console.log('已记录 [' + selected + ']，已选中。');
          } else if (cmd === '继续' && !arg) {
            const current = [...(await list()).roots.values()].reverse().slice(0, MAX_MENU);
            menu = current.map(row => row.id);
            if (!current.length) console.log('没有可继续的经历。使用“记录 标题 | 内容”记下第一段。');
            else {
              current.forEach((row, i) => console.log((i + 1) + '. ' + heading(row) + ' [' + row.rootId + ']：' + preview(row.text)));
              console.log('输入“继续 编号”选择；也可以粘贴上面的完整 ID。');
            }
          } else if (cmd === '继续') {
            const row = required(find(await list(), arg));
            if (!row.progress) throw new InputError('这个编号是进展；请选择它的主经历。');
            selected = row.id;
            console.log('已选中：' + heading(row) + ' [' + row.rootId + ']');
            console.log(display(row.text));
            showProgress(row);
          } else if (cmd === '来源') {
            const rows = await list();
            const row = required(arg ? find(rows, arg) : rows.byId.get(selected));
            console.log('来源：本机操作者' + (row.corrected ? '更正' : '记录') + '；UTC ' + row.occurred_at);
            console.log('来源事件：' + row.id + '；主经历：' + row.rootId);
            for (const ref of row.proof) console.log('  “' + display(ref.quote) + '” [会话 ' + ref.session_id + ']');
            showProgress(row);
          } else if (cmd === '进展') {
            if (!selected) throw new InputError('请先用“继续”选择一段经历。');
            const row = (await list()).byId.get(selected);
            if (!row?.progress) {
              selected = undefined;
              throw new InputError('原经历已变更，不能记录进展。请重新选择。');
            }
            const text = plainInput(arg, '进展', 160);
            const update = await append(turnFor(text), 'episode', { title: '进展', summary: text,
              significance_tier: 2, tags: [] }, { source: row.id });
            console.log('已记录进展 [' + update + ']。');
          } else if (cmd === '更正') {
            const [selector, replacement] = pair(arg, '更正 编号 | 新内容');
            const row = required(find(await list(), selector));
            if (!row.progress) throw new InputError('本机体验只支持更正主经历；进展可以单独撤回。');
            if (row.corrected) throw new InputError('此体验只支持一次更正；需要再次改写时请撤回后重新记录。');
            const text = plainInput(replacement, '新内容', 160);
            const correction = await append(turnFor(text), 'correction_episode', { target_event_id: row.id,
              what_was_wrong: '操作者更正了早先的记录。', corrected_understanding: text },
            { source: row.id, sourceKind: 'user_corrected' });
            if (selected === row.id) selected = correction;
            console.log('已更正 [' + correction + ']；旧内容与相关旧进展不再出现在可见记录。');
          } else if (cmd === '撤回') {
            const row = required(find(await list(), arg));
            const target = row.progress ? row.rootId : row.id;
            await append(turnFor(input), 'amendment', { target_event_id: target, op: 'retract', by: 'user',
              reason: '操作者撤回本机体验里的记录。', patch: null }, { source: row.id });
            if (selected === row.id) selected = undefined;
            console.log('已撤回 [' + target + ']；不再可见，原始日志未删除。');
          } else {
            throw new InputError('不认识这条命令。输入“帮助”查看。');
          }
        } catch (error) {
          if (error instanceof InputError) console.log('未执行：' + error.message);
          else if (error.message === 'selected local episode unavailable') {
            selected = undefined;
            console.log('未执行：原经历已变更。请重新用“继续”选择。');
          } else if (error.message === 'secret or PII detected') {
            console.log('未执行：检测到可能的个人信息或密钥，请只用虚构内容。');
          } else if (error.message === 'untrusted message source or text' || error.message === 'untrusted span') {
            console.log('未执行：请用自己的普通单行文字，不要粘贴日志或系统格式文本。');
          } else {
            throw error;
          }
        }
      }
    } finally {
      rl.close();
    }
  } finally {
    await core?.close();
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--help') {
  console.log(usage + '\n' + help);
} else if (args.length !== 1 || !args[0].trim()) {
  console.error(usage);
  process.exitCode = 2;
} else {
  try {
    await main(resolve(args[0]));
  } catch (error) {
    console.error(error instanceof InputError ? error.message : '本机体验停止：' + error.message);
    process.exitCode = 1;
  }
}
