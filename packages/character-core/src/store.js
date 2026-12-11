import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { atomicWrite } from '../../provider-git-ledger/src/atomic-file.js';
import { RepoLock } from '../../provider-git-ledger/src/lock.js';
import { canonical, hash, requireThat, RULE_SET_V1, sha256, timestamp } from './rules.js';

const retryable = error => process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(error.code);
const identitySchema = 'character/identity@1';
const archiveFile = 'archive.json';
const decoder = new TextDecoder('utf-8', { fatal: true });
const charCount = text => Array.from(text).length;
export const boundedText = (text, max) => typeof text === 'string' && text.trim().length > 0 &&
  charCount(text) <= max && !/[\u0000-\u0008\u000e-\u001f\u007f]/u.test(text);
const authorityFields = ['character_id', 'lineage_id', 'born_name', 'born_at', 'seed',
  'origin_relation', 'rules_version_at_birth', 'constitution', 'initial_context', 'first_words'];
const defaultConstitution = {
  values: ['Honesty', 'Curiosity', 'Kindness with independence'],
  boundaries: ['Honest about being AI', 'No silence punishment', 'No manipulation', 'No invented experiences'],
  voice_guides: ['Speak naturally', 'Disagree gently'],
};
const objectFields = (object, fields) => object && Object.keys(object).length === fields.length &&
  fields.every(key => Object.hasOwn(object, key));
const birthId = ({ lineage_id, born_name, born_at }) => 'ch-' + hash({ lineage_id, born_name, born_at }).slice(0, 16);
const birthDigest = root => hash(Object.fromEntries(authorityFields.map(key => [key, root[key]])));

function validateIdentity(root) {
  requireThat(objectFields(root, ['schema', 'birth_hash', ...authorityFields]) && root.schema === identitySchema &&
    /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(root.lineage_id) &&
    boundedText(root.born_name, 32) && timestamp(root.born_at) && boundedText(root.seed, 128) &&
    root.origin_relation === 'creator' && root.rules_version_at_birth === RULE_SET_V1.version &&
    boundedText(root.first_words, 120), 'invalid identity root');
  const { constitution, initial_context: context } = root;
  requireThat(objectFields(constitution, ['values', 'boundaries', 'voice_guides']) &&
    objectFields(context, ['look_desc', 'background_note', 'relationship_note', 'creator_trait_hints']), 'invalid birth fields');
  for (const [key, minimum, maximum, length] of [['values', 3, 5, 40], ['boundaries', 4, 6, 48], ['voice_guides', 2, 4, 40]]) {
    const values = constitution[key];
    requireThat(Array.isArray(values) && values.length >= minimum && values.length <= maximum &&
      values.every(value => boundedText(value, length)), 'invalid constitution');
  }
  requireThat(defaultConstitution.boundaries.every(value => constitution.boundaries.includes(value)) &&
    ['look_desc', 'background_note', 'relationship_note'].every(key => context[key] === null || boundedText(context[key], 120)) &&
    context.creator_trait_hints && Object.getPrototypeOf(context.creator_trait_hints) === Object.prototype &&
    Object.entries(context.creator_trait_hints).every(([key, value]) => ['openness', 'extraversion', 'agreeableness',
      'conscientiousness', 'stability', 'independence'].includes(key) &&
      typeof value === 'number' && value >= 0.25 && value <= 0.75), 'invalid birth context');
  requireThat(root.character_id === birthId(root) && root.birth_hash === birthDigest(root), 'identity hash mismatch');
  return root;
}

function createIdentity(options) {
  const root = {
    schema: identitySchema, lineage_id: randomUUID(), born_name: options.bornName ?? 'AI Brain',
    born_at: options.bornAt ?? new Date().toISOString(), seed: randomUUID(), origin_relation: 'creator',
    rules_version_at_birth: RULE_SET_V1.version, constitution: options.constitution ?? defaultConstitution,
    initial_context: { look_desc: null, background_note: null, relationship_note: null,
      creator_trait_hints: {}, ...options.initialContext }, first_words: options.firstWords ?? 'Hello.',
  };
  root.character_id = birthId(root);
  root.birth_hash = birthDigest(root);
  return validateIdentity(root);
}

