import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { setTimeout as delay } from 'node:timers/promises';
import { createContext, parseTraceparent, traceparent, traceStorage, tracedFetch, diagnosticContext, withEventContext } from '../../shared/trace.mjs';
import { createMetrics } from '../../shared/metrics.mjs';
import { enqueue } from '../../shared/outbox.mjs';
import { Broker } from '../../shared/broker.mjs';
import { collectLag } from '../../infrastructure/monitoring/lag.mjs';
import { incidentInput } from '../../infrastructure/monitoring/incidents.mjs';
import { demoDelay } from '../../shared/demo-delay.mjs';
import { createProjectionMetrics } from '../../infrastructure/monitoring/projection-metrics.mjs';

const parent = '00-0123456789abcdef0123456789abcdef-0123456789abcdef-01';
async function serve(app, operation) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try { return await operation(`http://127.0.0.1:${server.address().port}`); }
  finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}

test('Trace context rejects invalid version-00 headers and creates distinct child spans', () => {
  for (const value of [null, '', 'ff' + parent.slice(2), parent.toUpperCase(), parent + '-extra', parent.replace('0123456789abcdef0123456789abcdef', '0'.repeat(32)), parent.replace('-0123456789abcdef-', '-0000000000000000-')]) {
    assert.equal(parseTraceparent(value), null);
  }
  const child = createContext(parent);
  assert.equal(child.traceId, parseTraceparent(parent).traceId);
  assert.equal(child.parentSpanId, parseTraceparent(parent).spanId);
  assert.notEqual(child.spanId, child.parentSpanId);
  assert.ok(parseTraceparent(traceparent(createContext('invalid'))));
});

test('Parallel asynchronous contexts and HTTP authorization remain isolated', async () => {
  const app = express();
  app.get('/', (req, res) => res.json({ traceparent: req.headers.traceparent, authorization: req.headers.authorization }));
  await serve(app, async url => {
    const contexts = [createContext(), createContext()];
    const results = await Promise.all(contexts.map((context, i) => traceStorage.run(context, async () => {
      await delay(i * 5);
      const response = await tracedFetch(url, { headers: { Authorization: `Bearer local-test-${i}` } });
      return response.json();
    })));
    for (let i = 0; i < contexts.length; i++) {
      assert.equal(parseTraceparent(results[i].traceparent).traceId, contexts[i].traceId);
      assert.equal(results[i].authorization, `Bearer local-test-${i}`);
    }
    assert.notEqual(contexts[0].traceId, contexts[1].traceId);
    assert.equal(diagnosticContext(), undefined);
  });
});

test('Outbox persists only diagnostic fields and RabbitMQ consumers accept legacy envelopes', async () => {
  let stored;
  const event = await traceStorage.run(createContext(parent, '00000000-0000-0000-0000-000000000001'), () => enqueue({ query: async (_sql, values) => { stored = values[2]; } }, 'TransactionUpdated', 'transaction.updated', { transactionId: 'local-test' }));
  assert.equal(stored, event);
  assert.deepEqual(Object.keys(event.diagnostics).sort(), ['requestId', 'traceparent']);
  await withEventContext(event, async () => assert.equal(traceStorage.getStore().traceId, parseTraceparent(parent).traceId));
  let acknowledged = 0;
  const broker = new Broker('analytics.transactions', async () => assert.ok(traceStorage.getStore().traceId));
  await broker.consume({ ack: () => acknowledged++, nack: () => assert.fail('Legacy event should be acknowledged') }, { content: Buffer.from(JSON.stringify({ eventId: 'legacy', eventType: 'TransactionUpdated', data: {} })) });
  assert.equal(acknowledged, 1);
});

test('HTTP metrics exclude probes, collapse unknown paths and use route templates and seconds', async () => {
  const app = express();
  const metrics = createMetrics({ defaults: false });
  app.use(metrics.middleware);
  app.get('/api/items/:id', (_req, res) => res.sendStatus(200));
  app.get(['/health', '/live', '/metrics', '/api/items/health'], (_req, res) => res.sendStatus(200));
  app.use((_req, res) => res.sendStatus(401));
  await serve(app, async url => {
    for (const route of ['/health', '/live', '/metrics', '/api/items/health', '/api/items/private-id?token=secret', '/unknown-user-1', '/unknown-user-2']) await fetch(url + route);
    const text = await metrics.registry.metrics();
    assert.match(text, /route="\/api\/items\/:id"/);
    assert.match(text, /route="unmatched",status_class="4xx"/);
    assert.doesNotMatch(text, /private-id|token=|unknown-user|route="\/health"/);
    assert.equal((await metrics.registry.getSingleMetric('budgetflow_http_requests_total').get()).values.reduce((sum, value) => sum + value.value, 0), 3);
  });
});

