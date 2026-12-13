import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, waitHealthy, user, budget, expense, state, eventually, month, date, dockerNode, replayCode, awaitConsumerBarrier, identityWithoutProfile, authHeadersFor } from '../helpers.mjs';

test('All five services are ready through Traefik', { timeout: 90000 }, waitHealthy);

test('User uniqueness, synchronous validation and bad input leave no invalid records', async () => {
  const u = await user();
  assert.equal((await api('GET', `/api/users/${u.id}`)).body.id, u.id);
  await api('POST', '/api/users', { name: 'Duplicate', email: u.email.toUpperCase() }, 409);
  const missing = await identityWithoutProfile();
  await api('POST', '/api/transactions', { userId: missing.userId, type: 'expense', amount: '1.00', currency: 'UAH', categoryId: 'food', date }, 404);
  for (const extra of [{ amount: '0' }, { amount: 0.1 }, { amount: '1.001' }, { categoryId: 'absent' }, { date: '2026-02-30' }, { type: 'invalid' }, { currency: 'USD' }]) {
    await api('POST', '/api/transactions', { userId: u.id, type: 'expense', amount: '1.00', currency: 'UAH', categoryId: 'food', date, ...extra }, 400);
  }
  assert.deepEqual((await api('GET', `/api/transactions?userId=${u.id}`)).body, []);
  await api('GET', '/api/transactions/not-a-uuid', undefined, 400);
  await api('GET', '/api/analytics/summary?month=2026-10', undefined, 400);
  const invalidJSON = await fetch(`${process.env.BASE_URL || 'http://localhost:8480'}/api/users`, { method: 'POST', headers: { ...authHeadersFor(u.id), 'Content-Type': 'application/json' }, body: '{oops' });
  assert.equal(invalidJSON.status, 400);
  await api('GET', '/api/users/health');
});

test('850 expense propagates to budget, analytics and exactly one 80% notification', { timeout: 60000 }, async () => {
  const u = await user(); await budget(u.id);
  await expense(u.id);
  const result = await eventually(() => state(u.id), s => s.budget.spent === '850.00' && s.summary.totalExpenses === '850.00' && s.notifications.length === 1);
  assert.equal(result.budget.remaining, '150.00'); assert.equal(result.budget.usagePercent, '85.00');
  assert.equal(result.summary.transactionCount, 1); assert.equal(result.notifications[0].threshold, 80);
  await expense(u.id, '1.00'); await expense(u.id, '2500.00', { type: 'income' });
  const next = await eventually(() => state(u.id), s => s.summary.transactionCount === 3 && s.budget.spent === '851.00');
  assert.equal(next.summary.totalIncome, '2500.00'); assert.equal(next.notifications.length, 1);
});

test('Update, type/date change and delete recalculate both months without double counting', { timeout: 60000 }, async () => {
  const u = await user(); await budget(u.id); await budget(u.id, '1000.00', '2026-11');
  const tx = await expense(u.id, '200.00');
  await eventually(() => state(u.id), s => s.summary.totalExpenses === '200.00' && s.budget.spent === '200.00');
  const updated = (await api('PATCH', `/api/transactions/${tx.id}`, { amount: '350.00' })).body;
  assert.equal(updated.version, 2);
  await eventually(() => state(u.id), s => s.summary.totalExpenses === '350.00' && s.budget.spent === '350.00' && s.summary.transactionCount === 1);
  await api('PATCH', `/api/transactions/${tx.id}`, { date: '2026-11-01' });
  await eventually(() => state(u.id), s => s.budget.spent === '0.00' && s.summary.transactionCount === 0);
  await eventually(() => state(u.id, '2026-11'), s => s.budget.spent === '350.00' && s.summary.totalExpenses === '350.00');
  await api('PATCH', `/api/transactions/${tx.id}`, { type: 'income' });
  await eventually(() => state(u.id, '2026-11'), s => s.budget.spent === '0.00' && s.summary.totalIncome === '350.00');
  await api('DELETE', `/api/transactions/${tx.id}`, undefined, 204);
  await eventually(() => state(u.id, '2026-11'), s => s.summary.transactionCount === 0 && s.summary.totalIncome === '0.00');
  await api('GET', `/api/transactions/${tx.id}`, undefined, 404);
});

test('NUMERIC arithmetic and concurrent requests from replicas remain exact', { timeout: 60000 }, async () => {
  const u = await user(); await budget(u.id, '1.00');
  await Promise.all(Array.from({ length: 12 }, () => expense(u.id, '0.10')));
  const result = await eventually(() => state(u.id), s => s.summary.transactionCount === 12 && s.budget.spent === '1.20' && s.notifications.length === 3);
  assert.equal(result.summary.totalExpenses, '1.20'); assert.equal(result.budget.remaining, '-0.20');
  assert.equal(result.budget.usagePercent, '120.00');
  assert.equal(result.notifications.filter(n => n.eventType === 'BudgetLimitExceeded').length, 1);
});

test('Budget created after a transaction includes the existing local projection', { timeout: 60000 }, async () => {
  const u = await user(); await expense(u.id, '850.00');
  await awaitConsumerBarrier();
  await budget(u.id);
  await eventually(() => state(u.id), s => s.budget.spent === '850.00' && s.notifications.length === 1);
  await api('POST', '/api/budgets', { userId: u.id, month, totalLimit: '1000.00' }, 409);
});