// The role store writes in-process only. Its diagnostic expiry may be short:
// both lock implementations still reject a live owner. In particular, never
// change the shared ledger's longer/default policy for Git child processes.
const CHARACTER_OWNER_TTL_MS = 1_000;

class CharacterRepoLock extends RepoLock {
  #ownerProof;
  constructor(root, { onRetry = () => {}, ttlMs = CHARACTER_OWNER_TTL_MS, ...options } = {}) {
    super(root, { ...options, ttlMs });
    this.onRetry = onRetry;
  }

  async retry(phase, operation) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await operation();
      } catch (error) {
        if (!retryable(error) || attempt === 8) throw error;
        this.onRetry({ phase, code: error.code });
        await delay(Math.min(5 * 2 ** attempt, 100));
      }
    }
  }

  ownerProcess(holder) {
    if (holder?.host !== hostname() || !Number.isSafeInteger(holder.pid) || holder.pid <= 0) return 'unknown';
    if (holder.pid === process.pid) return 'live';
    try {
      process.kill(holder.pid, 0);
      return 'live';
    } catch (error) {
      return error.code === 'ESRCH' ? 'dead' : 'live';
    }
  }

  async isStale(holder) {
    // If the previous owner released between mkdir and readHolder, retry mkdir.
    // Renaming an unobserved lock could move a fresh writer's directory.
    if (holder === undefined) return false;
    const owner = this.ownerProcess(holder);
    return owner === 'dead' || owner === 'unknown' && await super.isStale(holder);
  }

  async isStaleAt(path, holder) {
    const owner = this.ownerProcess(holder);
    return owner === 'dead' || owner === 'unknown' && await super.isStaleAt(path, holder);
  }

  async tryAcquireOnce() {
    const acquired = await this.retry('acquire', () => super.tryAcquireOnce());
    if (acquired && this.#ownerProof?.token !== this.token) {
      try {
        const statValue = await this.retry('owner-stat', () => stat(this.ownerPath, { bigint: true }));
        this.#ownerProof = { stamp: stamp(statValue), token: this.token };
      } catch (error) {
        await super.release();
        throw error;
      }
    }
    return acquired;
  }

  async readHolder() {
    return this.retry('owner-read', async () => {
      if (this.#ownerProof) {
        const current = await stat(this.ownerPath, { bigint: true }).catch(error => {
          if (error.code === 'ENOENT') return undefined;
          throw error;
        });
        if (current && this.#ownerProof.stamp === stamp(current)) {
          return { token: this.#ownerProof.token, host: hostname(), pid: process.pid };
        }
      }
      const holder = await super.readHolder();
      const code = /^owner\.json unreadable: (EPERM|EACCES|EBUSY)$/.exec(holder?.reason ?? '')?.[1];
      if (code) throw Object.assign(new Error('temporarily inaccessible lock owner'), { code });
      return holder;
    });
  }

  async heartbeat() {
    // Heartbeat must read the complete lease payload and changes the owner stamp.
    this.#ownerProof = undefined;
    return this.retry('heartbeat', () => super.heartbeat());
  }

  async release(token = this.token) {
    await this.retry('release', async () => {
      try {
        await super.release(token);
      } catch (error) {
        this.token = token;
        throw error;
      }
    });
  }
}

