// Test-only preload: exit after the actual bundled read returns bytes, before its result can become a journal receipt.
// This is not loaded by the CLI, product API, or any default run.
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
const originalOpen=fsp.open;
fsp.open=async function(path,...options){
  const handle=await originalOpen.call(fsp,path,...options);
  if (path instanceof URL && path.href===new URL('../reading/astronomy.txt',import.meta.url).href) {
    const read=handle.read.bind(handle);
    handle.read=async (...args)=>{ const result=await read(...args); if(result.bytesRead>0)process.exit(23); return result; };
  }
  return handle;
};
syncBuiltinESMExports();
