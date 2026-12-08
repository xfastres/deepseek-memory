// MemoryLedger: the single writer of the Git memory repository.
//
// Layout inside <repoRoot>:
//   manifest.json                      ledger format version + owner
//   records/<memory_id>.json           current record (one file per memory)
//   changes/<change_id>.json           structured change (what/why/evidence/commit)
//   changes/<change_id>.md             human-readable explanation of the same change
//   applied/<idempotency_key_sha>.json idempotency receipt -> change_id, commit
//
// Rules:
//   * Only `apply()` writes to records/ or changes/. Agents never edit files.
//   * A change exists only after `git commit` returned a real hash.
//   * Idempotency: the same idempotency_key returns the earlier receipt and
//     performs no second commit.
//   * Base-version check: UPDATE/RETRACT/SUPERSEDE must name the target's
//     current `last_change_id`.
//   * The projection (SQLite) is downstream. The ledger emits a queued outbox
//     row per commit; `ProjectionIndex.replay()` drains it. A crash between
//     commit and index is repaired by replay.

import { mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { atomicWrite } from './atomic-file.js';
import { dirname, join, resolve } from 'node:path';
import { GitRepo, GitError, LedgerConflictError, recordIdFromPath } from './git.js';
import { normalizeSourceRefs } from './canonical.js';
import { LedgerLockError, LOCK_DIR, LOCK_GATE_FILE, RepoLock } from './lock.js';
import {
  CATEGORY_TO_TYPE,
  CHANGE_TYPES,
  ID_RE,
  SCHEMA_VERSION,
  SchemaError,
  validateSchemaVersion,
  canonicalJson,
  newChangeId,
  newMemoryId,
  sha256,
  validateMemory,
  validateAuthorization,
  validateProposal,
} from './schema.js';

export const LEDGER_FORMAT_VERSION = 2;
export const MIN_SUPPORTED_FORMAT_VERSION = 1;

export { LedgerConflictError };

const exemptsEvidence = kind => kind === 'trusted-ui' || kind === 'bundle-restore';
const sameIds = (left, right) => left.length === right.length && right.every(id => left.includes(id));

function guardVisibility(current, next, grant) {
  const confirmed = grant?.userConfirmed && grant.metadata.actor === 'user'
    && ['explicit-turn', 'trusted-ui'].includes(grant.metadata.kind);
  if (current.sensitivity === 'private' && next.sensitivity !== 'private' && !(confirmed && grant.allowDeclassify)) {
    throw new LedgerConflictError('declassification requires host authority', { code: 'SENSITIVITY_DOWNGRADE_FORBIDDEN' });
  }
  if (current.scope !== 'global' && current.scope !== next.scope && !(confirmed && grant.allowScopeChange)) {
    throw new LedgerConflictError('changing the audience requires host authority', { code: 'SCOPE_ESCALATION' });
  }
  if (current.status !== 'active' && next.status === 'active' && !(confirmed && grant.changeType === 'UNDO')) {
    throw new LedgerConflictError('restoring an inactive memory requires host authority', { code: 'UNDO_AUTHORITY_REQUIRED' });
  }
}

const uninitialized = () => new LedgerConflictError('memory repository is not initialized; call open() first');

export class EvidenceError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'EvidenceError';
    this.details = details;
  }
}

function recordPath(memoryId) {
  return `records/${memoryId}.json`;
}
function changePath(changeId) {
  return `changes/${changeId}.json`;
}
function changeNotePath(changeId) {
  return `changes/${changeId}.md`;
}
function receiptPath(idempotencyKey) {
  return `applied/${sha256(idempotencyKey)}.json`;
}

