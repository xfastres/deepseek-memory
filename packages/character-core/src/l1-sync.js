import { canonical, memoryId, requireThat, timestamp } from './rules.js';

const schema = 'character/l1-sync@1';
const statuses = ['synced', 'lagging', 'unverifiable'];
const ops = ['RETRACT', 'UPDATE', 'SUPERSEDE', 'MERGE', 'UNDO', 'PRIVATIZE'];
const commit = value => typeof value === 'string' && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(value);
export const emptyL1 = () => ({ schema, last_l1_head: null, verified_at: new Date(0).toISOString(),
  sync_status: 'unverifiable', invalidations: [] });

function applyRecord(active, record, seen) {
  const { l1_change_id: id, op, affected_memory_ids: ids, undo_change_id: undo, commit_sha: sha } = record;
  requireThat(typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) && !seen.has(id) &&
    commit(sha) && ops.includes(op) && Array.isArray(ids) && ids.length &&
    new Set(ids).size === ids.length && ids.every(memoryId), 'invalid L1 change');
  requireThat(Object.keys(record).every(key =>
    ['l1_change_id', 'op', 'affected_memory_ids', 'commit_sha', 'undo_change_id'].includes(key)), 'unknown L1 change field');
  if (op === 'UNDO') {
    const root = active.get(undo);
    requireThat(root && ids.every(id => root.affected_memory_ids.includes(id)), 'unknown or mismatched L1 UNDO root');
    const remaining = root.affected_memory_ids.filter(id => !ids.includes(id));
    if (remaining.length) active.set(undo, { ...root, affected_memory_ids: remaining });
    else active.delete(undo);
  } else {
    requireThat(undo === undefined, 'unexpected L1 undo target');
    active.set(id, record);
  }
  seen.add(id);
}

export function activeL1Invalidations(state) {
  requireThat(state?.schema === schema && (state.last_l1_head === null || commit(state.last_l1_head)) &&
    statuses.includes(state.sync_status) && timestamp(state.verified_at) &&
    Array.isArray(state.invalidations), 'invalid L1 state');
  const active = new Map(), seen = new Set();
  for (const record of state.invalidations) applyRecord(active, record, seen);
  return active;
}

export function l1Index(state) {
  const active = activeL1Invalidations(state), index = new Map();
  for (const record of active.values()) {
    for (const id of record.affected_memory_ids) {
      if (!index.has(id)) index.set(id, []);
      index.get(id).push(record);
    }
  }
  return index;
}

// The trusted host must supply the complete, ordered changes/ range and observed HEAD.
export function reconcileL1(old, { from_head, head, l1_sync_status, changes }, now) {
  requireThat(statuses.includes(l1_sync_status) && timestamp(now), 'invalid L1 status');
  if (l1_sync_status !== 'synced') return { ...old, sync_status: l1_sync_status, verified_at: now };
  requireThat(from_head === old.last_l1_head && commit(head) && Array.isArray(changes), 'discontinuous L1 watermarks');
  requireThat(head !== from_head || changes.length === 0, 'L1 changes without HEAD movement');
  const invalidations = [...old.invalidations];
  const known = new Map(invalidations.map(item => [item.l1_change_id, item]));
  for (const record of changes) {
    const existing = known.get(record?.l1_change_id);
    if (existing) requireThat(canonical(existing) === canonical(record), 'conflicting L1 change');
    else {
      invalidations.push(record);
      known.set(record?.l1_change_id, record);
    }
  }
  const next = { schema, last_l1_head: head, verified_at: now, sync_status: 'synced', invalidations };
  l1Index(next);
  return next;
}
