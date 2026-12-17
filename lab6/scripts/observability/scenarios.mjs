import { writeFile, mkdir } from 'node:fs/promises';
import { createIdentity, request } from '../../tests/security/fixtures.mjs';
import { traffic } from './traffic.mjs';
import { compose, docker, alert, query, until } from './support.mjs';

const selection = process.argv[2] || 'all';
if (!['all', 'node-down', 'latency', 'lag'].includes(selection)) throw new Error('Choose all, node-down, latency or lag');
const evidence = [];
async function down() {
  await alert('BudgetFlowNodeDown', false);
  const checkJira = process.argv.includes('--local-jira');
  const before = checkJira ? await fetch('http://localhost:8494/issues').then(r => r.json()) : [];
  const id = compose('ps', '-q', 'transaction-service').split(/\r?\n/)[0];
  if (!id) throw new Error('No transaction instance found');
  try {
    docker('stop', id);
    await alert('BudgetFlowNodeDown', true);
    if (checkJira) {
      const issues = await until(() => fetch('http://localhost:8494/issues').then(r => r.json()), rows => rows.some(row =>
        !before.some(old => old.key === row.key) && row.fields.summary.includes('BudgetFlowNodeDown: transaction-service')));
      evidence.push({ scenario: 'Prometheus-Alertmanager-n8n-local-Jira', tickets: issues.filter(row => !before.some(old => old.key === row.key)).map(row => row.key) });
    }
    const targets = await fetch('http://localhost:8490/api/v1/targets').then(r => r.json());
    evidence.push({ scenario: 'node-down', targets: targets.data.activeTargets.filter(t => t.labels.service === 'transaction-service').map(t => ({ instance: t.labels.instance, health: t.health })) });
  } finally { docker('start', id); }
  await until(() => query('sum(up{service="transaction-service"})'), rows => Number(rows[0]?.value[1]) === 3);
  await alert('BudgetFlowNodeDown', false);
}
async function latency() {
  const previous = process.env.OBSERVABILITY_DEMO_ENABLED;
  try {
    process.env.OBSERVABILITY_DEMO_ENABLED = 'true';
    compose('up', '-d', '--no-deps', '--scale', 'transaction-service=3', '--wait', 'transaction-service');
    const work = traffic({ seconds: 65, delayMs: 800 });
    const result = await Promise.all([work, alert('BudgetFlowHighP99Latency', true)]);
    evidence.push({ scenario: 'latency', instances: [...result[0]], firing: result[1] });
  } finally {
    if (previous === undefined) delete process.env.OBSERVABILITY_DEMO_ENABLED;
    else process.env.OBSERVABILITY_DEMO_ENABLED = previous;
    compose('up', '-d', '--no-deps', '--scale', 'transaction-service=3', '--wait', 'transaction-service');
  }
  await traffic({ seconds: 65 });
  await alert('BudgetFlowHighP99Latency', false);
}
async function lag() {
  const identity = await createIdentity({ name: 'Lab6 lag' });
  const created = await request(identity, 'POST', '/api/transactions', { userId: identity.userId, type: 'expense', amount: '1.00', currency: 'UAH', categoryId: 'food', date: '2026-10-22' });
  if (created.status !== 201) throw new Error(`Create failed: ${created.status}`);
  const transaction = await created.json();
  await until(() => query('budgetflow_analytics_projection_lag_seconds'), rows => Number(rows[0]?.value[1]) === 0);
  try {
    compose('stop', 'analytics-service');
    const response = await request(identity, 'PATCH', `/api/transactions/${transaction.id}`, { amount: '2.00' });
    if (response.status !== 200) throw new Error(`Patch failed: ${response.status}`);
    await alert('BudgetFlowAnalyticsProjectionLag', true);
    evidence.push({ scenario: 'lag', transactionId: transaction.id, metric: await query('budgetflow_analytics_projection_lag_seconds') });
  } finally { compose('start', 'analytics-service'); }
  await until(() => query('budgetflow_analytics_projection_lag_seconds'), rows => Number(rows[0]?.value[1]) === 0);
  await alert('BudgetFlowAnalyticsProjectionLag', false);
  await alert('BudgetFlowNodeDown', false);
}
try {
  if (selection === 'all' || selection === 'node-down') await down();
  if (selection === 'all' || selection === 'latency') await latency();
  if (selection === 'all' || selection === 'lag') await lag();
} finally {
  await mkdir(new URL('../../.runtime/', import.meta.url), { recursive: true });
  await writeFile(new URL('../../.runtime/alerts-evidence.json', import.meta.url), JSON.stringify(evidence, null, 2));
}