async function readOptional(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

function receiptFrom(change, commit, time) {
  // v1 SUPERSEDE changed both records but stored only target and result IDs.
  const ids = change.affected_memory_ids ?? [...new Set([change.target_memory_id, change.result_memory_id].filter(Boolean))];
  return { change_id: change.change_id, commit, memory_id: change.result_memory_id, memory_ids: ids,
    change_type: change.change_type, committed_at: change.created_at ?? time,
    ...(change.reverts_change_id ? { reverts_change_id: change.reverts_change_id } : {}) };
}

/** Default evidence check: refs must be well-formed; the caller may supply a real Session verifier. */
const acceptAllEvidence = async () => ({ verified: false, reason: 'no session verifier configured' });

export class MemoryLedger {
  #authorities = new WeakMap();
  #pendingRelease;

  issueAuthority({ kind, actor = 'user', userConfirmed = true, changeType, targetMemoryIds, targetChangeId,
    allowDeclassify = false, allowScopeChange = false, turnRef, reason } = {}) {
    const metadata = validateAuthorization({ kind, actor, issued_at: this.now().toISOString(), turn_ref: turnRef, reason });
    if (!CHANGE_TYPES.includes(changeType)) throw new SchemaError('authority requires a supported changeType');
    if (![userConfirmed, allowDeclassify, allowScopeChange].every(flag => typeof flag === 'boolean')) {
      throw new SchemaError('authority flags must be boolean');
    }
    const validId = id => typeof id === 'string' && ID_RE.test(id);
    const undo = changeType === 'UNDO';
    if (undo ? !validId(targetChangeId) : targetChangeId !== undefined) throw new SchemaError('invalid authority targetChangeId');
    const ids = targetMemoryIds === undefined ? [] : targetMemoryIds;
    const count = Array.isArray(ids) ? ids.length : -1;
    const bounds = { ADD: [0, 0], MERGE: [2, 20], UNDO: [targetMemoryIds === undefined ? 0 : 1, 21] };
    const [min, max] = bounds[changeType] ?? [1, 1];
    if (count < min || count > max || !Array.from(ids).every(validId) || new Set(ids).size !== count) {
      throw new SchemaError('invalid authority targetMemoryIds');
    }
    const token = Object.freeze(Object.create(null));
    // UNDO can be bound by change ID alone: planUndo requires its entire Git diff.
    this.#authorities.set(token, { metadata, userConfirmed, changeType, targetChangeId, allowDeclassify, allowScopeChange,
      ids: undo && targetMemoryIds === undefined ? undefined : [...ids] });
    return token;
  }
  /**
   * @param {object} options
   * @param {string} options.root absolute path of the memory repository
   * @param {string} options.ownerId trusted owner identity for this repository (one repo per owner)
   * @param {(refs: Array<{session_id:string,event_seq:number}>, signal?: AbortSignal) => Promise<{verified:boolean, reason?:string, missing?:Array<object>}>} [options.verifyEvidence]
   * @param {() => Date} [options.now]
   * @param {GitRepo} [options.git]
   * @param {(entry: object) => Promise<void>} [options.onCommitted] called after a successful commit, before the outbox row is considered delivered
   */
  constructor(options) {
    this.root = resolve(options.root);
    this.ownerId = options.ownerId;
    this.verifyEvidence = options.verifyEvidence ?? acceptAllEvidence;
    this.now = options.now ?? (() => new Date());
    this.git = options.git ?? new GitRepo(this.root, { identity: options.identity, command: options.gitCommand });
    this.queue = Promise.resolve();
    this.lock = new RepoLock(this.root, {
      timeoutMs: options.lockTimeoutMs,
      ttlMs: options.lockTtlMs,
      now: options.lockNow ?? (() => Date.now()),
    });
  }

  async open() {
    for (const dir of ['records', 'changes', 'applied', 'outbox']) await mkdir(join(this.root, dir), { recursive: true });
    const head = await this.git.head();
    if (head) {
      await this.manifestAt(head);
      return this;
    }

    return this.withLock(async () => {
      await this.lock.withGitMutation(() => this.git.init());
      const latest = await this.git.head();
      if (latest) await this.manifestAt(latest);
      else await this.bootstrap();
      return this;
    }, { initializing: true });
  }

  async bootstrap() {
    if ((await this.git.run(['diff', '--cached', '--name-only'])).trim()) {
      throw new LedgerConflictError('unborn memory repository has staged changes');
    }
    // SQLite can create a rollback journal for the first BEGIN IMMEDIATE.
    // Ignore only the writer gate's own paths, never unrelated untracked files.
    const gatePaths = [LOCK_DIR, LOCK_GATE_FILE, LOCK_GATE_FILE + '-journal'];
    if ((await this.git.run(['status', '--porcelain', '--untracked-files=all', '--', '.',
      ...gatePaths.map(path => ':(top,literal,exclude)' + path)])).trim()) {
      throw new LedgerConflictError('unborn memory repository has working tree changes');
    }
    const manifest = { format_version: LEDGER_FORMAT_VERSION, schema_version: SCHEMA_VERSION,
      owner_id: this.ownerId, created_at: this.now().toISOString() };
    const files = [
      ['manifest.json', canonicalJson(manifest)],
      ['.gitignore', 'applied/\noutbox/\n.ledger-lock/\n.ledger-lock.stale-*\n*.sqlite\n*.sqlite-*\n'],
    ];
    const written = [];
    let commit;
    try {
      for (const [path, contents] of files) {
        await writeFile(join(this.root, path), contents, { flag: 'wx' });
        written.push(path);
      }
      await this.lock.heartbeat();
      commit = await this.lock.withGitMutation(() => this.git.commitPaths(written, 'ledger: initialize memory repository\n'));
    } catch (error) {
      if (written.length && await this.lock.isOwnedByMe() && await this.git.head() === null) {
        await this.lock.withGitMutation(() => this.git.restorePaths(written));
        for (const path of written) await rm(join(this.root, path), { force: true });
      }
      throw error;
    }
    await atomicWrite(join(this.root, 'outbox/.published-head'), commit + '\n');
  }

  async manifestAt(head) {
    if (!head) throw uninitialized();
    return this.checkManifest(await this.git.showOrUndefined(head, 'manifest.json'));
  }

  checkManifest(raw) {
    if (raw === undefined) throw new SchemaError('memory repository manifest is missing');
    const manifest = JSON.parse(raw);
    const format = manifest?.format_version;
    if (!Number.isInteger(format) || format < MIN_SUPPORTED_FORMAT_VERSION || format > LEDGER_FORMAT_VERSION) {
      throw new SchemaError('unsupported memory repository format', { code: 'SCHEMA_VERSION_UNSUPPORTED' });
    }
    validateSchemaVersion(manifest.schema_version === undefined ? 1 : manifest.schema_version);
    if (manifest.owner_id !== this.ownerId) throw new LedgerConflictError(`memory repository belongs to owner ${manifest.owner_id}, not ${this.ownerId}`);
    return manifest;
  }

  async #finishRelease() {
    if (!this.#pendingRelease) return;
    await this.#pendingRelease();
    this.#pendingRelease = undefined;
  }

  withLock(task, { initializing = false } = {}) {
    const run = this.queue.then(async () => {
      // A failed filesystem release retains ownership and the SQLite gate.
      // Settle that exact token before starting any further ledger operation.
      await this.#finishRelease();
      if (!initializing && !(await this.git.isRepo())) throw uninitialized();
      this.#pendingRelease = await this.lock.acquire();
      try { return await task(); } finally { await this.#finishRelease(); }
    });
    this.queue = run.catch(() => {});
    return run;
  }

  // ---------- reads: COMMITTED CONTENT ONLY ----------
  //
  // Every read resolves through `git show <commit>:<path>`, never the working
  // tree. A hand-edited, uncommitted record therefore cannot surface as an
  // official memory, and a partially applied write (crash before commit) is
  // invisible to readers.

  /** The commit all reads resolve against: HEAD. */
  async readHead() {
    return this.git.head();
  }

  async getMemory(memoryId, { commit } = {}) {
    const base = commit ?? (await this.readHead());
    if (base === null) return undefined;
    const raw = await this.git.showOrUndefined(base, recordPath(memoryId));
    if (raw === undefined) return undefined;
    const memory = validateMemory(JSON.parse(raw));
    if (memory.memory_id !== memoryId || memory.owner_id !== this.ownerId) {
      throw new LedgerConflictError('record identity does not match its path or repository owner');
    }
    return memory;
  }

  async listMemories({ includeInactive = false, commit } = {}) {
    const base = commit ?? (await this.readHead());
    if (base === null) return [];
    const paths = await this.git.lsTree(base, 'records/');
    const out = [];
    for (const path of paths) {
      const memory = await this.getMemory(recordIdFromPath(path, base), { commit: base });
      if (memory && (includeInactive || memory.status === 'active')) out.push(memory);
    }
    return out.sort((a, b) => a.memory_id.localeCompare(b.memory_id));
  }

  async getChange(changeId, { commit } = {}) {
    const base = commit ?? (await this.readHead());
    if (base === null) return undefined;
    const raw = await this.git.showOrUndefined(base, changePath(changeId));
    return raw === undefined ? undefined : JSON.parse(raw);
  }

  async getChangeNote(changeId, { commit } = {}) {
    const base = commit ?? (await this.readHead());
    if (base === null) return undefined;
    return this.git.showOrUndefined(base, changeNotePath(changeId));
  }

  /** Every change that touched one memory, oldest first, with the committed record at each point. */
  async history(memoryId) {
    const commits = (await this.git.log(recordPath(memoryId))).reverse();
    const out = [];
    for (const commit of commits) {
      const record = await this.getMemory(memoryId, { commit: commit.hash });
      const change = await this.getChange(record.last_change_id, { commit: commit.hash });
      out.push({ commit: commit.hash, committed_at: commit.time, change_id: record.last_change_id, record, change });
    }
    return out;
  }

  async *committedReceipts(entries) {
    for (const { commit, time, path } of entries) {
      const change = JSON.parse(await this.git.show(commit, path));
      if (change.owner_id !== this.ownerId) continue;
      const expectedId = path.slice('changes/'.length, -'.json'.length);
      const validId = id => typeof id === 'string' && ID_RE.test(id);
      if (!validId(expectedId) || change.change_id !== expectedId || !validId(change.result_memory_id)
          || (change.target_memory_id != null && !validId(change.target_memory_id))
          || (change.reverts_change_id !== undefined && !validId(change.reverts_change_id))
          || (change.affected_memory_ids !== undefined && (!Array.isArray(change.affected_memory_ids)
            || !change.affected_memory_ids.every(validId)))) {
        throw new LedgerConflictError('committed change contains invalid or mismatched IDs', { path, commit });
      }
      const diffIds = await this.git.recordIdsChangedIn(commit);
      if (change.affected_memory_ids !== undefined && !sameIds(change.affected_memory_ids, diffIds)) {
        // diff-tree has no single parent baseline for a merge commit.
        const parents = (await this.git.run(['show', '-s', '--format=%P', commit])).trim();
        throw new LedgerConflictError('change affected_memory_ids does not match commit diff', {
          commit, path, ...(parents.includes(' ') ? { code: 'UNDO_AMBIGUOUS_PARENT' } : {}),
        });
      }
      for (const id of diffIds) {
        const record = await this.getMemory(id, { commit });
        if (record?.last_change_id !== change.change_id) {
          throw new LedgerConflictError('changed record does not identify its change', { commit, path, id });
        }
      }
      if ((change.affected_memory_ids !== undefined || diffIds.length) && !diffIds.includes(change.result_memory_id)) {
        throw new LedgerConflictError('result memory is absent from commit diff', { commit, path });
      }
      if (diffIds.length && change.affected_memory_ids === undefined) {
        change.affected_memory_ids = diffIds;
      }
      if (typeof change.idempotency_key === 'string' && change.idempotency_key) {
        yield [change.idempotency_key, receiptFrom(change, commit, time)];
      }
    }
  }

  async receiptsAt(head) {
    let index = this.receiptIndex;
    if (index?.head !== head) {
      index = { head, map: new Map(), duplicates: new Set() };
      const entries = await this.git.addedChanges(head);
      for await (const [key, receipt] of this.committedReceipts(entries)) {
        if (index.map.has(key)) index.duplicates.add(key);
        index.map.set(key, receipt);
      }
      this.receiptIndex = index;
    }
    if (index.duplicates.size) throw new LedgerConflictError('duplicate idempotency_key in ledger history', { code: 'DUPLICATE_IDEMPOTENCY_KEY' });
    return index.map;
  }

  async receiptAt(key, head) {
    const receipt = (await this.receiptsAt(head)).get(key);
    if (!receipt) return undefined;
    if (await this.git.isAncestor(receipt.commit, head)) {
      const change = await this.getChange(receipt.change_id, { commit: receipt.commit });
      if (change?.change_id === receipt.change_id && change.owner_id === this.ownerId && change.idempotency_key === key) {
        return receipt;
      }
    }
    // Reconstruct at the pinned HEAD if the cached association no longer verifies.
    this.receiptIndex = undefined;
    return (await this.receiptsAt(head)).get(key);
  }

  async findCommittedReceipt(key, head) {
    head ??= await this.git.head();
    await this.manifestAt(head);
    return structuredClone(await this.receiptAt(key, head));
  }

  receiptFor(key) {
    // Only the Git index supplies receipts. Its entries are additions reachable
    // from this HEAD, verified against the committed filename, owner and key.
    return this.findCommittedReceipt(key);
  }

  rebuildReceipts() {
    return this.withLock(async () => {
      const head = await this.git.head();
      await this.manifestAt(head);
      const receipts = await this.receiptsAt(head);
      const keep = new Set();
      const dir = join(this.root, 'applied');
      await mkdir(dir, { recursive: true });
      for (const [key, receipt] of receipts) {
        const name = sha256(key) + '.json';
        keep.add(name);
        await this.lock.heartbeat();
        await atomicWrite(join(dir, name), canonicalJson(receipt));
      }
      await this.lock.heartbeat();
      for (const name of await readdir(dir)) {
        if (name.endsWith('.json') && !keep.has(name)) await rm(join(dir, name), { force: true });
      }
      await atomicWrite(join(dir, '.rebuilt-head'), head + '\n');
      return { head, rebuilt: receipts.size };
    });
  }

  async replay(receipt, head) {
    const memories = await Promise.all(receipt.memory_ids.map(async id => {
      const current = await this.getMemory(id, { commit: head });
      const atCommit = head === receipt.commit ? current : await this.getMemory(id, { commit: receipt.commit });
      if (!current || !atCommit) throw new LedgerConflictError('receipt record is missing from committed history');
      if (current.status !== 'active' || current.sensitivity === 'private' || current.scope !== atCommit.scope) {
        const { memory_id, status, sensitivity, scope, last_change_id } = current;
        return { memory_id, status, sensitivity, scope, last_change_id, redacted: true };
      }
      return current;
    }));
    return { status: 'replayed', ...structuredClone(receipt), memory: memories.find(m => m.memory_id === receipt.memory_id), memories,
      ...(memories.some(m => m.redacted) ? { redacted: true } : {}) };
  }

  async apply(proposalInput, { signal, authority, expectedHead } = {}) {
    const grant = this.#authorities.get(authority);
    if (authority !== undefined && !grant) throw new LedgerConflictError('authority is invalid or already consumed');
    if (grant && proposalInput?.authorization !== undefined) {
      const supplied = validateAuthorization(proposalInput.authorization);
      for (const [field, value] of Object.entries(supplied)) {
        if (canonicalJson(value) !== canonicalJson(grant.metadata[field])) throw new LedgerConflictError('proposal authorization conflicts with host authority');
      }
    }
    const proposal = validateProposal(grant ? { ...proposalInput, authorization: grant.metadata } : proposalInput);
    if (proposal.owner_id !== this.ownerId) {
      throw new LedgerConflictError('proposal owner does not match this repository owner', { owner_id: proposal.owner_id });
    }
    if (grant) {
      const ids = proposal.targets?.map(t => t.memory_id) ?? (proposal.target_memory_id ? [proposal.target_memory_id] : []);
      if (grant.changeType !== proposal.change_type || grant.targetChangeId !== proposal.target_change_id
          || (grant.ids && !sameIds(grant.ids, ids))) {
        throw new LedgerConflictError('authority does not match operation and targets');
      }
    }
    return this.withLock(() => this.#applyUnderLock(proposal, signal, authority, expectedHead));
  }

  async #applyUnderLock(proposal, signal, authority, expectedHead) {
    signal?.throwIfAborted();
    const grant = this.#authorities.get(authority);
    if (authority !== undefined && !grant) throw new LedgerConflictError('authority is already consumed');
    const head = await this.git.head();
    // The caller's optimistic baseline must still hold inside the writer lock.
    if (expectedHead !== undefined && head !== expectedHead) {
      throw new LedgerConflictError('ledger HEAD changed before acquiring the writer lock', { code: 'VISIBILITY_CHANGED' });
    }
    const manifest = await this.manifestAt(head);
    const unbackedMetadata = !grant && exemptsEvidence(proposal.authorization?.kind);
    if (['ADD', 'SUPERSEDE', 'MERGE'].includes(proposal.change_type) &&
        !proposal.source_refs.length && !exemptsEvidence(grant?.metadata.kind)) {
      throw new SchemaError(proposal.change_type + ' requires current source_refs or host authority');
    }
    const key = proposal.idempotency_key;
    const prior = await this.receiptAt(key, head);
    await this.reconcileOutboxLocked(head);
    if (prior) {
      if (unbackedMetadata) throw new LedgerConflictError('proposal authorization requires matching host authority');
      // Compare opaque bytes only. A corrupt or swapped disk file supplies no
      // commit, IDs or content, and is replaced by the verified Git receipt.
      const path = join(this.root, receiptPath(key));
      const contents = canonicalJson(prior);
      if (await readOptional(path) !== contents) {
        await this.lock.heartbeat();
        await atomicWrite(path, contents);
      }
      return this.replay(prior, head);
    }

    // The working tree must equal HEAD. Untracked leftovers and hand edits
    //    are refused with the offending paths, never silently overwritten.
    const dirty = await this.git.statusPorcelain();
    if (dirty !== '') {
      throw new LedgerConflictError('memory repository working tree is dirty; refusing to write over unknown changes', {
        status: dirty.split('\n').slice(0, 20),
      });
    }

    const evidence = await this.verifyEvidence(proposal.source_refs, signal);
    const date = this.now();
    const now = date.toISOString();
    const changeId = newChangeId(date);
    const stamp = { updated_at: now, last_change_id: changeId, schema_version: SCHEMA_VERSION };
    const plan = proposal.change_type === 'UNDO'
      ? await this.planUndo(proposal, head, stamp, grant)
      : await this.planMutation(proposal, head, stamp, grant);
    if (unbackedMetadata) throw new LedgerConflictError('proposal authorization requires matching host authority');
    const { originals, records, primary } = plan;
    const before = originals.find(record => record.memory_id === primary.memory_id) ?? originals[0];
    const multi = ['MERGE', 'UNDO'].includes(proposal.change_type);
    const change = {
      change_id: changeId, change_type: proposal.change_type, owner_id: this.ownerId,
      actor: proposal.actor, user_confirmed: proposal.user_confirmed, idempotency_key: key,
      authorization: proposal.authorization ?? null,
      target_memory_id: before?.memory_id ?? primary.memory_id, result_memory_id: primary.memory_id,
      base_change_id: before?.last_change_id ?? null, affected_memory_ids: records.map(r => r.memory_id),
      before: before ? summarize(before) : null, after: summarize(primary),
      ...(multi ? { target_memory_ids: originals.map(r => r.memory_id), base_change_ids: originals.map(r => r.last_change_id),
        before_records: originals, after_records: records } : {}),
      ...(proposal.change_type === 'UNDO' ? { reverts_change_id: proposal.target_change_id } : {}),
      ...(proposal.change_type === 'SUPERSEDE' ? { resolution_kind: records[0].resolution_kind } : {}),
      reason: proposal.reason ?? null, reason_status: proposal.reason === undefined ? 'missing' : 'supplied',
      source_refs: proposal.source_refs, evidence_verification: evidence, created_at: now,
      commit: null, reverted_by_change_id: null,
    };

    const existing = new Set(originals.map(r => recordPath(r.memory_id)));
    const files = records.map(record => [recordPath(record.memory_id), canonicalJson(record)]);
    files.push([changePath(changeId), canonicalJson(change)], [changeNotePath(changeId), renderChangeNote(change, before, primary)]);
    if (manifest.format_version !== LEDGER_FORMAT_VERSION || manifest.schema_version !== SCHEMA_VERSION) {
      existing.add('manifest.json');
      files.push(['manifest.json', canonicalJson({ ...manifest, format_version: LEDGER_FORMAT_VERSION, schema_version: SCHEMA_VERSION })]);
    }
    const touched = files.map(([path]) => path);
    if (new Set(touched).size !== touched.length) throw new LedgerConflictError('generated memory ID collides with a target');
    const created = touched.filter(path => !existing.has(path));
    if (await this.git.run(['ls-tree', '-z', '--name-only', head, '--', ...created])) {
      throw new LedgerConflictError('generated ID already exists in committed history');
    }
    let commit;
    let recovered = false;
    try {
      await this.lock.heartbeat();
      commit = await this.lock.withGitMutation(() => this.git.commitPaths(touched, commitMessage(change), {
        signal, expectedHead: head, files, beforeSync: () => this.lock.isOwnedByMe(),
      }));
    } catch (error) {
      const actualHead = await this.git.head();
      const landed = actualHead && actualHead !== head && await this.getChange(changeId, { commit: actualHead });
      if (landed?.change_id !== changeId || landed.idempotency_key !== key || landed.owner_id !== this.ownerId) {
        if (actualHead === head && await this.lock.isOwnedByMe() && await this.git.statusPorcelain()) {
          await this.lock.withGitMutation(() => this.git.restorePaths(touched));
        }
        if (error instanceof LedgerLockError) throw error;
        throw new GitError(`memory change ${changeId} was not committed; nothing was recorded (${error.message})`, {
          args: error.args, exitCode: error.exitCode, stderr: error.stderr,
        });
      }
      commit = actualHead;
      recovered = true;
    }
    this.#authorities.delete(authority);
    if (recovered && await this.lock.isOwnedByMe() && await this.git.statusPorcelain()) await this.lock.withGitMutation(() => this.git.syncPaths(touched));
    const receipt = receiptFrom(change, commit, now);
    await this.lock.heartbeat();
    await this.publishOutbox(receipt);
    await atomicWrite(join(this.root, receiptPath(key)), canonicalJson(receipt));
    await atomicWrite(join(this.root, 'outbox/.published-head'), commit + '\n');
    await atomicWrite(join(this.root, 'applied/.rebuilt-head'), commit + '\n');
    if (this.receiptIndex?.head === head) {
      this.receiptIndex.map.set(key, structuredClone(receipt));
      this.receiptIndex.head = commit;
    }
    return { status: 'committed', ...receipt, memory: primary, memories: records };
  }

  async loadBaseline(memoryId, base, head) {
    const current = await this.getMemory(memoryId, { commit: head });
    if (!current) throw new LedgerConflictError(`target memory ${memoryId} does not exist`);
    if (base === null) throw new LedgerConflictError('expected_base_change_id is required', { code: 'MISSING_BASE_CHANGE_ID' });
    if (base !== current.last_change_id) throw new LedgerConflictError('target memory changed since the proposal was formed', {
      code: 'STALE_BASE', expected: base, actual: current.last_change_id,
    });
    return current;
  }

  async planMutation(p, head, stamp, grant) {
    const targets = p.targets ?? (p.target_memory_id ? [{ memory_id: p.target_memory_id, expected_base_change_id: p.expected_base_change_id }] : []);
    const originals = [];
    for (const { memory_id, expected_base_change_id } of targets) {
      const current = await this.loadBaseline(memory_id, expected_base_change_id, head);
      if (current.status !== 'active') throw new LedgerConflictError(`target memory ${memory_id} is already ${current.status}`, { code: 'TARGET_INACTIVE' });
      originals.push(current);
    }
    const before = originals[0];
    let primary;
    const records = [];
    if (p.change_type === 'RETRACT') {
      primary = retract(before, stamp);
    } else if (p.change_type === 'MERGE') {
      primary = mergeRecord(p, originals, stamp);
      for (const old of originals) {
        guardVisibility(old, primary, grant);
        records.push(supersede(old, primary, 'evolution', stamp));
      }
    } else {
      const update = p.change_type === 'UPDATE';
      primary = validateMemory({
        ...before, ...stamp,
        memory_id: update ? before.memory_id : newMemoryId(new Date(stamp.updated_at)), owner_id: p.owner_id, layer: 'L1',
        type: p.type ?? before?.type ?? 'fact', status: 'active', content: p.content,
        source_kind: p.source_kind, confidence: p.confidence, scope: p.scope ?? before?.scope,
        tags: p.tags.length ? p.tags : before?.tags, entities: p.entities.length ? p.entities : before?.entities,
        source_refs: normalizeSourceRefs(update ? [...before.source_refs, ...p.source_refs] : p.source_refs),
        importance: p.importance, authorization: p.authorization ?? null,
        tier: p.tier ?? before?.tier, sensitivity: p.sensitivity ?? before?.sensitivity,
        related_ids: p.related_ids ?? before?.related_ids, slot_key: p.slot_key === undefined ? before?.slot_key : p.slot_key,
        merged_from_ids: update ? before.merged_from_ids : [],
        valid_from: p.valid_from ?? (update ? before.valid_from : stamp.updated_at),
        valid_to: p.valid_to === undefined && update ? before.valid_to : p.valid_to,
        created_at: update ? before.created_at : stamp.updated_at,
        supersedes_id: update ? before.supersedes_id : before?.memory_id,
      });
      if (before) guardVisibility(before, primary, grant);
      if (p.change_type === 'SUPERSEDE') records.push(supersede(before, primary, p.resolution_kind ?? 'evolution', stamp));
    }
    records.push(primary);
    return { primary, originals, records };
  }

  async planUndo(p, head, stamp, grant) {
    const path = changePath(p.target_change_id);
    const additions = await this.git.addedChanges(head, path);
    const commit = additions.at(-1)?.commit;
    if (!commit) throw new LedgerConflictError('target change does not exist', { code: 'TARGET_CHANGE_NOT_FOUND' });
    const change = JSON.parse(await this.git.show(commit, path));
    if (change.owner_id !== this.ownerId || change.change_id !== p.target_change_id) throw new LedgerConflictError('target change identity mismatch');
    const parents = (await this.git.run(['show', '-s', '--format=%P', commit])).trim().split(/\s+/u).filter(Boolean);
    if (parents.length > 1) throw new LedgerConflictError('cannot UNDO a multi-parent merge commit', { code: 'UNDO_AMBIGUOUS_PARENT' });
    const [parent] = parents;
    const ids = await this.git.recordIdsChangedIn(commit);
    const baselines = new Map(p.targets.map(t => [t.memory_id, t.expected_base_change_id]));
    if (!ids.length || ids.length !== baselines.size || ids.some(id => !baselines.has(id))) {
      throw new LedgerConflictError('UNDO requires exact baselines for all affected records', { code: 'UNDO_TARGETS_MISMATCH' });
    }

    const originals = [];
    for (const id of ids) {
      const current = await this.loadBaseline(id, baselines.get(id), head);
      if (current.last_change_id !== p.target_change_id) throw new LedgerConflictError('a later change touched the target', { code: 'UNDO_SUPERSEDED_BY_LATER_CHANGE' });
      originals.push(current);
    }
    const records = [];
    let firstRestored;
    for (const current of originals) {
      const old = parent ? await this.getMemory(current.memory_id, { commit: parent }) : undefined;
      if (old) guardVisibility(current, old, grant);
      const restored = old ? validateMemory({ ...old, ...stamp }) : retract(current, stamp);
      if (old) firstRestored ??= restored;
      records.push(restored);
    }
    const primary = records.find(r => r.memory_id === change.target_memory_id) ?? firstRestored ?? records[0];
    return { primary, originals, records };
  }

  // ---------- outbox for the projection ----------

  outboxPath(id) {
    const dir = join(this.root, 'outbox');
    const path = resolve(dir, id + '.json');
    if (typeof id !== 'string' || !ID_RE.test(id) || dirname(path) !== dir) throw new LedgerConflictError('invalid outbox change ID');
    return path;
  }

  publishOutbox(receipt) {
    return atomicWrite(this.outboxPath(receipt.change_id), canonicalJson(receipt));
  }

  async reconcileOutboxLocked(head) {
    const watermark = join(this.root, 'outbox/.published-head');
    const published = (await readOptional(watermark))?.trim();
    if (published === head) return;
    const range = published && await this.git.isAncestor(published, head) ? published + '..' + head : head;
    const entries = await this.git.addedChanges(range);
    for await (const [, receipt] of this.committedReceipts(entries)) {
      await this.lock.heartbeat();
      await this.publishOutbox(receipt);
    }
    await this.lock.heartbeat();
    await atomicWrite(watermark, head + '\n');
  }

  pendingOutbox() {
    return this.withLock(async () => {
      const head = await this.git.head();
      await this.manifestAt(head);
      const receipts = await this.receiptsAt(head);
      await this.reconcileOutboxLocked(head);
      const names = new Set(await readdir(join(this.root, 'outbox')));
      // Git order and committed record IDs are authoritative even if a local
      // queue file is stale, truncated, or belongs to an abandoned branch.
      return structuredClone([...receipts.values()].filter(r => names.has(r.change_id + '.json')));
    });
  }

  async ackOutbox(changeId) {
    await rm(this.outboxPath(changeId), { force: true });
  }

  /** Mnemon `remember` input -> ledger ADD proposal. Kept here so the mapping is testable without Cordis. */
  static proposalFromRemember(request, { ownerId, idempotencyKey, sourceRefs, reason, actor = 'agent' }) {
    const sourceKind = request.source === 'user' ? 'user-explicit' : request.source === 'external' ? 'session-extraction' : 'agent-inference';
    const type = sourceKind === 'agent-inference' ? 'hypothesis' : (CATEGORY_TO_TYPE[request.category ?? 'general'] ?? 'fact');
    return {
      idempotency_key: idempotencyKey,
      change_type: 'ADD',
      owner_id: ownerId,
      content: request.content,
      type,
      source_kind: sourceKind,
      importance: request.importance ?? 3,
      tags: request.tags ?? [],
      entities: request.entities ?? [],
      source_refs: sourceRefs,
      reason,
      actor,
    };
  }
}

