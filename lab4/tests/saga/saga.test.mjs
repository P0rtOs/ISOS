import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { api, user, budget, expense, state, eventually, waitHealthy, awaitConsumerBarrier, docker, dockerNode } from '../helpers.mjs';
import { startSaga, getSaga, waitSaga, query, publish, deadLettersFor } from './helpers.mjs';

test('SAGA success commits in both projections and preserves ordinary CRUD', { timeout: 60000 }, async () => {
  await waitHealthy();
  const u = await user('SAGA success'); await budget(u.id);
  const saga = await startSaga(u.id);
  assert.equal(saga.status, 'pending');
  const done = await waitSaga(saga.sagaId, 'succeeded');
  assert.deepEqual(new Set(done.completedSteps), new Set(['budget-service', 'analytics-service']));
  assert.equal(done.compensationEventId, null);
  await eventually(() => state(u.id), s => s.budget.spent === '850.00' && s.summary.totalExpenses === '850.00' && s.notifications.length === 1);
  const value = (await api('GET', `/api/transactions/${saga.transactionId}`)).body;
  assert.equal(value.amount, '850.00'); assert.equal(value.version, 1);
  await api('PATCH', `/api/transactions/${saga.transactionId}`, { amount: '300.00' });
  await eventually(() => state(u.id), s => s.budget.spent === '300.00' && s.summary.totalExpenses === '300.00');
  await api('DELETE', `/api/transactions/${saga.transactionId}`, undefined, 204);
  await eventually(() => state(u.id), s => s.budget.spent === '0.00' && s.summary.transactionCount === 0);
});

test('Consumer throws, rolls back SQL, reaches DLQ and causes a real source DELETE plus both compensations', { timeout: 60000 }, async () => {
  const u = await user('SAGA reject'); await budget(u.id); const baseline = await expense(u.id, '100.00');
  await eventually(() => state(u.id), s => s.budget.spent === '100.00' && s.summary.totalExpenses === '100.00');
  const saga = await startSaga(u.id, 'reject');
  const done = await waitSaga(saga.sagaId, 'compensated');
  assert.match(done.failureReason, /Budget Service rejected/);
  assert.deepEqual(new Set(done.compensatedSteps), new Set(['budget-service', 'analytics-service']));
  await api('GET', `/api/transactions/${saga.transactionId}`, undefined, 404);
  assert.equal((await api('GET', `/api/transactions/${baseline.id}`)).body.amount, '100.00');
  const final = await state(u.id);
  assert.equal(final.budget.spent, '100.00'); assert.equal(final.budget.remaining, '900.00');
  assert.equal(final.summary.totalExpenses, '100.00'); assert.equal(final.summary.transactionCount, 1);
  assert.equal(final.notifications.length, 0, 'Rolled-back threshold/outbox work must not leak a notification');
  for (const service of ['budget-service', 'analytics-service']) {
    const [projection] = query(service, 'SELECT version,deleted FROM transaction_projection WHERE id=$1', [saga.transactionId]);
    assert.equal(projection.version, 2); assert.equal(projection.deleted, true);
  }
  const [failure] = query('budget-service', 'SELECT * FROM saga_failures WHERE saga_id=$1', [saga.sagaId]);
  assert.equal(failure.event_id, done.createEventId);
  const [flags] = query('budget-service', 'SELECT notified_80,notified_100,notified_exceeded FROM budgets WHERE user_id=$1', [u.id]);
  assert.deepEqual(flags, { notified_80: false, notified_100: false, notified_exceeded: false });
  assert.equal(query('transaction-service', 'SELECT id FROM transactions WHERE id=$1', [saga.transactionId]).length, 0);
  const letters = await eventually(() => deadLettersFor(done.createEventId), rows => rows.length === 1);
  assert.equal(letters[0].death[0].queue, 'budget.transactions');
});

test('Missing failure reply is detected by a durable deadline and pending edits are rejected', { timeout: 90000 }, async () => {
  const u = await user('SAGA timeout'); await budget(u.id); await expense(u.id, '100.00');
  await eventually(() => state(u.id), s => s.budget.spent === '100.00' && s.summary.totalExpenses === '100.00');
  const saga = await startSaga(u.id, 'timeout');
  await eventually(() => state(u.id), s => s.summary.totalExpenses === '950.00' && s.budget.spent === '100.00', 10000);
  assert.equal((await getSaga(saga.sagaId)).status, 'pending');
  await api('PATCH', `/api/transactions/${saga.transactionId}`, { amount: '999.00' }, 409);
  await api('DELETE', `/api/transactions/${saga.transactionId}`, undefined, 409);
  const done = await waitSaga(saga.sagaId, 'compensated');
  assert.equal(done.failureReason, 'timeout');
  await api('GET', `/api/transactions/${saga.transactionId}`, undefined, 404);
  const final = await state(u.id);
  assert.equal(final.budget.spent, '100.00'); assert.equal(final.summary.totalExpenses, '100.00');
  assert.equal(final.summary.transactionCount, 1);
  const outcomes = query('budget-service', "SELECT id FROM outbox WHERE event->'data'->>'sagaId'=$1 AND event->>'eventType'='SagaStepFailed'", [saga.sagaId]);
  assert.equal(outcomes.length, 0, 'Timeout scenario must not publish an explicit failure result');
});

