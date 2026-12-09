import { copyFile, mkdir, chmod, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const build = async () => {
  if (process.argv.length !== 3) throw new Error('Usage: node scripts/build-ai-brain-first-preview.mjs <new-output-directory>');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const out = resolve(process.argv[2]);
  // Require a fresh target to avoid replacing an unpacked user's data.
  await mkdir(out);
  const files = [
    'packages/character-core/package.json',
    'packages/character-core/bin/companion-local.mjs',
    ...['context-compiler', 'extractor-validator', 'index', 'l1-sync', 'projection', 'rules', 'sandbox-activities', 'store']
      .map(name => `packages/character-core/src/${name}.js`),
    'packages/character-core/reading/astronomy.txt',
    'packages/character-core/reading/sqlite.txt',
    'packages/memory-engine/package.json',
    'packages/memory-engine/src/security.js',
    'packages/provider-git-ledger/package.json',
    'packages/provider-git-ledger/src/atomic-file.js',
    'packages/provider-git-ledger/src/lock.js',
  ];
  for (const name of files) {
    const target = join(out, 'app', name);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(join(root, name), target);
  }
  for (const name of ['Start-AI-Brain.cmd', 'start.sh', 'README.txt']) {
    const target = join(out, name);
    const source = join(root, 'scripts', 'ai-brain-first-preview', name);
    if (name.endsWith('.cmd')) {
      const cmd = await readFile(source, 'utf8');
      await writeFile(target, cmd.replace(/\r?\n/g, '\r\n'));
    } else {
      await copyFile(source, target);
    }
    if (name === 'start.sh') {
      // ZIP builds on Windows need not preserve this mode; "sh start.sh" always works.
      if (process.platform !== 'win32') await chmod(target, 0o755);
    }
  }
  console.log('AI Brain offline preview packaged:', out);
};

try {
  await build();
} catch (error) {
  console.error(error.code === 'EEXIST' ? 'Output already exists. Choose a fresh path; no files were replaced.' : error.message);
  process.exitCode = 1;
}