test('Lag finds oldest unapplied event across bounded pages and ignores publication state', async () => {
  let page = 0;
  const transactions = { query: async ({ values }) => {
    assert.deepEqual(values[0], ['transaction.created', 'transaction.updated', 'transaction.deleted', 'transaction.compensated']);
    return { rows: page++ ? [{ id: 'pending', created_at: new Date(), age: 42 }] : [{ id: 'done', created_at: new Date(), age: 90 }] };
  } };
  const analytics = { query: async () => ({ rows: [{ event_id: 'done' }] }) };
  assert.equal(await collectLag(transactions, analytics, { batchSize: 1 }), 42);
  assert.equal(await collectLag({ query: async () => ({ rows: [] }) }, analytics), 0);
  await assert.rejects(collectLag({ query: async () => { throw new Error('offline'); } }, analytics), /offline/);
  await assert.rejects(collectLag({ query: async () => ({ rows: [{ id: 'done', created_at: new Date() }] }) }, analytics, { batchSize: 1, maxBatches: 1 }), /bounded budget/);
});

test('Jira ticket contains required fields and stable deduplication label without credentials', () => {
  const input = { jiraUrl: 'https://example.atlassian.net', projectKey: 'BFTEST', alert: { status: 'firing', fingerprint: 'abcd1234', startsAt: '2026-12-15T20:00:00Z',
    labels: { alertname: 'BudgetFlowNodeDown', service: 'transaction-service', severity: 'critical' }, annotations: { description: 'One instance down' }, generatorURL: 'http://localhost:8490/graph' } };
  const first = incidentInput(input);
  assert.equal(first.key, incidentInput(input).key);
  assert.notEqual(first.key, incidentInput({ ...input, alert: { ...input.alert, startsAt: '2026-12-15T21:00:00Z' } }).key);
  assert.match(first.ticket.fields.description, /critical/);
  assert.match(first.ticket.fields.description, /http:\/\/localhost:8490/);
  assert.equal(first.ticket.fields.labels[0], first.dedupLabel);
  assert.throws(() => incidentInput({ ...input, projectKey: 'invalid"' }));
  assert.throws(() => incidentInput({ ...input, jiraUrl: 'https://user:secret@example.org' }));
});

test('Failed lag collection removes the sample instead of publishing a false zero', async () => {
  const metrics = createProjectionMetrics();
  assert.doesNotMatch(await metrics.registry.metrics(), /^budgetflow_analytics_projection_lag_seconds /m);
  metrics.known(42);
  assert.match(await metrics.registry.metrics(), /^budgetflow_analytics_projection_lag_seconds 42$/m);
  metrics.unknown();
  assert.doesNotMatch(await metrics.registry.metrics(), /^budgetflow_analytics_projection_lag_seconds /m);
  assert.match(await metrics.registry.metrics(), /^budgetflow_projection_lag_collection_success 0$/m);
  metrics.known(0);
  assert.match(await metrics.registry.metrics(), /^budgetflow_analytics_projection_lag_seconds 0$/m);
});

test('Delay injection is disabled by default and excludes health probes', async () => {
  const previous = process.env.OBSERVABILITY_DEMO_ENABLED;
  const req = { path: '/api/categories', headers: { 'x-budgetflow-demo-delay-ms': '40' } };
  try {
    delete process.env.OBSERVABILITY_DEMO_ENABLED;
    let start = performance.now(); await demoDelay(req, {}, () => {}); assert.ok(performance.now() - start < 30);
    process.env.OBSERVABILITY_DEMO_ENABLED = 'true';
    start = performance.now(); await demoDelay(req, {}, () => {}); assert.ok(performance.now() - start >= 35);
    start = performance.now(); await demoDelay({ ...req, path: '/health' }, {}, () => {}); assert.ok(performance.now() - start < 30);
  } finally { if (previous === undefined) delete process.env.OBSERVABILITY_DEMO_ENABLED; else process.env.OBSERVABILITY_DEMO_ENABLED = previous; }
});
