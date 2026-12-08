// Test-only: kill a synthetic process just after the real receipt reaches durable journal I/O.
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { basename } from 'node:path';

const originalOpen = fs.open;
fs.open = async function (path, ...options) {
  const handle = await originalOpen.call(fs, path, ...options);
  if (typeof path !== 'string' || basename(path) !== 'journal.jsonl' || options[0] !== 'r+') return handle;
  const write = handle.write.bind(handle), datasync = handle.datasync.bind(handle);
  let buffered = '';
  handle.write = async (bytes, offset, ...args) => {
    const result = await write(bytes, offset, ...args);
    if (Buffer.isBuffer(bytes)) buffered += bytes.subarray(offset, offset + result.bytesWritten).toString('utf8');
    return result;
  };
  handle.datasync = async (...args) => {
    await datasync(...args);
    for (const line of buffered.trim().split('\n').filter(Boolean)) {
      const row = JSON.parse(line);
      if (row.type === 'sandbox_activity' && row.payload.op === 'receipt' && row.payload.completed_by === 'scheduler') {
        process.exit(24);
      }
    }
    buffered = '';
  };
  return handle;
};
syncBuiltinESMExports();
