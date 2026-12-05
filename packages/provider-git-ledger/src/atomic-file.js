import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function atomicWrite(path, content, { createParent = true, beforePublish } = {}) {
  if (createParent) await mkdir(dirname(path), { recursive: true });
  const tmp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(tmp, content, { flag: 'wx' });
    for (let attempt = 0; ; attempt++) {
      await beforePublish?.();
      try {
        await rename(tmp, path);
        return;
      } catch (error) {
        // A concurrent Windows reader can briefly deny replacement. Keep the
        // previous complete file visible, and recheck the lease on each retry.
        if (process.platform !== 'win32' || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 8) throw error;
        await delay(Math.min(5 * 2 ** attempt, 100));
      }
    }
  } finally {
    await rm(tmp, { force: true });
  }
}