function retract(before, stamp) {
  const end = Date.parse(stamp.updated_at) < Date.parse(before.valid_from) ? before.valid_from : stamp.updated_at;
  return validateMemory({ ...before, ...stamp, status: 'retracted', resolution_kind: null, valid_to: earlierEnd(before.valid_to, end) });
}

function earlierEnd(existing, end) {
  return existing !== null && Date.parse(existing) < Date.parse(end) ? existing : end;
}

function supersede(old, next, kind, stamp) {
  if (kind === 'evolution' && Date.parse(next.valid_from) < Date.parse(old.valid_from)) {
    throw new SchemaError('evolution cannot precede a target valid_from');
  }
  return validateMemory({ ...old, ...stamp, status: 'superseded', resolution_kind: kind, superseded_by_id: next.memory_id,
    valid_to: kind === 'correction' ? old.valid_to : earlierEnd(old.valid_to, next.valid_from) });
}

function mergeRecord(p, originals, stamp) {
  const targetScopes = [...new Set(originals.map(r => r.scope))];
  if (targetScopes.length > 1) throw new LedgerConflictError('MERGE targets must share the same scope', { code: 'SCOPE_MISMATCH' });
  const commonType = originals.every(r => r.type === originals[0].type) ? originals[0].type : 'fact';
  const privateInput = originals.some(r => r.sensitivity === 'private');
  const memoryId = newMemoryId(new Date(stamp.updated_at));
  const ids = originals.map(r => r.memory_id).sort();
  const excluded = new Set([...ids, memoryId]);
  const slots = [...new Set(originals.map(r => r.slot_key).filter(Boolean))];
  const list = (field, limit) => [...new Set(p[field] ?? originals.flatMap(r => r[field]))]
    .filter(item => field !== 'related_ids' || !excluded.has(item)).slice(0, limit);
  return validateMemory({
    ...stamp, memory_id: memoryId, owner_id: p.owner_id, layer: 'L1', status: 'active',
    content: p.content, type: p.type ?? commonType, confidence: p.confidence, importance: p.importance,
    scope: p.scope ?? targetScopes[0], source_kind: p.source_kind, authorization: p.authorization,
    source_refs: normalizeSourceRefs([...originals.flatMap(r => r.source_refs), ...p.source_refs]),
    sensitivity: p.sensitivity ?? (privateInput ? 'private' : originals.find(r => r.sensitivity)?.sensitivity),
    tier: p.tier ?? (originals.some(r => r.tier === 'core') ? 'core' : 'detail'),
    tags: list('tags', 20), entities: list('entities', 50), related_ids: list('related_ids', 20), merged_from_ids: ids,
    slot_key: p.slot_key === undefined ? (slots.length === 1 ? slots[0] : null) : p.slot_key,
    created_at: stamp.updated_at, valid_from: p.valid_from ?? stamp.updated_at, valid_to: p.valid_to,
  });
}

