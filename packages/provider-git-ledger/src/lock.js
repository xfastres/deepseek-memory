// Cross-process write lock for one memory repository.
//
// Why: the in-process promise queue only serializes writers in ONE process.
// Two hosts (or a host plus a maintenance script) can otherwise interleave
// `write files` and `git commit`, so one writer's commit could capture the
// other writer's half-applied files.
//
// Design:
//   * Exclusivity comes from `mkdir(<repo>/.ledger-lock)`, which is atomic and
//     exclusive on every supported platform — no "file exists but is empty
//     yet" window that a file-based lock would expose to concurrent readers.
//   * Ownership is recorded in `<lockdir>/owner.json` as
//     `{ token, pid, host, acquired_at, expires_at }`. `owner.json` being
//     missing or unreadable is NEVER taken as "free": a lock directory is only
//     reclaimable once its TTL has expired and it cannot be attributed to a
//     live owner.
//   * The owner refreshes `expires_at` (heartbeat) while writing, so a slow but
//     live writer is not robbed by a waiter.
//   * A crashed owner leaves an expired lock; a waiter reclaims it by renaming
//     the directory aside (atomic), which guarantees only one reclaimer wins.
//   * Refusals are explicit: contention and timeout raise LedgerLockError with
//     the holder identity. Nothing is ever silently skipped.
//   * The lock directory is not part of memory content; it is gitignored by the
//     repository's own `.gitignore`.

import { randomUUID } from 'node:crypto';
import { atomicWrite } from './atomic-file.js';
import { hostname } from 'node:os';
import * as defaultFsOps from 'node:fs/promises';
import { join } from 'node:path';

export const LOCK_DIR = '.ledger-lock';
export const LOCK_OWNER = 'owner.json';
export const DEFAULT_LOCK_TIMEOUT_MS = 30_000;
export const DEFAULT_LOCK_TTL_MS = 60_000;

export class LedgerLockError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'LedgerLockError';
    this.details = details;
  }
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

export class RepoLock {
  constructor(root, { timeoutMs = DEFAULT_LOCK_TIMEOUT_MS, ttlMs = DEFAULT_LOCK_TTL_MS, now = () => Date.now(), pollMs = 25,
    fsOps = defaultFsOps, atomicWriteFn = atomicWrite,
    retryCodes = process.platform === 'win32' ? ['EBUSY', 'EPERM', 'EACCES'] : [], maxRetries = 8, onRetry } = {}) {
    this.root = root;
    this.path = join(root, LOCK_DIR);
    this.ownerPath = join(this.path, LOCK_OWNER);
    this.timeoutMs = timeoutMs;
    this.ttlMs = ttlMs;
    this.now = now;
    this.pollMs = pollMs;
    this.fsOps = fsOps;
    this.atomicWriteFn = atomicWriteFn;
    this.retryCodes = new Set(retryCodes);
    this.maxRetries = maxRetries;
    this.onRetry = onRetry;
    this.retryTelemetry = [];
    this.token = undefined;
  }

  async retryFs(phase, operation, deadline = this.now() + this.timeoutMs) {
    let attempt = 0;
    for (;;) {
      try { return await operation(); }
      catch (error) {
        if (!this.retryCodes.has(error?.code)) throw error;
        if (attempt >= this.maxRetries || this.now() >= deadline) {
          throw new LedgerLockError('temporary filesystem contention exceeded retry budget', { phase, code: error.code, attempts: attempt + 1 });
        }
        const event = { phase, code: error.code };
        this.retryTelemetry.push(event);
        if (this.retryTelemetry.length > 100) this.retryTelemetry.shift();
        try { this.onRetry?.(event); } catch { /* Telemetry must not change lock ownership. */ }
        await sleep(Math.min(this.pollMs * 2 ** attempt, 100));
        attempt += 1;
      }
    }
  }

  /** The recorded owner, or an unattributed marker when the directory has no readable owner. */
  async readHolder(deadline = this.now() + this.timeoutMs) {
    try {
      const raw = await this.retryFs('holder.read', () => this.fsOps.readFile(this.ownerPath, 'utf8'), deadline);
      const parsed = JSON.parse(raw);
      if (typeof parsed?.token !== 'string') return { unattributed: true, reason: 'owner.json has no token' };
      return parsed;
    } catch (error) {
      if (error?.code === 'ENOENT') return (await this.dirExists(deadline)) ? { unattributed: true, reason: 'owner.json absent' } : undefined;
      if (error instanceof LedgerLockError) throw error;
      return { unattributed: true, reason: 'owner.json unreadable' };
    }
  }

  async dirExists(deadline = this.now() + this.timeoutMs) {
    try {
      const info = await this.retryFs('lock.stat', () => this.fsOps.stat(this.path), deadline);
      return info.isDirectory();
    } catch (error) {
      if (error?.code === 'ENOENT') return false;
      throw error;
    }
  }

