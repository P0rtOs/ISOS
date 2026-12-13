import assert from 'node:assert/strict';
import { api, user, budget, expense, state, eventually, waitHealthy, docker, dockerNode, authHeadersFor } from '../tests/helpers.mjs';
const u = await user('Resilience Demo'); await budget(u.id);
let transactionId;
try {
  docker(['stop', 'user-service']);
  await api('POST', '/api/transactions', { userId: u.id, type: 'expense', amount: '850.00', categoryId: 'food', date: '2026-10-22' }, 503);
  assert.equal((await api('GET', `/api/transactions?userId=${u.id}`)).body.length, 0);
  console.log('PASS unavailable User Service returns 503 without saving a transaction');
} finally { docker(['start', 'user-service']); await waitHealthy(); }
try {
  docker(['stop', 'rabbitmq']);
  // Call the actual internal service during the broker outage; gateway readiness deliberately removes it.
  const result = dockerNode('transaction-service', `
import {readFileSync} from 'node:fs';const {userId,headers}=JSON.parse(readFileSync(0,'utf8'));
const r=await fetch('http://localhost:3000/api/transactions',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({userId,type:'expense',amount:'850.00',currency:'UAH',categoryId:'food',date:'2026-10-22'})});
const body=await r.json();console.log(JSON.stringify({status:r.status,body}));`, { userId: u.id, headers: authHeadersFor(u.id) });
  assert.equal(result.status, 201); transactionId = result.body.id;
  console.log('PASS database write and outbox survive a RabbitMQ outage');
} finally { docker(['start', 'rabbitmq']); await waitHealthy(); }
await eventually(() => state(u.id), s => s.budget.spent === '850.00' && s.summary.totalExpenses === '850.00' && s.notifications.length === 1, 60000);
console.log('PASS automatic RabbitMQ reconnect and outbox catch-up');
docker(['restart', 'transaction-service', 'budget-service', 'analytics-service', 'notification-service']);
await waitHealthy();
assert.equal((await api('GET', `/api/transactions/${transactionId}`)).body.amount, '850.00');
const persisted = await state(u.id);
assert.equal(persisted.budget.spent, '850.00'); assert.equal(persisted.notifications.length, 1);
console.log('PASS service restarts preserve transactions, projections and notifications');
