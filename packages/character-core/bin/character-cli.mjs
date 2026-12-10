import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { CharacterCore, FakeProvider, makeEvidence } from '../src/index.js';
import { assertNoSensitiveText } from '../src/extractor-validator.js';

const directory = process.argv[2];
if (!directory) {
  console.error('Usage: node packages/character-core/bin/character-cli.mjs <synthetic-data-directory>');
  process.exitCode = 2;
} else {
  const core = await CharacterCore.open(directory);
  const workspaceId = 'synthetic-cli';
  const provider = new FakeProvider({
    chat: () => 'Synthetic reply. Use /recall to see indexed experiences.',
    extract: turns => turns.map(({ key, turn }) => {
      const message = turn.messages.find(item => item.speaker === 'user');
      const span = message.spans[0];
      const quote = Array.from(span.text).slice(0, 120).join('');
      const evidence = makeEvidence({ ...message, text: ' '.repeat(span.start_offset) + span.text },
        { start_offset: span.start_offset, end_offset: span.start_offset + quote.length });
      return { key, candidates: [{ type: 'episode', source_kind: 'subjective', evidence: [evidence],
        facts: [], depends_on: [], derived_from: [], resolves: [],
        payload: { title: 'Synthetic conversation', summary: quote, significance_tier: 2, tags: [] } }] };
    }),
  });
  const makeTurn = text => {
    // The turn validator scans metadata as well as text. Retry only locally generated IDs.
    let session_id;
    for (let attempt = 0; attempt < 32; attempt++) {
      const candidate = randomUUID();
      try { assertNoSensitiveText(candidate); session_id = candidate; break; } catch { /* retry generated ID only */ }
    }
    if (!session_id) throw new Error('unable to generate synthetic session ID');
    return { session_id, turn_seq: 2, reason: 'completed', scope: 'workspace', workspace_id: workspaceId,
      sensitivity: 'normal', domain: 'mixed', occurred_at: new Date().toISOString(), messages: [{
        session_id, event_seq: 1, speaker: 'user', host_source: 'human_interactive', text,
        allowed_spans: [{ start_offset: 0, end_offset: text.length }],
      }] };
  };
  await core.drain(provider);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  console.log('Synthetic data only. Enter text, /recall QUERY, /withdraw EVENT_ID, /state, or /quit.');
  for await (const line of rl) {
    const input = line.trim();
    const view = { workspaceId };
    if (input === '/quit') break;
    if (!input) continue;
    try {
      if (input === '/state') console.log(JSON.stringify(await core.state(view), null, 2));
      else if (input.startsWith('/recall ')) console.log(JSON.stringify(await core.recall(input.slice(8), view), null, 2));
      else if (input.startsWith('/withdraw ')) {
        const target = input.slice(10);
        if (!/^ev-[a-f0-9]{24}$/u.test(target)) throw new Error('invalid withdrawal event ID');
        // Preserve the literal command as owner intent; the opaque target is a
        // structured reference checked against the journal, not conversation prose.
        const turn = makeTurn('/withdraw');
        const id = await core.appendOwnerEvent(turn, { type: 'amendment', source_kind: 'user_stated',
          payload: { target_event_id: target, op: 'retract', by: 'user', reason: 'Owner requested withdrawal', patch: null },
          evidence: [makeEvidence(turn.messages[0])], facts: [], depends_on: [], derived_from: [], resolves: [] }, randomUUID());
        console.log(id);
      } else if (input.startsWith('/')) console.error('Unknown command');
      else {
        const result = await core.chat(provider, makeTurn(input), input, view);
        console.log(result.reply);
        await core.drain(provider);
      }
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
  rl.close();
  await core.close();
}
