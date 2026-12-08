import fs, { appendFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { CharacterCore } from '../src/index.js';
import { fixed, add } from './synthetic.js';
import { CharacterStore } from '../src/store.js';

const [mode, directory, prefix, count] = process.argv.slice(2);
if (mode === 'write') {
  const core = await CharacterCore.open(directory, { bornAt: fixed, snapshotEvery: 5000 });
  for (let i = 0; i < Number(count); i++) await add(core, prefix + '-' + i);
  await core.close();
} else if (mode === 'torn') {
  const lock = prefix === undefined ? {} : { ttlMs: Number(prefix) };
  const store = new CharacterStore(directory, { lock });
  await store.initialize({ bornAt: fixed }, () => {});
  await store.withStore(async () => {
    await appendFile(join(directory, 'journal.jsonl'), Buffer.from('{"unfinished"'));
    process.exit(23);
  });
} else if (mode === 'after-journal') {
  const journal = join(directory, 'journal.jsonl');
  const open = fs.open;
  fs.open = async (...args) => {
    const file = await open(...args);
    if (args[0] === journal && args[1] === 'r+') {
      const sync = file.datasync.bind(file);
      file.datasync = async () => { await sync(); process.exit(23); };
    }
    return file;
  };
  syncBuiltinESMExports();
  const core = await CharacterCore.open(directory);
  await core.drain();
  await core.close();
}

