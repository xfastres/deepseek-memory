import { EngineError } from './errors.js';

const utcDay = date => date.toISOString().slice(0, 10);
const countedTypes = new Set(['ADD', 'UPDATE', 'SUPERSEDE', 'MERGE']);

export class ExtractionQuota {
  #day;
  #committed = 0;
  #privateAdmissions = {};
  #limit;

  constructor(limit = 10) {
    if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError('The daily quota must be a non-negative integer.');
    this.#limit = limit;
  }

  async reconcile(ledger, head, date, receipts) {
    const day = utcDay(date);
    let count = 0;
    for (const receipt of (receipts ?? await ledger.receiptsAt(head)).values()) {
      if (!countedTypes.has(receipt.change_type) || receipt.committed_at?.slice(0, 10) !== day) continue;
      const change = await ledger.getChange(receipt.change_id, { commit: receipt.commit });
      if (change?.owner_id === ledger.ownerId && change.authorization?.kind === 'auto-policy') count += 1;
    }
    this.#day = day;
    this.#committed = count;
  }

  async refresh(ledger, head, date) {
    if (this.#day !== utcDay(date)) await this.reconcile(ledger, head, date);
  }

  check() {
    if (this.#committed + (this.#privateAdmissions[this.#day] ?? 0) >= this.#limit) throw new EngineError('QUOTA_EXCEEDED');
  }

  consume(committedAt) {
    if (this.#day === committedAt.slice(0, 10)) this.#committed += 1;
  }

  privateAdmissions(admit = false) {
    const counts = { ...this.#privateAdmissions };
    if (admit) counts[this.#day] = (counts[this.#day] ?? 0) + 1;
    return counts;
  }

  loadPrivateAdmissions(counts) {
    if (!counts || Object.getPrototypeOf(counts) !== Object.prototype
        || Object.entries(counts).some(([day, count]) => !/^\d{4}-\d{2}-\d{2}$/u.test(day)
          || !Number.isSafeInteger(count) || count < 0)) throw new EngineError('LEDGER_ERROR');
    this.#privateAdmissions = { ...counts };
  }
}
