// Minimal git transport: spawn `git` without a shell, bounded output, no network.
// The repository is the content authority; this module is the only writer of it.

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, access, rm } from 'node:fs/promises';
import { join } from 'node:path';

export class LedgerConflictError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'LedgerConflictError';
    this.code = details?.code;
    this.details = details;
  }
}

export function recordIdFromPath(path, commit) {
  const match = /^records\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})\.json$/u.exec(path);
  if (!match) throw new LedgerConflictError('commit contains invalid record path', { commit, path });
  return match[1];
}

export class GitError extends Error {
  constructor(message, { args, exitCode, stderr } = {}) {
    super(message);
    this.name = 'GitError';
    this.args = args;
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}

export class GitRepo {
  /**
   * @param {string} root absolute repository directory
   * @param {{ command?: string, timeoutMs?: number, identity?: { name: string, email: string } }} [options]
   */
  constructor(root, options = {}) {
    this.root = root;
    this.command = options.command ?? 'git';
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.identity = options.identity ?? { name: 'dsh-memory-ledger', email: 'ledger@dsh.local' };
  }

  async run(args, { signal, input, indexFile } = {}) {
    signal?.throwIfAborted();
    const env = {
      ...process.env,
      ...(indexFile ? { GIT_INDEX_FILE: indexFile } : {}),
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: this.identity.name,
      GIT_AUTHOR_EMAIL: this.identity.email,
      GIT_COMMITTER_NAME: this.identity.name,
      GIT_COMMITTER_EMAIL: this.identity.email,
      // Personal memory never leaves the machine through this module.
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'core.autocrlf',
      GIT_CONFIG_VALUE_0: 'false',
    };
    return new Promise((resolve, reject) => {
      const child = spawn(this.command, args, { cwd: this.root, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      let stdout = '';
      let stderr = '';
      let childError;
      const timer = setTimeout(() => child.kill(), this.timeoutMs);
      const onAbort = () => child.kill();
      signal?.addEventListener('abort', onAbort, { once: true });
      child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
      child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
      child.on('error', (error) => {
        // A post-spawn error (for example, a failed kill) does not prove exit.
        // Do not let the caller clear its writer fence until close is observed.
        childError = error;
        if (child.pid !== undefined) return;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        reject(new GitError(`git failed to launch: ${error.message}`, { args }));
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        // Windows keeps the child's handles referenced after it exits, which
        // holds the Host process's event loop open for every git call it ever
        // made. The child is done here, so release the pipes and the handle.
        try {
          child.stdin?.destroy();
          child.stdout?.destroy();
          child.stderr?.destroy();
          child.unref();
        } catch {
          // A handle already gone cannot hold anything open.
        }
        if (childError) reject(new GitError(`git ${args[0]} child-process error: ${childError.message}`, { args, exitCode: code, stderr }));
        else if (code !== 0) reject(new GitError(`git ${args[0]} exited ${code}: ${stderr.trim()}`, { args, exitCode: code, stderr }));
        else resolve(stdout);
      });
      if (input !== undefined) child.stdin.end(input);
      else child.stdin.end();
    });
  }

  async isRepo() {
    try {
      await access(join(this.root, '.git'));
      return true;
    } catch {
      return false;
    }
  }

  async init() {
    await mkdir(this.root, { recursive: true });
    if (await this.isRepo()) return;
    await this.run(['init', '-q', '-b', 'main']);
    await this.run(['config', 'user.name', this.identity.name]);
    await this.run(['config', 'user.email', this.identity.email]);
  }

  async head() {
    if (!(await this.isRepo())) return null;
    try {
      return (await this.run(['rev-parse', '--verify', 'HEAD'])).trim();
    } catch (error) {
      if (error instanceof GitError && /Needed a single revision|unknown revision|ambiguous argument/u.test(error.stderr ?? '')) return null;
      throw error;
    }
  }

  async isClean() {
    return (await this.statusPorcelain()) === '';
  }

  /** Raw porcelain status lines: untracked AND modified both count as not-clean. */
  async statusPorcelain() {
    return (await this.run(['status', '--porcelain'])).trim();
  }

  /** Stage exactly the given relative paths and commit. Returns the real commit hash. */
  async commitPaths(paths, message, { signal, expectedHead, files, beforeSync } = {}) {
    if (files) {
      const indexFile = join(this.root, '.git', 'ledger-index-' + randomUUID());
      const run = (args, input) => this.run(args, { signal, indexFile, input });
      try {
        if (expectedHead) await run(['read-tree', expectedHead]);
        for (const [path, content] of files) {
          const blob = (await run(['hash-object', '-w', '--stdin'], content)).trim();
          await run(['update-index', '--add', '--cacheinfo', '100644,' + blob + ',' + path]);
        }
        const tree = (await run(['write-tree'])).trim();
        const parents = expectedHead ? ['-p', expectedHead] : [];
        const commit = (await run(['commit-tree', tree, ...parents, '-F', '-'], message)).trim();
        let ref;
        try {
          ref = (await this.run(['symbolic-ref', '-q', 'HEAD'], { signal })).trim();
        } catch (error) {
          if (!(error instanceof GitError) || error.exitCode !== 1) throw error;
          ref = 'HEAD'; // detached HEAD
        }
        await this.run(['update-ref', ref, commit, expectedHead ?? '0'.repeat(commit.length)], { signal });
        if (!beforeSync || await beforeSync()) await this.syncPaths(paths);
        return commit;
      } finally {
        await rm(indexFile, { force: true });
      }
    }
    await this.run(['add', '--', ...paths], { signal });
    await this.run(['commit', '-q', '--only', '--no-verify', '--allow-empty-message', '-F', '-', '--', ...paths], { signal, input: message });
    return (await this.run(['rev-parse', 'HEAD'], { signal })).trim();
  }

  // Checkout from a tree updates the named paths in both the index and worktree.
  syncPaths(paths) {
    return this.run(['checkout', '-q', 'HEAD', '--', ...paths]);
  }

  /** Discard any staged or unstaged change to the given paths (used after a failed commit). */
  async restorePaths(paths) {
    const head = await this.head();
    if (head === null) {
      await this.run(['rm', '-q', '-f', '--cached', '--ignore-unmatch', '--', ...paths]);
      return;
    }
    await this.run(['reset', '-q', 'HEAD', '--', ...paths]);
    // A checkout mixing tracked and newly created paths fails as a whole.
    const tracked = (await this.run(['ls-files', '--', ...paths])).trim().split('\n').filter(Boolean);
    if (tracked.length) await this.run(['checkout', '-q', '--', ...tracked]);
    await this.run(['clean', '-q', '-f', '--', ...paths]);
  }

  async show(commit, path) {
    return this.run(['show', `${commit}:${path}`]);
  }

  /** The committed blob at `commit` for `path`, or undefined when that path is absent there. */
  async showOrUndefined(commit, path) {
    try {
      return await this.show(commit, path);
    } catch (error) {
      if (error instanceof GitError && /does not exist|exists on disk, but not in|invalid object name|unknown revision/u.test(error.stderr ?? '')) return undefined;
      throw error;
    }
  }

  /** Paths recorded in the tree of one commit, optionally limited to a prefix. */
  async lsTree(commit, prefix = '') {
    const args = ['ls-tree', '-r', '-z', '--name-only', commit];
    if (prefix !== '') args.push('--', prefix);
    const out = await this.run(args);
    return out.split('\0').filter(Boolean);
  }

  /** The commit that last changed `path`, or undefined when no commit touched it. */
  async lastCommitFor(path) {
    const out = (await this.run(['log', '-1', '--format=%H', '--', path])).trim();
    return out === '' ? undefined : out;
  }

  async addedChanges(revision, path = 'changes/') {
    const out = await this.run(['log', '--full-history', '-c', '--topo-order', '--reverse', '--format=%H%x1f%cI', '-z', '--name-only', '--no-renames',
      '--diff-filter=A', revision, '--', path]);
    const added = [];
    let commit, time;
    for (const field of out.split('\0')) {
      const line = field.replace(/^\n/u, '');
      if (/^[0-9a-f]+\x1f/u.test(line)) [commit, time] = line.split('\x1f');
      else if (line.startsWith('changes/') && line.endsWith('.json')) added.push({ commit, time, path: line });
    }
    return added;
  }

  async recordIdsChangedIn(commit) {
    const out = await this.run(['diff-tree', '--no-commit-id', '--name-only', '--no-renames', '-r', '--root', '-z', commit, '--', 'records/']);
    return out.split('\0').filter(Boolean).map(path => recordIdFromPath(path, commit));
  }

  async isAncestor(commit, head) {
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(commit)) return false;
    try {
      await this.run(['merge-base', '--is-ancestor', commit, head]);
      return true;
    } catch (error) {
      if (error instanceof GitError && [1, 128].includes(error.exitCode)) return false;
      throw error;
    }
  }

  async commitExists(commit) {
    try {
      await this.run(['cat-file', '-e', `${commit}^{commit}`]);
      return true;
    } catch {
      return false;
    }
  }

  /** Commits touching a path, newest first: [{ hash, time, subject }]. */
  async log(path) {
    const out = await this.run(['log', '--format=%H%x1f%cI%x1f%s', '--', path]);
    return out.split('\n').filter(Boolean).map((line) => {
      const [hash, time, subject] = line.split('\x1f');
      return { hash, time, subject };
    });
  }

  async lsFiles(prefix) {
    const out = await this.run(['ls-files', '--', prefix]);
    return out.split('\n').filter(Boolean);
  }
}
