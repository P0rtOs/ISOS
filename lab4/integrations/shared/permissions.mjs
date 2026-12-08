import { randomUUID, timingSafeEqual } from 'node:crypto';
import { financialSchema, userIdSchema } from './schemas.mjs';
import { IntegrationError } from './errors.mjs';

/** Canonical, exact consent: normalizes 250 and 250.00 before comparing. */
function canonical(transaction) {
  const value = financialSchema.parse(transaction);
  const [whole, fraction = ''] = value.amount.split('.');
  return JSON.stringify({ ...value, amount: `${whole}.${fraction.padEnd(2, '0')}` });
}

/** One-use, short-lived grants created by an authenticated operator, never by an LLM tool. */
export class ApprovalStore {
  #grants = new Map();
  constructor({ ttlMs = 300000, now = () => Date.now() } = {}) { this.ttlMs = ttlMs; this.now = now; }

  issue(actorUserId, transaction) {
    assertOwner(actorUserId, transaction.userId);
    for (const [id, grant] of this.#grants) if (grant.expiresAt < this.now()) this.#grants.delete(id);
    if (this.#grants.size >= 1000) throw new IntegrationError('APPROVAL_LIMIT', 'Too many outstanding approvals', 429);
    const approvalId = randomUUID();
    this.#grants.set(approvalId, { actorUserId, canonical: canonical(transaction), expiresAt: this.now() + this.ttlMs, used: false, transaction });
    return { approvalId, expiresInSeconds: this.ttlMs / 1000, transaction };
  }

  inspect(approvalId, actorUserId) {
    const grant = this.#grants.get(approvalId);
    if (!grant || grant.actorUserId !== actorUserId || grant.used || grant.expiresAt < this.now()) {
      throw new IntegrationError('APPROVAL_REQUIRED', 'A matching unused operator approval is required', 403);
    }
    return grant;
  }

  consume(approvalId, actorUserId, transaction) {
    const grant = this.inspect(approvalId, actorUserId);
    if (grant.canonical !== canonical(transaction)) throw new IntegrationError('APPROVAL_MISMATCH', 'Transaction differs from the approved fields', 403);
    // Reserve before the HTTP call: retries cannot accidentally write a second expense.
    grant.used = true;
  }
}

export function assertOwner(actorUserId, requestedUserId) {
  if (!userIdSchema.safeParse(actorUserId).success || actorUserId !== requestedUserId) {
    throw new IntegrationError('FORBIDDEN_USER', 'Access is limited to the selected user', 403);
  }
}

export function tokenMatches(actual, expected) {
  const a = Buffer.from(actual || ''); const b = Buffer.from(expected || '');
  return b.length >= 24 && a.length === b.length && timingSafeEqual(a, b);
}