test('Replaying original transaction and budget events is idempotent; stale creates cannot resurrect deletes', { timeout: 90000 }, async () => {
  const u = await user(); await budget(u.id); const tx = await expense(u.id);
  await eventually(() => state(u.id), s => s.notifications.length === 1 && s.summary.totalExpenses === '850.00');
  const original = dockerNode('transaction-service', replayCode, { transactionId: tx.id });
  assert.equal(original.replayed.length, 1);
  dockerNode('budget-service', `
import {readFileSync} from 'node:fs';import pg from 'pg';import amqp from 'amqplib';
const {userId}=JSON.parse(readFileSync(0,'utf8'));const p=new pg.Pool();
const {rows}=await p.query("SELECT event,routing_key FROM outbox WHERE event->'data'->>'userId'=$1",[userId]);
const c=await amqp.connect({hostname:process.env.RABBITMQ_HOST,username:process.env.RABBITMQ_USER,password:process.env.RABBITMQ_PASSWORD});const ch=await c.createConfirmChannel();
for(const row of rows)for(let i=0;i<2;i++)ch.publish('budgetflow.events',row.routing_key,Buffer.from(JSON.stringify(row.event)),{persistent:true});
await ch.waitForConfirms();await c.close();await p.end();console.log(JSON.stringify({replayed:rows.length}));`, { userId: u.id });
  await awaitConsumerBarrier();
  const same = await state(u.id);
  assert.equal(same.summary.totalExpenses, '850.00'); assert.equal(same.budget.spent, '850.00'); assert.equal(same.notifications.length, 1);
  await api('DELETE', `/api/transactions/${tx.id}`, undefined, 204);
  await eventually(() => state(u.id), s => s.summary.transactionCount === 0 && s.budget.spent === '0.00');
  dockerNode('transaction-service', replayCode, { transactionId: tx.id });
  await awaitConsumerBarrier();
  const deleted = await state(u.id);
  assert.equal(deleted.budget.spent, '0.00'); assert.equal(deleted.summary.transactionCount, 0);
  // A new envelope ID bypasses eventId deduplication and exercises the version guard itself.
  dockerNode('transaction-service', `
import {readFileSync} from 'node:fs';import {randomUUID} from 'node:crypto';import pg from 'pg';import amqp from 'amqplib';
const {transactionId}=JSON.parse(readFileSync(0,'utf8'));const p=new pg.Pool();
const {rows}=await p.query("SELECT event FROM outbox WHERE event->'data'->>'transactionId'=$1 AND event->>'eventType'='TransactionCreated'",[transactionId]);
const event={...rows[0].event,eventId:randomUUID()};
const c=await amqp.connect({hostname:process.env.RABBITMQ_HOST,username:process.env.RABBITMQ_USER,password:process.env.RABBITMQ_PASSWORD});const ch=await c.createConfirmChannel();
ch.publish('budgetflow.events','transaction.created',Buffer.from(JSON.stringify(event)),{persistent:true});
await ch.waitForConfirms();await c.close();await p.end();console.log(JSON.stringify({eventId:event.eventId}));`, { transactionId: tx.id });
  await awaitConsumerBarrier();
  const afterStale = await state(u.id);
  assert.equal(afterStale.budget.spent, '0.00'); assert.equal(afterStale.summary.transactionCount, 0);
});

test('Database roles cannot connect to another service database', () => {
  const result = dockerNode('user-service', `
import pg from 'pg';const client=new pg.Client({database:'transactions_db'});
let code;try{await client.connect();code='CONNECTED';}catch(error){code=error.code;}finally{await client.end().catch(()=>{});}
console.log(JSON.stringify({code}));`);
  assert.equal(result.code, '42501');
});

test('Malformed broker messages reach a durable dead letter queue', async () => {
  const id = randomUUID();
  const result = dockerNode('transaction-service', `
import {readFileSync} from 'node:fs';import amqp from 'amqplib';const {id}=JSON.parse(readFileSync(0,'utf8'));
const c=await amqp.connect({hostname:process.env.RABBITMQ_HOST,username:process.env.RABBITMQ_USER,password:process.env.RABBITMQ_PASSWORD});const ch=await c.createConfirmChannel();
for(const payload of ['{invalid-json','null'])ch.publish('budgetflow.events','transaction.created',Buffer.from(payload),{persistent:true,messageId:id});
await ch.waitForConfirms();await c.close();console.log(JSON.stringify({published:true}));`, { id });
  assert.equal(result.published, true);
  await awaitConsumerBarrier();
  const dead = dockerNode('transaction-service', `
import {readFileSync} from 'node:fs';import amqp from 'amqplib';const {id}=JSON.parse(readFileSync(0,'utf8'));
const c=await amqp.connect({hostname:process.env.RABBITMQ_HOST,username:process.env.RABBITMQ_USER,password:process.env.RABBITMQ_PASSWORD});const ch=await c.createChannel();
let found=0;for(let i=0;i<1000;i++){const msg=await ch.get('budgetflow.dead',{noAck:false});if(!msg)break;if(msg.properties.messageId===id)found++;}
await c.close();console.log(JSON.stringify({found}));`, { id });
  // Closing the channel requeues the inspected dead letters for later diagnosis.
  assert.equal(dead.found, 4);
});
