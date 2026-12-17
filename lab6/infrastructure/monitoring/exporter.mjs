import express from 'express';
import pg from 'pg';
import { Gauge } from 'prom-client';
import { collectLag } from './lag.mjs';
import { createProjectionMetrics } from './projection-metrics.mjs';

const { registry, known, unknown } = createProjectionMetrics();
const expected = new Gauge({ name: 'budgetflow_expected_instances', help: 'Expected number of discovered application instances', labelNames: ['service'], registers: [registry] });
for (const service of ['user-service', 'transaction-service', 'budget-service', 'analytics-service', 'notification-service']) {
  expected.set({ service }, service === 'transaction-service' ? Number(process.env.EXPECTED_TRANSACTION_INSTANCES || 3) : 1);
}
const options = { host: 'postgres', user: 'budgetflow_monitor', password: process.env.MONITOR_DB_PASSWORD, max: 1,
  connectionTimeoutMillis: 2000, statement_timeout: 3000, options: '-c default_transaction_read_only=on' };
const transactions = new pg.Pool({ ...options, database: 'transactions_db' });
const analytics = new pg.Pool({ ...options, database: 'analytics_db' });
for (const pool of [transactions, analytics]) pool.on('error', () => {});
let collecting;
async function refresh() {
  if (collecting) return collecting;
  collecting = (async () => {
    try { known(await collectLag(transactions, analytics)); }
    catch { unknown(); }
  })().finally(() => { collecting = null; });
  return collecting;
}
const app = express();
app.get('/metrics', async (_req, res) => {
  await refresh();
  res.type(registry.contentType).send(await registry.metrics());
});
app.get('/health', (_req, res) => res.json({ status: 'alive' }));
const server = app.listen(3000, '0.0.0.0');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => {
  server.close();
  await Promise.all([transactions.end(), analytics.end()]);
});
