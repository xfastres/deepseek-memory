import { randomBytes } from 'node:crypto';
import { ID_RE, sha256 } from '../../provider-git-ledger/src/schema.js';

const tuple = (...values) => JSON.stringify(values);
const partitionKey = ({ ownerId, workspaceId = null, sessionId }) => tuple(ownerId, workspaceId, sessionId);

function touch(map, key, value) {
  map.delete(key);
  map.set(key, value);
}

export class HandleStore {
  #sessions = new Map();
  #nonce = randomBytes(9).toString('hex');
  #version = 0;
  #perSession;
  #maxSessions;

  constructor({ maxHandlesPerSession = 512, maxSessions = 64 } = {}) {
    if (![maxHandlesPerSession, maxSessions].every(value => Number.isSafeInteger(value) && value > 0)) {
      throw new RangeError('Handle limits must be positive integers.');
    }
    this.#perSession = maxHandlesPerSession;
    this.#maxSessions = maxSessions;
  }

  register(context, { kind = 'M', memoryId, changeId, visibilityEpoch = 1, scope, location }) {
    if (!['M', 'D', 'H'].includes(kind) || typeof memoryId !== 'string' || !memoryId
        || typeof changeId !== 'string' || !changeId) throw new TypeError('A handle requires an identity and a version.');
    const key = partitionKey(context);
    let session = this.#sessions.get(key);
    if (!session) session = { entries: new Map(), versions: new Map(), identities: new Map(), prefixes: new Map() };
    touch(this.#sessions, key, session);
    if (this.#sessions.size > this.#maxSessions) this.#sessions.delete(this.#sessions.keys().next().value);

    const identity = tuple(kind, memoryId);
    const versionKey = tuple(kind, memoryId, changeId);
    const existing = session.versions.get(versionKey);
    if (existing) {
      touch(session.entries, existing.handle, existing);
      return existing.handle;
    }
    let allocation = session.identities.get(identity);
    if (!allocation) {
      const full = ID_RE.test(memoryId) ? memoryId : sha256(memoryId);
      let length = Math.min(4, full.length);
      let base = kind + '#' + full.slice(-length);
      while (session.prefixes.has(base) && length < full.length) {
        length += 1;
        base = kind + '#' + full.slice(-length);
      }
      for (let salt = 0; session.prefixes.has(base); salt += 1) {
        base = kind + '#' + sha256(tuple(memoryId, salt));
      }
      allocation = { base, count: 0 };
      session.identities.set(identity, allocation);
      session.prefixes.set(base, identity);
    }
    allocation.count += 1;
    const handle = allocation.base + '~' + this.#nonce + '-' + (++this.#version).toString(36);
    const entry = Object.freeze({
      ...(scope === undefined ? {} : { scope }),
      ...(location === undefined ? {} : { location: Object.freeze({ ...location }) }),
      handle, kind, memoryId, changeId, expectedBaseChangeId: changeId, visibilityEpoch,
      ownerId: context.ownerId, workspaceKey: context.workspaceId ?? null, sessionId: context.sessionId,
    });
    session.entries.set(handle, entry);
    session.versions.set(versionKey, entry);
    if (session.entries.size > this.#perSession) {
      const [oldHandle, old] = session.entries.entries().next().value;
      session.entries.delete(oldHandle);
      session.versions.delete(tuple(old.kind, old.memoryId, old.changeId));
      const oldIdentity = tuple(old.kind, old.memoryId);
      const oldAllocation = session.identities.get(oldIdentity);
      oldAllocation.count -= 1;
      if (oldAllocation.count === 0) {
        session.identities.delete(oldIdentity);
        session.prefixes.delete(oldAllocation.base);
      }
    }
    return handle;
  }

  resolve(context, handle) {
    const key = partitionKey(context);
    const session = this.#sessions.get(key);
    const entry = session?.entries.get(handle);
    if (entry) {
      touch(this.#sessions, key, session);
      touch(session.entries, handle, entry);
    }
    return entry;
  }

  clear() {
    this.#sessions.clear();
  }
}