const readOptional = (path, encoding) => readFile(path, encoding).catch(error => {
  if (error.code === 'ENOENT') return undefined;
  throw error;
});
const stamp = info => `${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
const eventHash = ({ hash: ignored, ...body }) => hash(body);

// Hash the exact published body bytes without recursively sorting on cold open.
export function encodeJournalRow({ hash: digest, ...body }) {
  return '{"hash":"' + digest + '",' + canonical(body).slice(1);
}

function parseLine(text, seq, previous) {
  const envelope = /^\{"hash":"([a-f0-9]{64})",/.exec(text);
  requireThat(envelope && sha256('{' + text.slice(envelope[0].length)) === envelope[1], 'journal byte hash mismatch');
  const row = JSON.parse(text);
  requireThat(row?.schema === 'character/event@1' && row.seq === seq && row.prev_hash === previous &&
    row.rule_version === RULE_SET_V1.version && row.hash === envelope[1], 'journal sequence or hash mismatch');
  return row;
}

async function readJournal(path, root) {
  const bytes = await readFile(path);
  const end = bytes.lastIndexOf(10) + 1;
  const lines = end === 0 ? [] : decoder.decode(bytes.subarray(0, end - 1)).split('\n');
  const events = [];
  const byKey = new Map(), byId = new Map();
  let previous = root.birth_hash;
  for (const [index, line] of lines.entries()) {
    try {
      const row = parseLine(line, index + 1, previous);
      requireThat(!byId.has(row.event_id) && !byKey.has(row.idempotency_key), 'duplicate journal identifier');
      events.push(row);
      byKey.set(row.idempotency_key, row);
      byId.set(row.event_id, row);
      previous = row.hash;
    } catch (error) {
      throw new Error(`journal corrupt at line ${index + 1}`, { cause: error });
    }
  }
  return { events, byKey, byId, end, size: bytes.length, lastLineBytes: lines.length ? Buffer.byteLength(lines.at(-1)) : 0 };
}

export class CharacterStore {
  #cache;
  #rootHash;
  #writer;
  #closed = false;
  #closePromise;
  constructor(directory, { lock = {}, snapshotEvery = 50 } = {}) {
    requireThat(typeof directory === 'string' && directory.length > 0 &&
      Number.isSafeInteger(snapshotEvery) && snapshotEvery > 0, 'invalid store options');
    this.directory = resolve(directory);
    this.snapshotEvery = snapshotEvery;
    this.lockOptions = lock;
    this.journal = join(this.directory, 'journal.jsonl');
  }

  async #locked(operation, closing = false) {
    requireThat(closing || !this.#closed, 'character store is closed');
    const lock = new CharacterRepoLock(this.directory, this.lockOptions);
    const release = await lock.acquire();
    try {
      requireThat(closing || !this.#closed, 'character store is closed');
      return await operation(lock);
    } finally {
      await release();
    }
  }

  async initialize(options, validateContent) {
    if (options.requireExisting === true) await stat(join(this.directory, 'identity.json'));
    else await mkdir(this.directory, { recursive: true, mode: 0o700 });
    return this.#locked(async lock => {
      requireThat(await this.readSidecar(archiveFile) === undefined, 'character archive is read-only');
      const identity = await this.readSidecar('identity.json');
      if (identity === undefined) {
        requireThat(options.requireExisting !== true, 'character has not been initialized');
        const journal = await stat(this.journal).catch(error => {
          if (error.code === 'ENOENT') return undefined;
          throw error;
        });
        requireThat(!journal || journal.size === 0, 'journal exists without identity');
        const root = createIdentity(options);
        validateContent(root);
        const file = await open(this.journal, 'a', 0o600);
        try {
          await file.sync();
        } finally {
          await file.close();
        }
        await this.writeSidecar('identity.json', root, lock);
      } else {
        requireThat(options.requireNew !== true, 'active character already exists');
        validateIdentity(identity);
        validateContent(identity);
        requireThat(options.bornName === undefined || options.bornName === identity.born_name, 'active character already exists');
        requireThat(options.bornAt === undefined || options.bornAt === identity.born_at, 'active character already exists');
        for (const [field, input] of [['constitution', options.constitution], ['first_words', options.firstWords]]) {
          requireThat(input === undefined || canonical(identity[field]) === canonical(input), 'active character already exists');
        }
        for (const [field, input] of Object.entries(options.initialContext ?? {})) {
          requireThat(Object.hasOwn(identity.initial_context, field) &&
            canonical(identity.initial_context[field]) === canonical(input), 'active character already exists');
        }
      }
      return (await this.#load(lock)).root;
    });
  }

  async readSidecar(name) {
    const raw = await readOptional(join(this.directory, name), 'utf8');
    return raw === undefined ? undefined : JSON.parse(raw);
  }

  async writeSidecar(name, value, lock) {
    const path = join(this.directory, name);
    await lock.retry('publish', () => atomicWrite(path, canonical(value) + '\n', {
      createParent: false,
      beforePublish: async () => requireThat(await lock.isOwnedByMe(), 'character lock lost before publish'),
    }));
    if (name !== 'state.snapshot.json') {
      await lock.retry('sidecar-sync', async () => {
        const file = await open(path, 'r+');
        try {
          await file.sync();
        } finally {
          await file.close();
        }
      });
    }
  }

  async #load(lock) {
    const [identity, before] = await Promise.all([
      this.readSidecar('identity.json'), stat(this.journal, { bigint: true }),
    ]);
    const root = validateIdentity(identity);
    requireThat(this.#rootHash === undefined || this.#rootHash === root.birth_hash, 'identity changed while open');
    this.#rootHash = root.birth_hash;
    let cache = this.#cache;
    if (cache?.stamp === stamp(before)) return { ...cache, root };
    cache = await readJournal(this.journal, root);
    requireThat(stamp(await stat(this.journal, { bigint: true })) === stamp(before), 'journal was modified outside character lock');
    if (this.#cache?.events.length) {
      const known = this.#cache.events.at(-1);
      requireThat(cache.events[known.seq - 1]?.hash === known.hash, 'character journal rollback or history conflict');
    }
    if (cache.size !== cache.end) {
      requireThat(await lock.isOwnedByMe(), 'character lock lost before repair');
      const file = await open(this.journal, 'r+');
      try {
        requireThat(stamp(await file.stat({ bigint: true })) === stamp(before), 'journal changed before repair');
        await file.truncate(cache.end);
        await file.datasync();
      } finally {
        await file.close();
      }
    }
    cache.stamp = stamp(await stat(this.journal, { bigint: true }));
    this.#cache = cache;
    return { ...cache, root };
  }

  async withStore(operation) {
    return this.#locked(async lock => operation(await this.#load(lock), lock));
  }

  async acquireReadFence() {
    requireThat(!this.#closed, 'character store is closed');
    const lock = new CharacterRepoLock(this.directory, this.lockOptions);
    const unlock = await lock.acquire();
    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      await unlock();
    };
    try {
      requireThat(!this.#closed, 'character store is closed');
      const cache = await this.#load(lock);
      return { cache, lock, release };
    } catch (error) {
      await release();
      throw error;
    }
  }

  async append(cache, lock, drafts) {
    if (drafts.length === 0) return;
    const previous = cache.events.at(-1);
    const file = this.#writer ??= await open(this.journal, 'r+');
    const info = await file.stat({ bigint: true });
    requireThat(stamp(info) === cache.stamp, 'journal changed before append');
    let owned;
    if (previous) {
      const last = Buffer.alloc(cache.lastLineBytes + 1);
      const [tail, owner] = await Promise.all([
        file.read(last, 0, last.length, Number(info.size) - last.length),
        lock.isOwnedByMe(),
      ]);
      owned = owner;
      const { bytesRead } = tail;
      requireThat(bytesRead === last.length && last.at(-1) === 10 &&
        parseLine(decoder.decode(last.subarray(0, -1)), previous.seq, previous.prev_hash).hash === previous.hash,
      'journal tail changed before append');
    }
    requireThat(owned ?? await lock.isOwnedByMe(), 'character lock lost before append');
    const lines = drafts.map(encodeJournalRow);
    const bytes = Buffer.from(lines.join('\n') + '\n');
    // The lease and file stamp fence the explicit EOF offset on Windows.
    let written = 0;
    while (written < bytes.length) {
      const result = await file.write(bytes, written, bytes.length - written, Number(info.size) + written);
      requireThat(result.bytesWritten > 0, 'journal write made no progress');
      written += result.bytesWritten;
    }
    await file.datasync();
    for (const row of drafts) {
      cache.events.push(row);
      cache.byId.set(row.event_id, row);
      cache.byKey.set(row.idempotency_key, row);
    }
    const after = await file.stat({ bigint: true });
    this.#cache = { ...cache, stamp: stamp(after),
      lastLineBytes: Buffer.byteLength(lines.at(-1)) };
    // Retain the new stamp when a single lock spans multiple durable appends.
    return this.#cache;
  }

  async close() {
    this.#closed = true;
    return this.#closePromise ??= this.#locked(async () => {
      await this.#writer?.close();
      this.#writer = undefined;
    }, true);
  }

  async checkImport(backupDirectory) {
    const source = new CharacterStore(backupDirectory, { lock: this.lockOptions });
    const backup = await source.#locked(async () => {
      const root = validateIdentity(await source.readSidecar('identity.json'));
      const journal = await readJournal(source.journal, root);
      requireThat(journal.end === journal.size, 'backup journal has an incomplete tail');
      const hashes = journal.events.map(row => row.hash);
      const manifest = await source.readSidecar(archiveFile);
      if (manifest !== undefined) {
        requireThat(manifest.schema === 'character/archive@1' && manifest.character_id === root.character_id &&
          manifest.head === (hashes.at(-1) ?? root.birth_hash) && manifest.seq === hashes.length,
        'character archive does not match its manifest');
      }
      return { root, hashes };
    });
    return this.withStore(cache => {
      requireThat(cache.root.lineage_id === backup.root.lineage_id &&
        cache.root.birth_hash === backup.root.birth_hash, 'import identity or lineage conflict');
      const shared = Math.min(cache.events.length, backup.hashes.length);
      for (let i = 0; i < shared; i++) requireThat(cache.events[i].hash === backup.hashes[i], 'divergent lineage');
      return { status: cache.events.length === backup.hashes.length ? 'identical' :
        cache.events.length > backup.hashes.length ? 'older-backup' : 'explicit-replacement-required',
      shared_seq: shared };
    });
  }

  async createArchive(destination) {
    requireThat(typeof destination === 'string' && destination.length > 0, 'invalid archive directory');
    const path = resolve(destination);
    return this.withStore(async (cache, lock) => {
      await mkdir(path, { mode: 0o700 });
      const manifest = { schema: 'character/archive@1', character_id: cache.root.character_id,
        head: cache.events.at(-1)?.hash ?? cache.root.birth_hash, seq: cache.events.length };
      // Publish a refusal marker first so an interrupted backup cannot birth a new active character.
      const marker = join(path, archiveFile);
      await writeFile(marker, '{"partial":true}\n', { flag: 'wx', flush: true });
      const files = ['identity.json', 'journal.jsonl', 'l1-sync.json', 'extraction-cursor.json', 'workspace-binding.json'];
      for (const name of files) {
        const bytes = await readOptional(join(this.directory, name));
        if (bytes !== undefined) await writeFile(join(path, name), bytes, { flag: 'wx', flush: true });
      }
      requireThat(await lock.isOwnedByMe(), 'character lock lost before archive publication');
      await atomicWrite(marker, canonical(manifest) + '\n', { createParent: false });
      return manifest;
    });
  }
}

export function journalRow(draft, seq, previous, birthHash) {
  const row = { ...draft, schema: 'character/event@1', seq, prev_hash: previous,
    event_id: 'ev-' + hash([birthHash, draft.idempotency_key]).slice(0, 24),
    rule_version: RULE_SET_V1.version };
  return { ...row, hash: eventHash(row) };
}
