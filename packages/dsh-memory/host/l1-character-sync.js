/**
 * Read-only L1 Git Ledger -> S3 CharacterCore synchronization.
 *
 * Guarantees:
 * - Strictly read-only against the L1 Git repository; never mutates L1.
 * - Maps ADD, UPDATE, SUPERSEDE, MERGE, RETRACT, PRIVATIZE (sensitivity escalation
 *   to `private`), UNDO (both undo-of-invalidation and undo-of-ADD), and version changes.
 * - Never treats a failed, missing, diverged, or corrupted L1 repository as empty
 *   or synced: degrades S3 to `unverifiable` (fail-closed).
 */

import { GitRepo } from '../../provider-git-ledger/src/git.js';
import { memoryId as isValidCharacterMemoryId } from '../../character-core/src/rules.js';

const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

function uniqueIds(list) {
  return [...new Set((Array.isArray(list) ? list : []).filter(id => typeof id === 'string' && id.length > 0))];
}

function assertValidIds(ids, context) {
  if (!ids.length || !ids.every(isValidCharacterMemoryId)) {
    throw new Error(`unverifiable L1 memory IDs during ${context}`);
  }
  return ids;
}

async function readRecordAt(git, commit, memoryId) {
  if (!commit || !memoryId) return null;
  const raw = await git.showOrUndefined(commit, `records/${memoryId}.json`);
  if (raw === undefined) return null;
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object') throw new Error(`corrupt L1 record ${memoryId} at ${commit}`);
  return parsed;
}

async function readParentCommit(git, commit) {
  const out = (await git.run(['show', '-s', '--format=%P', commit])).trim();
  const parents = out.split(/\s+/u).filter(Boolean);
  if (parents.length > 1) throw new Error(`ambiguous multi-parent L1 commit ${commit}`);
  return parents[0] ?? null;
}

function trackActiveInvalidation(active, record) {
  if (record.op === 'UNDO') {
    const root = active.get(record.undo_change_id);
    if (!root) throw new Error(`L1 UNDO root ${record.undo_change_id} is not active`);
    const remaining = root.affected_memory_ids.filter(id => !record.affected_memory_ids.includes(id));
    if (remaining.length) active.set(record.undo_change_id, { ...root, affected_memory_ids: remaining });
    else active.delete(record.undo_change_id);
    return;
  }
  active.set(record.l1_change_id, record);
}

/**
 * Synchronize committed L1 Git ledger changes into S3 CharacterCore.
 *
 * @param {{
 *   characterCore: import('../../character-core/src/index.js').CharacterCore,
 *   ledgerRoot: string,
 *   gitCommand?: string,
 *   now?: () => Date,
 *   verifiedAt?: string,
 * }} options
 */
