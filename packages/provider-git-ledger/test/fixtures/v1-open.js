// Shipped MemoryLedger.open() from 970fd87. Keep its worktree read and version fence verbatim.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MemoryLedger } from '../../src/ledger.js';
import { canonicalJson } from '../../src/schema.js';

const LEDGER_FORMAT_VERSION = 1;

export class V1Ledger extends MemoryLedger {
  async open() {
    await this.git.init();
    for (const dir of ['records', 'changes', 'applied', 'outbox']) await mkdir(join(this.root, dir), { recursive: true });
    const manifestPath = join(this.root, 'manifest.json');
    let manifest;
    try {
      manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    } catch {
      manifest = { format_version: LEDGER_FORMAT_VERSION, owner_id: this.ownerId, created_at: this.now().toISOString() };
      await writeFile(manifestPath, canonicalJson(manifest));
      // applied/ and outbox/ are local operational state, not memory content: they stay out of history.
      // .ledger-lock (dir), stale-lock leftovers and the SQLite projection are operational too.
      await writeFile(join(this.root, '.gitignore'), 'applied/\noutbox/\n.ledger-lock/\n.ledger-lock.stale-*\n*.sqlite\n*.sqlite-*\n');
      await this.git.commitPaths(['manifest.json', '.gitignore'], 'ledger: initialize memory repository\n');
    }
    if (manifest.format_version !== LEDGER_FORMAT_VERSION) {
      throw new Error(`memory repository format ${manifest.format_version} is not supported by this ledger (${LEDGER_FORMAT_VERSION})`);
    }
    if (manifest.owner_id !== this.ownerId) {
      throw new Error(`memory repository belongs to owner ${manifest.owner_id}, not ${this.ownerId}`);
    }
    return this;
  }
}
