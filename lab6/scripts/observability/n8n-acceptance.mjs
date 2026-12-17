import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { until, compose } from './support.mjs';

const webhook = 'http://localhost:8493/webhook/budgetflow-alerts';
const issues = () => fetch('http://localhost:8494/issues').then(r => r.json());
const fingerprint = () => randomBytes(8).toString('hex');
const makeAlert = () => ({ status: 'firing', fingerprint: fingerprint(), startsAt: new Date().toISOString(),
  labels: { alertname: 'BudgetFlowLocalAcceptance', service: 'transaction-service', severity: 'warning' },
  annotations: { description: 'Controlled local acceptance' }, generatorURL: 'http://localhost:8490/alerts' });
const send = alerts => fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ alerts }), signal: AbortSignal.timeout(90000) });
const first = makeAlert(); const second = makeAlert();
const before = (await issues()).length;
const initial = await send([first, second]);
assert.equal(initial.status, 200, await initial.text());
await until(issues, rows => rows.length === before + 2);
assert.equal((await send([first, second])).status, 200);
assert.equal((await send([{ ...first, status: 'resolved' }, { ...second, status: 'resolved' }])).status, 200);
assert.equal((await issues()).length, before + 2);
const failing = makeAlert();
await fetch('http://localhost:8494/fail-next', { method: 'POST' });
const failed = await send([failing]);
assert.ok(failed.status >= 400, `Jira failure must fail webhook: ${failed.status}`);
assert.equal((await issues()).length, before + 2);
await until(async () => (await send([failing])).ok, Boolean, 180000);
assert.equal((await issues()).length, before + 3);
compose('restart', 'incident-store');
assert.equal((await until(async () => {
  const response = await send([first]);
  return response.ok ? response : null;
})).status, 200);
assert.equal((await issues()).length, before + 3);
const evidence = { result: 'PASS', initialCount: before, finalCount: (await issues()).length, checks: ['batched alerts', 'duplicate firing', 'resolved', 'Jira failure visible', 'failed operation retry', 'durable deduplication after restart'] };
await mkdir(new URL('../../.runtime/', import.meta.url), { recursive: true });
await writeFile(new URL('../../.runtime/n8n-evidence.json', import.meta.url), JSON.stringify(evidence, null, 2));
console.log(JSON.stringify(evidence));
