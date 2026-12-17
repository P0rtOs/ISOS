import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { chromium, createIdentity, uiUrl } from '../../tests/security/fixtures.mjs';
import { compose, query, until } from './support.mjs';
import { traffic } from './traffic.mjs';
import { submitBrowserLogin, browserLoginTimeout } from '../../tests/security/browser-login.mjs';

const identity = await createIdentity({ name: 'Lab6 Trace Editor' });
const instances = await traffic({ seconds: 15, identity });
assert.equal(instances.size, 3);
await until(() => query('up{service="transaction-service"}'), rows => rows.length === 3 && rows.every(row => row.value[1] === '1'));
assert.equal((await fetch('http://localhost:8480/metrics')).status, 404);
const browser = await chromium.launch({ headless: true });
let traceId;
let transactionId;
try {
  const page = await browser.newPage();
  await page.goto(`${uiUrl}/auth/login`, { waitUntil: 'domcontentloaded', timeout: browserLoginTimeout() });
  await submitBrowserLogin(page, identity.username, identity.password);
  await page.locator('#authenticated').waitFor({ state: 'visible', timeout: browserLoginTimeout() });
  const session = await (await page.request.get(`${uiUrl}/session`)).json();
  const response = await page.request.post(`${uiUrl}/api/expense`, { headers: { Origin: uiUrl, 'X-CSRF-Token': session.csrf }, data: {} });
  assert.equal(response.status(), 201);
  traceId = response.headers()['x-trace-id'];
  transactionId = (await response.json()).transaction.id;
  assert.match(traceId, /^[a-f0-9]{32}$/);
} finally { await browser.close(); }
const matching = () => compose('logs', '--no-log-prefix', '--no-color', '--since', '5m', 'demo-ui', 'transaction-service', 'user-service', 'analytics-service').split(/\r?\n/).flatMap(line => {
  try { const row = JSON.parse(line); return row.traceId === traceId ? [row] : []; } catch { return []; }
});
const logs = await until(matching, rows => rows.some(row => row.service === 'analytics-service' && row.message === 'Event processed' && row.transactionId === transactionId));
for (const service of ['demo-ui', 'transaction-service', 'user-service', 'analytics-service']) assert.ok(logs.some(row => row.service === service), service);
const published = logs.find(row => row.service === 'transaction-service' && row.message === 'Event published' && row.transactionId === transactionId);
assert.ok(published);
assert.ok(logs.some(row => row.service === 'analytics-service' && row.eventId === published.eventId && row.transactionId === transactionId));
let unknown;
try {
  compose('stop', 'postgres');
  unknown = await until(() => query('budgetflow_projection_lag_collection_success'), rows => rows[0]?.value[1] === '0');
  assert.equal((await query('budgetflow_analytics_projection_lag_seconds')).length, 0);
} finally { compose('start', 'postgres'); }
await until(() => query('budgetflow_projection_lag_collection_success'), rows => rows[0]?.value[1] === '1');
await mkdir(new URL('../../.runtime/', import.meta.url), { recursive: true });
await writeFile(new URL('../../.runtime/telemetry-evidence.json', import.meta.url), JSON.stringify({ traceId, transactionId, eventId: published.eventId, instances: [...instances], unknown, logs }, null, 2));
console.log(JSON.stringify({ result: 'PASS', traceId, transactionId, eventId: published.eventId, instances: [...instances] }));