export async function syncL1ToCharacter({
  characterCore,
  ledgerRoot,
  gitCommand,
  now = () => new Date(),
  verifiedAt,
}) {
  const stamp = verifiedAt ?? now().toISOString();
  const markUnverifiable = async (reason, error = null) => {
    try {
      await characterCore.reconcileL1({ l1_sync_status: 'unverifiable' }, stamp);
    } catch {
      // S3 itself remains fail-closed if unverifiable write fails.
    }
    return {
      ok: false,
      status: 'unverifiable',
      head: null,
      changed: false,
      applied: 0,
      reason,
      error: error ? String(error?.message ?? error) : null,
    };
  };

  if (!characterCore || typeof ledgerRoot !== 'string' || ledgerRoot.trim() === '') {
    return markUnverifiable('missing-l1-source');
  }

  let currentSync;
  try {
    currentSync = await characterCore.l1SyncState();
  } catch (error) {
    return markUnverifiable('s3-l1-state-unreadable', error);
  }

  const fromHead = currentSync.last_l1_head;
  const git = new GitRepo(ledgerRoot, gitCommand ? { command: gitCommand } : undefined);

  let head;
  try {
    if (!(await git.isRepo())) {
      return markUnverifiable('l1-repo-not-initialized');
    }
    head = await git.head();
  } catch (error) {
    return markUnverifiable('l1-git-head-failed', error);
  }

  if (head === null || !COMMIT_RE.test(head)) {
    return markUnverifiable('l1-head-absent');
  }

  if (fromHead === head && currentSync.sync_status === 'synced') {
    return {
      ok: true,
      status: 'synced',
      head,
      changed: false,
      applied: 0,
      reason: null,
      error: null,
    };
  }

  try {
    if (fromHead !== null && fromHead !== head) {
      const ancestor = await git.isAncestor(fromHead, head);
      if (!ancestor) {
        return markUnverifiable('l1-history-diverged');
      }
    }

    const revisionRange = fromHead === null ? head : `${fromHead}..${head}`;
    const entries = fromHead === head ? [] : await git.addedChanges(revisionRange, 'changes/');
    const active = new Map(
      (currentSync.active_invalidations ?? []).map(item => [item.l1_change_id, structuredClone(item)]),
    );
    const changes = [];
    const pushRecord = record => {
      trackActiveInvalidation(active, record);
      changes.push(record);
    };

    for (const entry of entries) {
      if (!COMMIT_RE.test(entry.commit)) throw new Error(`invalid commit sha ${entry.commit}`);
      const rawChange = await git.show(entry.commit, entry.path);
      const change = JSON.parse(rawChange);
      if (!change || typeof change !== 'object' || typeof change.change_id !== 'string' || typeof change.change_type !== 'string') {
        throw new Error(`malformed L1 change file ${entry.path} at ${entry.commit}`);
      }
      const changeId = change.change_id;
      const changeType = change.change_type;
      const allAffected = uniqueIds(
        Array.isArray(change.affected_memory_ids) && change.affected_memory_ids.length
          ? change.affected_memory_ids
          : [change.target_memory_id, change.result_memory_id],
      );

      if (changeType === 'ADD') {
        // Brand-new L1 memory: advances HEAD without invalidating prior references.
        continue;
      }

      if (changeType === 'RETRACT') {
        const ids = assertValidIds(
          uniqueIds(change.target_memory_id ? [change.target_memory_id] : allAffected),
          'RETRACT',
        );
        pushRecord({
          l1_change_id: changeId,
          op: 'RETRACT',
          affected_memory_ids: ids,
          commit_sha: entry.commit,
        });
        continue;
      }

      if (changeType === 'UPDATE') {
        const ids = assertValidIds(
          uniqueIds(change.target_memory_id ? [change.target_memory_id] : allAffected),
          'UPDATE',
        );
        const parent = await readParentCommit(git, entry.commit);
        let escalatedToPrivate = false;
        for (const id of ids) {
          const after = await readRecordAt(git, entry.commit, id);
          const before = parent ? await readRecordAt(git, parent, id) : null;
          if (after?.sensitivity === 'private' && before?.sensitivity !== 'private') {
            escalatedToPrivate = true;
          }
        }
        pushRecord({
          l1_change_id: changeId,
          op: escalatedToPrivate ? 'PRIVATIZE' : 'UPDATE',
          affected_memory_ids: ids,
          commit_sha: entry.commit,
        });
        continue;
      }

      if (changeType === 'SUPERSEDE') {
        // Invalidate the superseded target memory, not the newly created replacement ID.
        const targetId = change.target_memory_id;
        const ids = assertValidIds(uniqueIds(targetId ? [targetId] : allAffected), 'SUPERSEDE');
        pushRecord({
          l1_change_id: changeId,
          op: 'SUPERSEDE',
          affected_memory_ids: ids,
          commit_sha: entry.commit,
        });
        continue;
      }

      if (changeType === 'MERGE') {
        // Invalidate the merged-away source memories, not the newly created merged record.
        const sources = uniqueIds(
          Array.isArray(change.target_memory_ids) && change.target_memory_ids.length
            ? change.target_memory_ids
            : allAffected.filter(id => id !== change.result_memory_id),
        );
        const ids = assertValidIds(sources, 'MERGE');
        pushRecord({
          l1_change_id: changeId,
          op: 'MERGE',
          affected_memory_ids: ids,
          commit_sha: entry.commit,
        });
        continue;
      }

      if (changeType === 'UNDO') {
        const revertsId = change.reverts_change_id;
        if (typeof revertsId !== 'string' || !revertsId) {
          throw new Error(`L1 UNDO ${changeId} missing reverts_change_id`);
        }
        const activeRoot = active.get(revertsId);
        if (activeRoot) {
          const restoredIds = activeRoot.affected_memory_ids.filter(id => allAffected.includes(id));
          if (!restoredIds.length) {
            throw new Error(`L1 UNDO ${changeId} affected IDs do not match root ${revertsId}`);
          }
          pushRecord({
            l1_change_id: changeId,
            op: 'UNDO',
            undo_change_id: revertsId,
            affected_memory_ids: assertValidIds(restoredIds, 'UNDO'),
            commit_sha: entry.commit,
          });
          // Undoing SUPERSEDE or MERGE also retracts the replacement memory created by that change.
          const retractedCreated = [];
          for (const id of allAffected) {
            if (restoredIds.includes(id)) continue;
            const after = await readRecordAt(git, entry.commit, id);
            if (after?.status === 'retracted') retractedCreated.push(id);
          }
          if (retractedCreated.length > 0) {
            pushRecord({
              l1_change_id: `${changeId}_retract`,
              op: 'RETRACT',
              affected_memory_ids: assertValidIds(retractedCreated, 'UNDO-retract-created'),
              commit_sha: entry.commit,
            });
          }
          continue;
        }

        // UNDO of an ADD commit retracts the added memory (no prior invalidation existed).
        const retractedByUndo = [];
        for (const id of allAffected) {
          const after = await readRecordAt(git, entry.commit, id);
          if (after?.status === 'retracted') retractedByUndo.push(id);
        }
        if (retractedByUndo.length > 0) {
          pushRecord({
            l1_change_id: changeId,
            op: 'RETRACT',
            affected_memory_ids: assertValidIds(retractedByUndo, 'UNDO-of-ADD'),
            commit_sha: entry.commit,
          });
          continue;
        }

        throw new Error(`L1 UNDO ${changeId} references unknown or non-active change ${revertsId}`);
      }

      throw new Error(`unsupported L1 change_type: ${changeType}`);
    }

    const result = await characterCore.reconcileL1({
      from_head: fromHead,
      head,
      l1_sync_status: 'synced',
      changes,
    }, stamp);

    return {
      ok: true,
      status: result.l1_sync_status,
      head: result.l1_watermark,
      changed: fromHead !== head || changes.length > 0,
      applied: changes.length,
      reason: null,
      error: null,
    };
  } catch (error) {
    return markUnverifiable('l1-reconcile-failed', error);
  }
}
