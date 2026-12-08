// Run only by the loopback integration test. It deliberately keeps one Core open.
import { once } from 'node:events';
import { CharacterCore, LoopbackProvider } from '../src/index.js';
import { turn } from './synthetic.js';

const [directory, port, marker] = process.argv.slice(2);
if (!process.send || !directory || !/^[1-9][0-9]{0,4}$/u.test(port) || !/^[a-z]{1,48}$/u.test(marker)) {
  throw new Error('synthetic loopback worker requires the test harness');
}
const endpoint = 'http://127.0.0.1:' + port + '/v1/character';
const view = { workspaceId: 'synthetic-cli' };
const provider = new LoopbackProvider(endpoint, 'linux-local-fixture');
const core = await CharacterCore.open(directory);
const identity = (await core.identity()).character_id;
try {
  process.send({ phase: 'ready', pid: process.pid, identity });
  for (;;) {
    const [phase] = await once(process, 'message');
    if (phase === 'stop') break;
    if (phase !== 'before' && phase !== 'after') throw new Error('unsupported test phase');
    const result = await core.chat(provider, turn('An unrelated synthetic follow-up for ' + phase, {
      workspaceId: view.workspaceId, time: new Date().toISOString(), session: 'linux-test-' + phase,
    }), marker, view);
    const extracted = (await core.drain(provider)).find(item => item.key === result.key);
    const matches = (await core.recall(marker, view)).map(row => row.id);
    process.send({ phase, pid: process.pid, result, extracted, matches });
  }
} finally {
  await core.close();
  if (process.connected) process.disconnect();
}
