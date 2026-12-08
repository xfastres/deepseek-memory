import { readFile, writeFile } from 'node:fs/promises';
import { RepoLock } from '../src/lock.js';

const [root, counterPath, workerId, countText] = process.argv.slice(2);
const count = Number(countText);
for (let index = 0; index < count; index += 1) {
  const lock = new RepoLock(root, { timeoutMs: 30_000, ttlMs: 60_000, pollMs: 1 });
  const release = await lock.acquire();
  try {
    const state = JSON.parse(await readFile(counterPath, 'utf8'));
    state.count += 1;
    state.writes.push(workerId + ':' + index);
    await writeFile(counterPath, JSON.stringify(state), 'utf8');
  } finally {
    await release();
  }
}