  /** Staleness requires positive evidence: expired TTL or an old unattributed directory. */
  async isStale(holder, deadline = this.now() + this.timeoutMs) {
    if (holder === undefined) return true;
    if (holder.unattributed === true) {
      let info;
      try { info = await this.retryFs('stale.owner-stat', () => this.fsOps.stat(this.ownerPath), deadline); }
      catch (error) {
        if (error?.code !== 'ENOENT') throw error;
        try { info = await this.retryFs('stale.directory-stat', () => this.fsOps.stat(this.path), deadline); }
        catch (directoryError) { if (directoryError?.code === 'ENOENT') return false; throw directoryError; }
      }
      return this.now() - info.mtimeMs > this.ttlMs;
    }
    const expires = holder.expires_at;
    if (typeof expires === 'number') return expires <= this.now();
    try {
      const info = await this.retryFs('stale.owner-stat', () => this.fsOps.stat(this.ownerPath), deadline);
      return this.now() - info.mtimeMs > this.ttlMs;
    } catch (error) {
      if (error?.code === 'ENOENT') return false;
      throw error;
    }
  }

  /** Claim the lock, waiting up to timeoutMs. */
  async acquire() {
    const deadline = this.now() + this.timeoutMs;
    for (;;) {
      if (await this.tryAcquireOnce(deadline)) return this.release.bind(this, this.token);
      if (this.now() >= deadline) {
        const holder = await this.readHolder(deadline);
        throw new LedgerLockError('memory repository is locked by another writer', { holder, waitedMs: this.timeoutMs });
      }
      await sleep(this.pollMs);
    }
  }

  async tryAcquireOnce(deadline = this.now() + this.timeoutMs) {
    const token = randomUUID();
    const payload = { token, pid: process.pid, host: hostname(), acquired_at: this.now(), expires_at: this.now() + this.ttlMs };
    let created = false;
    try {
      await this.retryFs('acquire.mkdir', () => this.fsOps.mkdir(this.path), deadline);
      created = true;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
    if (created) {
      try {
        await this.retryFs('acquire.owner-write', () => this.fsOps.writeFile(this.ownerPath, JSON.stringify(payload)), deadline);
      } catch (error) {
        try { await this.retryFs('acquire.cleanup', () => this.fsOps.rm(this.path, { recursive: true, force: true }), deadline); }
        catch (cleanupError) { throw new LedgerLockError('failed to clean up an incomplete lock directory', { phase: 'acquire.cleanup', code: cleanupError?.code, originalCode: error?.code }); }
        throw error;
      }
      this.token = token;
      return true;
    }
    const holder = await this.readHolder(deadline);
    if (!(await this.isStale(holder, deadline))) return false;
    const aside = `${this.path}.stale-${randomUUID()}`;
    try {
      await this.retryFs('reclaim.rename', () => this.fsOps.rename(this.path, aside), deadline);
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'EEXIST') return false;
      throw error;
    }
    const movedHolder = await this.readHolderAt(aside, deadline);
    if (!(await this.isStaleAt(aside, movedHolder, deadline))) {
      try { await this.retryFs('reclaim.restore', () => this.fsOps.rename(aside, this.path), deadline); }
      catch (error) { throw new LedgerLockError('could not restore a lock that became live during reclaim', { phase: 'reclaim.restore', code: error?.code }); }
      return false;
    }
    await this.retryFs('reclaim.remove', () => this.fsOps.rm(aside, { recursive: true, force: true }), deadline);
    return this.tryAcquireOnce(deadline);
  }

  async readHolderAt(dir, deadline = this.now() + this.timeoutMs) {
    let raw;
    try { raw = await this.retryFs('reclaim.owner-read', () => this.fsOps.readFile(join(dir, LOCK_OWNER), 'utf8'), deadline); }
    catch (error) { if (error?.code === 'ENOENT') return { unattributed: true }; throw error; }
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed?.token === 'string' ? parsed : { unattributed: true };
    } catch { return { unattributed: true }; }
  }

  async isStaleAt(dir, holder, deadline = this.now() + this.timeoutMs) {
    if (holder.unattributed === true) {
      try {
        const info = await this.retryFs('reclaim.stat', () => this.fsOps.stat(dir), deadline);
        return this.now() - info.mtimeMs > this.ttlMs;
      } catch (error) { if (error?.code === 'ENOENT') return true; throw error; }
    }
    return typeof holder.expires_at === 'number' ? holder.expires_at <= this.now() : false;
  }

  async isOwnedByMe() {
    const token = this.token;
    const holder = await this.readHolder();
    return token !== undefined && holder?.token === token && !(await this.isStale(holder));
  }

  /** Refresh expiry so a long write is not stolen by a waiter. */
  async heartbeat() {
    const deadline = this.now() + this.timeoutMs;
    const holder = await this.readHolder(deadline);
    if (!this.token || holder?.token !== this.token) throw new LedgerLockError('lock ownership lost while writing', { holder });
    try {
      await this.retryFs('heartbeat.publish', () => this.atomicWriteFn(this.ownerPath, JSON.stringify({ ...holder, expires_at: this.now() + this.ttlMs }), {
        createParent: false, beforePublish: async () => {
          if (!(await this.isOwnedByMe())) throw new LedgerLockError('lock ownership lost while writing');
        },
      }), deadline);
    } catch (error) {
      if (!(await this.isOwnedByMe())) throw new LedgerLockError('lock ownership lost while writing');
      throw error;
    }
  }

  async release(token = this.token) {
    if (token === undefined || token !== this.token) return;
    const deadline = this.now() + this.timeoutMs;
    const holder = await this.readHolder(deadline);
    if (holder?.token !== token || await this.isStale(holder, deadline)) { this.token = undefined; return; }
    await this.retryFs('release.remove', () => this.fsOps.rm(this.path, { recursive: true, force: true }), deadline);
    this.token = undefined;
  }

  async isHeld() { return this.dirExists(); }
}
