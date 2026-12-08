import { setTimeout as delay } from 'node:timers/promises';
import { IntegrationError } from './errors.mjs';

/** The single REST adapter used by LLM tools, MCP and both A2A agents. */
export class BudgetFlowClient {
  constructor(config, fetchImpl = fetch) { this.config = config; this.fetch = fetchImpl; }

  async request(method, path, body) {
    const response = await this.fetch(`${this.config.backendUrl}${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(this.config.requestTimeoutMs),
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined
    }).catch(() => { throw new IntegrationError('BACKEND_UNAVAILABLE', 'BudgetFlow did not respond in time', 503); });
    const raw = await response.text();
    if (!response.ok) throw new IntegrationError('BACKEND_HTTP_ERROR', `BudgetFlow returned HTTP ${response.status}`, response.status);
    if (raw.length > 1000000) throw new IntegrationError('BACKEND_RESULT_LIMIT', 'BudgetFlow response is too large', 502);
    try { return JSON.parse(raw); } catch { throw new IntegrationError('BACKEND_INVALID_JSON', 'BudgetFlow returned invalid JSON', 502); }
  }

  getUser(userId) { return this.request('GET', `/api/users/${userId}`); }
  getTransaction(id) { return this.request('GET', `/api/transactions/${id}`); }
  listTransactions(userId, month) { return this.request('GET', `/api/transactions?${new URLSearchParams({ userId, month })}`); }
  getBudget(userId, month) { return this.request('GET', `/api/budgets/${userId}/${month}`); }
  getAnalytics(userId, month) { return this.request('GET', `/api/analytics/summary?${new URLSearchParams({ userId, month })}`); }
  getNotifications(userId, month) { return this.request('GET', `/api/notifications?${new URLSearchParams({ userId, month })}`); }

  getBudgetProjection(id, userId) { return this.request('GET', `/api/budgets/projections/${id}?${new URLSearchParams({ userId })}`); }
  getAnalyticsProjection(id, userId) { return this.request('GET', `/api/analytics/projections/${id}?${new URLSearchParams({ userId })}`); }

  /** Wait for receipts for this exact transaction, even when other writes run concurrently. */
  async createAndObserve(transaction) {
    const { userId } = transaction; const month = transaction.date.slice(0, 7);
    const created = await this.request('POST', '/api/transactions', transaction);
    const deadline = Date.now() + this.config.projectionTimeoutMs;
    while (Date.now() < deadline) {
      try {
        const receipts = await Promise.all([this.getBudgetProjection(created.id, userId), this.getAnalyticsProjection(created.id, userId)]);
        if (receipts.every(receipt => receipt.version >= created.version && !receipt.deleted)) {
          const analytics = await this.getAnalytics(userId, month);
          let budget = null;
          try { budget = await this.getBudget(userId, month); } catch (error) { if (error.status !== 404) throw error; }
          return { transaction: created, projections: { ready: true, budget, analytics, receipts } };
        }
      } catch { /* Preserve the committed write receipt even if a projection service temporarily fails. */ }
      await delay(200);
    }
    // The write succeeded. Do not report a generic failure that invites a duplicate write.
    return { transaction: created, projections: { ready: false, message: 'Saved; projections are still pending. Read them again without creating another transaction.' } };
  }
}