test('Duplicate failure/results/compensation and reordered old creates cannot change the final state', { timeout: 90000 }, async () => {
  const u = await user('SAGA idempotency'); await budget(u.id);
  const saga = await startSaga(u.id, 'reject'); const done = await waitSaga(saga.sagaId, 'compensated');
  const commands = query('transaction-service', "SELECT event,routing_key FROM outbox WHERE event->'data'->>'sagaId'=$1 ORDER BY created_at", [saga.sagaId]);
  const failures = query('budget-service', "SELECT event,routing_key FROM outbox WHERE event->'data'->>'sagaId'=$1", [saga.sagaId]);
  const analytics = query('analytics-service', "SELECT event,routing_key FROM outbox WHERE event->'data'->>'sagaId'=$1", [saga.sagaId]);
  publish([...commands, ...commands, ...failures, ...failures, ...analytics]);
  // Also bypass eventId deduplication: version/state guards must still reject stale effects.
  publish([...commands, ...failures, ...analytics].map(row => ({ ...row, event: { ...row.event, eventId: randomUUID() } })));
  await awaitConsumerBarrier();
  await eventually(() => query('transaction-service', "SELECT count(*)::int AS count FROM saga_processed_events WHERE saga_id=$1", [saga.sagaId])[0].count, count => count >= 6);
  const final = await state(u.id);
  assert.equal(final.budget.spent, '0.00'); assert.equal(final.summary.transactionCount, 0);
  assert.equal(final.notifications.length, 0);
  assert.equal((await getSaga(saga.sagaId)).status, 'compensated');
  const compensation = query('transaction-service', "SELECT event FROM outbox WHERE event->'data'->>'sagaId'=$1 AND event->>'eventType'='TransactionCompensated'", [saga.sagaId]);
  assert.equal(compensation.length, 1, 'Only one source compensation may be committed across all replicas');
  assert.equal(compensation[0].event.eventId, done.compensationEventId);
  assert.equal(compensation[0].event.data.version, 2);
});

test('Invalid SAGA input causes no operation and unknown SAGA IDs return normal API errors', async () => {
  const u = await user('SAGA validation');
  const input = { userId: u.id, type: 'expense', amount: '1.00', categoryId: 'food', date: '2026-10-27' };
  for (const patch of [{ failureMode: 'unknown' }, { amount: 1 }, { unexpected: true }]) {
    await api('POST', '/api/transactions/sagas', { ...input, ...patch }, 400);
  }
  await api('GET', `/api/transactions/sagas/${randomUUID()}`, undefined, 404);
  await api('GET', '/api/transactions/sagas/not-a-uuid', undefined, 400);
  assert.deepEqual((await api('GET', `/api/transactions?userId=${u.id}`)).body, []);
});

test('Outbox and business changes roll back atomically in the original transaction helper', () => {
  const result = dockerNode('transaction-service', `
import {randomUUID} from 'node:crypto';import pg from 'pg';
import {transaction} from './shared/db.mjs';import {enqueue} from './shared/outbox.mjs';
const p=new pg.Pool();const id=randomUUID();let eventId;
try{await transaction(p,async c=>{await c.query("INSERT INTO transactions(id,user_id,type,amount,currency,category_id,date) VALUES($1,$2,'expense',1,'UAH','food','2026-10-27')",[id,randomUUID()]);
const e=await enqueue(c,'TransactionCreated','transaction.created',{transactionId:id});eventId=e.eventId;throw new Error('forced test rollback');});}catch(error){if(error.message!=='forced test rollback')throw error;}
const tx=await p.query('SELECT id FROM transactions WHERE id=$1',[id]);const outbox=await p.query('SELECT id FROM outbox WHERE id=$1',[eventId]);
console.log(JSON.stringify({businessRows:tx.rowCount,outboxRows:outbox.rowCount}));await p.end();`);
  assert.deepEqual(result, { businessRows: 0, outboxRows: 0 });
});

test('A persisted pending SAGA is recovered after all three producer replicas stop beyond its deadline', { timeout: 90000 }, async () => {
  const u = await user('SAGA restart recovery'); await budget(u.id);
  const saga = await startSaga(u.id, 'timeout');
  await eventually(() => state(u.id), s => s.summary.totalExpenses === '850.00' && s.budget.spent === '0.00', 10000);
  try {
    docker(['stop', 'transaction-service']);
    await delay(Math.max(0, new Date(saga.deadlineAt).valueOf() - Date.now() + 500));
  } finally { docker(['start', 'transaction-service']); }
  await waitHealthy();
  const recovered = await waitSaga(saga.sagaId, 'compensated');
  assert.equal(recovered.deadlineAt, saga.deadlineAt, 'Restart must not reset the persisted deadline');
  assert.equal(recovered.failureReason, 'timeout');
  const final = await state(u.id);
  assert.equal(final.budget.spent, '0.00'); assert.equal(final.summary.totalExpenses, '0.00');
  assert.equal(query('transaction-service', "SELECT id FROM outbox WHERE event->'data'->>'sagaId'=$1 AND event->>'eventType'='TransactionCompensated'", [saga.sagaId]).length, 1);
});
