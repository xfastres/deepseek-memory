// Cross-process write lock for one memory repository.
//
// Why: the in-process promise queue only serializes writers in ONE process.
// Two hosts (or a host plus a maintenance script) can otherwise interleave
// `write files` and `git commit`, so one writer's commit could capture the
// other writer's half-applied files.
//
// Design: a local SQLite RESERVED lock (BEGIN IMMEDIATE) is held for the
// entire writer lifetime. The existing directory/owner record remains the
// diagnostic and crash-recovery marker, not an expiring ownership capability.
// Never unlink the gate file while any writer may be running. All writers must
// use this protocol on the same local filesystem (no mixed-version/NFS use).
// An expired lease alone never authorizes takeover. Only an expired, attributed
// same-host owner with a provably dead PID is reclaimed; unknown ownership
// requires offline recovery. The gate serializes mkdir/reclaim/release and
// remains held across every asynchronous write/publish boundary.

import { randomUUID } from 'node:crypto';
import { atomicWrite } from './atomic-file.js';
import { hostname } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import * as defaultFsOps from 'node:fs/promises';
import { join } from 'node:path';

export const LOCK_DIR = '.ledger-lock';
export const LOCK_OWNER = 'owner.json';
export const LOCK_GATE_FILE = '.ledger-lock.sqlite';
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
    this.gatePath = join(root, LOCK_GATE_FILE);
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
    this.gate = undefined;
    this.acquiring = false;
    this.lifecycle = Promise.resolve();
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

  /** Never equate a timed-out or unreadable record with a dead writer. */
  async isStale(holder) {
    // A dead owner does not imply that its Git writer has also exited.
    if (!holder || holder.unattributed || holder.git_mutation_pending !== undefined || holder.host !== hostname() ||
        !Number.isSafeInteger(holder.pid) || holder.pid <= 0 ||
        !Number.isFinite(holder.expires_at) || holder.expires_at > this.now()) return false;
    try { process.kill(holder.pid, 0); return false; }
    catch (error) { return error?.code === 'ESRCH'; }
  }

  openGate() {
    let gate;
    try {
      gate = new DatabaseSync(this.gatePath);
      gate.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
      return gate;
    } catch (error) {
      gate?.close();
      // SQLite primary result codes SQLITE_BUSY / SQLITE_LOCKED. An I/O or
      // permission error is not evidence that the repository is unlocked.
      if ([5, 6].includes(error?.errcode & 255)) return undefined;
      throw error;
    }
  }

  closeGate(gate) {
    try { gate.exec('ROLLBACK'); } finally { gate.close(); }
  }

  serializeLifecycle(operation) {
    const run = this.lifecycle.then(operation);
    this.lifecycle = run.catch(() => {});
    return run;
  }

  /** Claim the lock, waiting up to timeoutMs. */
  async acquire() {
    if (this.acquiring || this.gate || this.token !== undefined) {
      throw new LedgerLockError('lock instance already acquiring or holding a writer lock');
    }
    this.acquiring = true;
    const deadline = this.now() + this.timeoutMs;
    const wallDeadline = Date.now() + this.timeoutMs;
    try {
      for (;;) {
        if (await this.tryAcquireOnce(deadline)) return this.release.bind(this, this.token);
        if (this.now() >= deadline || Date.now() >= wallDeadline) {
          const holder = await this.readHolder(deadline);
          throw new LedgerLockError('memory repository is locked by another writer', { holder, waitedMs: this.timeoutMs });
        }
        await sleep(this.pollMs);
      }
    } finally { this.acquiring = false; }
  }

  async tryAcquireOnce(deadline = this.now() + this.timeoutMs) {
    if (this.gate || this.token !== undefined) return false;
    const gate = this.openGate();
    if (!gate) return false;
    let keepGate = false;
    try {
      const token = randomUUID();
      for (;;) {
        try {
          await this.retryFs('acquire.mkdir', () => this.fsOps.mkdir(this.path), deadline);
          break;
        } catch (error) {
          if (error?.code !== 'EEXIST') throw error;
        }
        const holder = await this.readHolder(deadline);
        // Use the base implementation: subclasses may not relax recovery.
        if (!(await RepoLock.prototype.isStale.call(this, holder))) return false;
        const aside = `${this.path}.stale-${randomUUID()}`;
        try {
          await this.retryFs('reclaim.rename', () => this.fsOps.rename(this.path, aside), deadline);
        } catch (error) {
          if (error?.code === 'ENOENT' || error?.code === 'EEXIST') return false;
          throw error;
        }
        const moved = await this.readHolderAt(aside, deadline);
        if (moved?.token !== holder.token || !(await RepoLock.prototype.isStale.call(this, moved))) {
          // Unexpected non-protocol mutation. Never publish under uncertain ownership.
          throw new LedgerLockError('lock generation changed during reclaim', { phase: 'reclaim.verify' });
        }
        await this.retryFs('reclaim.remove', () => this.fsOps.rm(aside, { recursive: true, force: true }), deadline);
      }
      const acquiredAt = this.now();
      const payload = { token, pid: process.pid, host: hostname(), acquired_at: acquiredAt, expires_at: acquiredAt + this.ttlMs };
      try {
        await this.retryFs('acquire.owner-write', () => this.fsOps.writeFile(this.ownerPath, JSON.stringify(payload)), deadline);
      } catch (error) {
        try { await this.retryFs('acquire.cleanup', () => this.fsOps.rm(this.path, { recursive: true, force: true }), deadline); }
        catch (cleanupError) { throw new LedgerLockError('failed to clean up an incomplete lock directory', { phase: 'acquire.cleanup', code: cleanupError?.code, originalCode: error?.code }); }
        throw error;
      }
      this.token = token;
      this.gate = gate;
      keepGate = true;
      return true;
    } finally { if (!keepGate) this.closeGate(gate); }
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

  async isStaleAt(dir, holder) { return RepoLock.prototype.isStale.call(this, holder); }

  async isOwnedByMe() {
    const token = this.token;
    const gate = this.gate;
    const holder = await this.readHolder();
    return !!gate && this.gate === gate && token !== undefined && this.token === token && holder?.token === token;
  }

  /**
   * Mark a Git mutation before any subprocess starts, and clear the mark only
   * when the operation settles. A parent that dies mid-command leaves an
   * unresolved writer: fail closed rather than inferring child exit from TTL.
   */
  async withGitMutation(operation) {
    const token = this.token;
    const mark = pending => this.serializeLifecycle(async () => {
      const deadline = this.now() + this.timeoutMs;
      const holder = await this.readHolder(deadline);
      if (!this.gate || !token || this.token !== token || holder?.token !== token ||
          (pending ? holder.git_mutation_pending !== undefined : holder.git_mutation_pending !== true)) {
        throw new LedgerLockError('Git mutation cannot change an unverified lock', { phase: 'git-mutation.marker' });
      }
      const next = { ...holder };
      if (pending) next.git_mutation_pending = true;
      else delete next.git_mutation_pending;
      await this.retryFs('git-mutation.marker', () => this.atomicWriteFn(this.ownerPath, JSON.stringify(next), {
        createParent: false,
        beforePublish: async () => {
          if (!(await this.isOwnedByMe())) {
            throw new LedgerLockError('lock ownership lost before Git mutation marker', { phase: 'git-mutation.marker' });
          }
        },
      }), deadline);
    });
    await mark(true);
    try { return await operation(); }
    finally { await mark(false); }
  }

  /** Refresh the diagnostic lease; exclusivity is held by the gate. */
  async heartbeat() {
    const token = this.token;
    return this.serializeLifecycle(async () => {
      const deadline = this.now() + this.timeoutMs;
      const holder = await this.readHolder(deadline);
      if (!this.gate || !token || this.token !== token || holder?.token !== token) throw new LedgerLockError('lock ownership lost while writing', { holder });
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
    });
  }

  async release(token = this.token) {
    return this.serializeLifecycle(async () => {
      if (token === undefined || token !== this.token || !this.gate) return;
      const deadline = this.now() + this.timeoutMs;
      const holder = await this.readHolder(deadline);
      if (holder?.token !== token) throw new LedgerLockError('lock ownership lost before release', { holder });
      if (holder.git_mutation_pending !== undefined) {
        throw new LedgerLockError('cannot release a lock with an unresolved Git mutation', { phase: 'release.git-mutation' });
      }
      // No upgraded writer can acquire the directory until closeGate returns.
      // If removal fails, retain the gate and token so a retry is safe.
      await this.retryFs('release.remove', () => this.fsOps.rm(this.path, { recursive: true, force: true }), deadline);
      this.closeGate(this.gate);
      this.gate = undefined;
      this.token = undefined;
    });
  }

  async isHeld() { return this.dirExists(); }
}
