import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createIdentity } from './security/fixtures.mjs';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const base = process.env.BASE_URL || 'http://localhost:8480';
export const month = '2026-10';
export const date = '2026-10-22';
const identities = new Map(); const resourceOwners = new Map(); let currentIdentity;
export function authHeadersFor(userId) {
  const identity = identities.get(userId) || currentIdentity;
  return identity ? { Authorization: `Bearer ${identity.tokens.access_token}` } : {};
}

export async function api(method, path, body, expected = 200) {
  const url = new URL(path, base);
  const candidate = body?.userId || url.searchParams.get('userId') || path.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0];
  const owner = identities.has(candidate) ? candidate : resourceOwners.get(candidate);
  const headers = { ...authHeadersFor(owner), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) };
  const response = await fetch(`${base}${path}`, { method, headers,
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  const text = await response.text();
  assert.equal(response.status, expected, `${method} ${path}: ${response.status} ${text}`);
  const result = text && expected !== 204 ? JSON.parse(text) : null;
  if (result && response.ok) for (const id of [result.id, result.transactionId, result.sagaId]) if (id) resourceOwners.set(id, owner || currentIdentity?.userId);
  return { body: result, instanceId: response.headers.get('x-instance-id') };
}
export async function eventually(operation, predicate = Boolean, timeout = 30000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { last = await operation(); if (predicate(last)) return last; } catch (error) { last = error.message; }
    await delay(250);
  }
  throw new Error(`Timed out waiting for asynchronous state: ${JSON.stringify(last)}`);
}
export async function waitHealthy() {
  for (const prefix of ['users', 'transactions', 'budgets', 'analytics', 'notifications']) {
    await eventually(async () => (await api('GET', `/api/${prefix}/health`)).body.status === 'ready');
  }
}
export async function user(name = 'Lab User') {
  const identity = await createIdentity({ name });
  identities.set(identity.userId, identity); currentIdentity = identity;
  return identity.profile;
}
export async function identityWithoutProfile() {
  const identity = await createIdentity({ provision: false });
  identities.set(identity.userId, identity); currentIdentity = identity;
  return identity;
}
export async function budget(userId, totalLimit = '1000.00', targetMonth = month) {
  return (await api('POST', '/api/budgets', { userId, month: targetMonth, totalLimit, currency: 'UAH' }, 201)).body;
}
export async function expense(userId, amount = '850.00', extra = {}) {
  return (await api('POST', '/api/transactions', { userId, type: 'expense', amount, currency: 'UAH', categoryId: 'food', date, ...extra }, 201)).body;
}
export async function state(userId, targetMonth = month) {
  const [budget, summary, notifications] = await Promise.all([
    api('GET', `/api/budgets/${userId}/${targetMonth}`),
    api('GET', `/api/analytics/summary?userId=${userId}&month=${targetMonth}`),
    api('GET', `/api/notifications?userId=${userId}&month=${targetMonth}`)
  ]);
  return { budget: budget.body, summary: summary.body, notifications: notifications.body };
}
export function docker(args, input) {
  return execFileSync('docker', ['compose', ...args], { cwd: root, encoding: 'utf8', input, timeout: 180000, maxBuffer: 4 * 1024 * 1024 });
}
export function dockerNode(service, code, value = {}) {
  return JSON.parse(docker(['exec', '-T', service, 'node', '--input-type=module', '-e', code], JSON.stringify(value)));
}
export const replayCode = `
import { readFileSync } from 'node:fs';
import pg from 'pg';
const input=JSON.parse(readFileSync(0,'utf8'));
const pool=new pg.Pool();
const {rows}=await pool.query("SELECT event,routing_key FROM outbox WHERE event->'data'->>'transactionId'=$1 ORDER BY created_at",[input.transactionId]);
if(!rows.length) throw new Error('No original event found');
const connection=await import('amqplib').then(m=>m.default.connect({hostname:process.env.RABBITMQ_HOST,username:process.env.RABBITMQ_USER,password:process.env.RABBITMQ_PASSWORD}));
const channel=await connection.createConfirmChannel();
for(const row of rows) for(let i=0;i<2;i++) channel.publish('budgetflow.events',row.routing_key,Buffer.from(JSON.stringify(row.event)),{persistent:true,messageId:row.event.eventId});
await channel.waitForConfirms();
console.log(JSON.stringify({replayed:rows.map(r=>r.event.eventId)}));
await connection.close();await pool.end();`;

// A marker is processed in the same FIFO queue after replayed messages.
export function awaitConsumerBarrier() {
  const marker = randomUUID();
  dockerNode('transaction-service', `
import {readFileSync} from 'node:fs';import amqp from 'amqplib';
const {id}=JSON.parse(readFileSync(0,'utf8'));
const c=await amqp.connect({hostname:process.env.RABBITMQ_HOST,username:process.env.RABBITMQ_USER,password:process.env.RABBITMQ_PASSWORD});
const ch=await c.createConfirmChannel();
const event={eventId:id,eventType:'TransactionDeleted',source:'test',occurredAt:new Date().toISOString(),data:{transactionId:id,userId:id,version:1,type:'expense',amount:'0.01',currency:'UAH',date:'2000-01-01'}};
ch.publish('budgetflow.events','transaction.deleted',Buffer.from(JSON.stringify(event)),{persistent:true});
const notification={eventId:id,eventType:'BudgetThresholdReached',source:'test',occurredAt:new Date().toISOString(),data:{userId:id,month:'2000-01',threshold:80,usagePercent:'80.00',spent:'0.80',totalLimit:'1.00',currency:'UAH'}};
ch.publish('budgetflow.events','budget.threshold.reached',Buffer.from(JSON.stringify(notification)),{persistent:true});
await ch.waitForConfirms();await c.close();console.log('{}');`, { id: marker });
  return eventually(async () => {
    for (const service of ['budget-service', 'analytics-service']) {
      const result = dockerNode(service, `import {readFileSync} from 'node:fs';import pg from 'pg';const {id}=JSON.parse(readFileSync(0,'utf8'));const p=new pg.Pool();const r=await p.query('SELECT 1 FROM processed_events WHERE event_id=$1',[id]);console.log(JSON.stringify({done:r.rowCount===1}));await p.end();`, { id: marker });
      if (!result.done) return false;
    }
    const notification = dockerNode('notification-service', `import {readFileSync} from 'node:fs';import pg from 'pg';const {id}=JSON.parse(readFileSync(0,'utf8'));const p=new pg.Pool();const r=await p.query('SELECT 1 FROM notifications WHERE event_id=$1',[id]);console.log(JSON.stringify({done:r.rowCount===1}));await p.end();`, { id: marker });
    if (!notification.done) return false;
    return true;
  });
}