function summarize(memory) {
  return {
    memory_id: memory.memory_id,
    type: memory.type,
    status: memory.status,
    content: memory.content,
    confidence: memory.confidence,
    scope: memory.scope,
    valid_from: memory.valid_from,
    valid_to: memory.valid_to,
    last_change_id: memory.last_change_id,
  };
}

function commitMessage(change) {
  // No memory content in the subject: subjects leak into reflogs and tooling.
  return `memory(${change.change_type.toLowerCase()}): ${change.result_memory_id}\n\nchange_id: ${change.change_id}\nactor: ${change.actor}\nuser_confirmed: ${change.user_confirmed}\nidempotency_key_sha256: ${sha256(change.idempotency_key)}\n`;
}

/** The user-facing explanation. Every sentence is derived from the change; nothing is generated. */
export function renderChangeNote(change, before, after) {
  const lines = [];
  lines.push(`# 记忆变更 ${change.change_id}`, '');
  lines.push(`- 类型：${change.change_type}`);
  lines.push(`- 执行者：${change.actor}${change.user_confirmed ? '（用户已确认）' : '（未经用户确认）'}`);
  lines.push(`- 时间：${change.created_at}`);
  lines.push(`- 影响的记忆：${(change.affected_memory_ids ?? [...new Set([change.target_memory_id, change.result_memory_id])]).join(', ')}`);
  lines.push('', '## 改了什么', '');
  if (change.change_type === 'UNDO') {
    lines.push(`补偿撤销 ${change.reverts_change_id}。原有记录恢复至变更前的版本，该变更新增的记录已撤回。`);
  } else if (change.change_type === 'MERGE') {
    lines.push(`记忆 ${change.target_memory_ids.join(', ')} 已合并至 ${after.memory_id}。`);
  } else if (before === undefined) {
    lines.push(`新增一条 ${after.type} 记忆：`, '', `> ${after.content}`);
  } else if (change.change_type === 'RETRACT') {
    lines.push(`撤回记忆 ${before.memory_id}，它此后不再参与召回：`, '', `> ${before.content}`);
  } else if (change.change_type === 'SUPERSEDE') {
    lines.push(`记忆 ${before.memory_id} 被新记忆 ${after.memory_id} 取代。${change.resolution_kind === 'correction' ? '纠错保留旧有效期。' : '演化闭合旧有效期。'}`, '', '旧：', '', `> ${before.content}`, '', '新：', '', `> ${after.content}`);
  } else {
    lines.push('旧：', '', `> ${before.content}`, '', '新：', '', `> ${after.content}`);
    if (before.type !== after.type) lines.push('', `类型由 ${before.type} 改为 ${after.type}。`);
  }
  lines.push('', '## 为什么改', '');
  lines.push(change.reason ?? '**未提供理由。** 该变更的提案没有附带理由；系统不会代为补造。');
  lines.push('', '## 来源证据', '');
  if (change.source_refs.length === 0) lines.push('（无新增来源引用）');
  for (const ref of change.source_refs) lines.push(`- Session \`${ref.session_id}\` 事件 #${ref.event_seq}${ref.event_type ? ` (${ref.event_type})` : ''}`);
  const ev = change.evidence_verification;
  lines.push('', ev.verified ? '来源已对照 DSH Session 日志核验。' : `来源**未核验**：${ev.reason ?? '未知原因'}。`);
  lines.push('', '## 对后续检索与回答的影响', '');
  if (change.change_type === 'RETRACT') lines.push('该记忆退出有效集合，不再被检索命中，历史版本保留在 Git 中。');
  else if (change.change_type === 'UNDO') lines.push('检索按补偿后的各记录状态与有效期执行。');
  else if (change.change_type === 'SUPERSEDE' || change.change_type === 'MERGE') lines.push('旧记忆标记为 superseded，不再被检索命中；新记忆成为有效版本。');
  else lines.push(`新内容成为有效版本并进入检索索引（置信度 ${after.confidence}，适用范围 ${after.scope}）。`);
  lines.push('', '## 如何纠正或撤销', '');
  lines.push(`- 可提交 UNDO，指定 target_change_id=\`${change.change_id}\`，并提供每条受影响记忆的当前基线。`);
  lines.push('- 以上操作都保留 Git 历史；这不是彻底遗忘。彻底清除需要单独的 FORGET 流程（本阶段未实现）。');
  lines.push('');
  return lines.join('\n');
}

export { SchemaError, GitError };
export { LedgerLockError };
