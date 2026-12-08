import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { TaskState } from '@a2a-js/sdk';
import { connectAgent, taskMessage, artifactData } from '../../../integrations/shared/a2a-client.mjs';
import { fixture, approve, endpoints, headers, sendTask, token, rest } from '../helpers.mjs';

test('Both authenticated Agent Cards advertise their own official A2A 1.0 skills', async () => {
  const f = await fixture();
  for (const role of ['producer', 'consumer']) {
    const response = await fetch(`${endpoints[role]}/.well-known/agent-card.json`, { headers: headers(f.userId) });
    assert.equal(response.status, 200); const card = await response.json();
    assert.equal(card.skills.length, 2); assert.equal(card.supportedInterfaces[0].protocolVersion, '1.0');
    assert.equal(card.supportedInterfaces[0].url, `${endpoints[role]}/a2a`);
  }
});

test('Producer creates an approved real expense and exchanges an A2A task with Consumer', { timeout: 60000 }, async () => {
  const f = await fixture(); const grant = await approve('producer', f.userId, f.transaction);
  const client = await connectAgent(endpoints.producer, token, f.userId);
  const task = await client.sendMessage({ message: taskMessage({ skill: 'create_expense', transaction: { ...f.transaction, approvalId: grant.approvalId } }) });
  assert.equal(task.status.state, TaskState.TASK_STATE_COMPLETED);
  const data = artifactData(task); assert.equal(data.agent, 'producer'); assert.equal(data.consumerResult.agent, 'consumer');
  assert.equal(data.consumerResult.budget.spent, '250.00'); assert.equal(data.consumerResult.analytics.totalExpenses, '250.00');
  const consumer = await connectAgent(endpoints.consumer, token, f.userId);
  assert.equal((await consumer.getTask({ id: data.consumerTaskId })).status.state, TaskState.TASK_STATE_COMPLETED);
  assert.equal((await client.getTask({ id: task.id })).status.state, TaskState.TASK_STATE_COMPLETED);
});

test('A2A unknown skills, invalid data, wrong ownership and missing approval finish as failed tasks', { timeout: 60000 }, async () => {
  const f = await fixture();
  for (const [role, input] of [
    ['producer', { skill: 'publish_arbitrary_event', event: 'fake' }],
    ['producer', { skill: 'create_expense', transaction: { ...f.transaction, amount: '-1', approvalId: randomUUID() } }],
    ['producer', { skill: 'create_expense', transaction: { ...f.transaction, approvalId: randomUUID() } }],
    ['consumer', { skill: 'review_budget', userId: randomUUID(), month: '2026-10' }],
    ['consumer', { skill: 'review_budget', userId: f.userId, month: '2026-99' }]
  ]) {
    const task = await sendTask(role, f.userId, input);
    assert.equal(task.status.state, TaskState.TASK_STATE_FAILED);
  }
  assert.equal((await rest('GET', `/api/transactions?userId=${f.userId}`)).length, 0);
  assert.equal((await fetch(`${endpoints.producer}/.well-known/agent-card.json`)).status, 401);
});

test('A2A backend failure is a failed task and a replay cannot spend a grant twice', { timeout: 60000 }, async () => {
  const f = await fixture();
  const bad = { ...f.transaction, categoryId: 'missing-category' };
  const badGrant = await approve('producer', f.userId, bad);
  assert.equal((await sendTask('producer', f.userId, { skill: 'create_expense', transaction: { ...bad, approvalId: badGrant.approvalId } })).status.state, TaskState.TASK_STATE_FAILED);
  const grant = await approve('producer', f.userId, f.transaction);
  const input = { skill: 'create_expense', transaction: { ...f.transaction, approvalId: grant.approvalId } };
  assert.equal((await sendTask('producer', f.userId, input)).status.state, TaskState.TASK_STATE_COMPLETED);
  assert.equal((await sendTask('producer', f.userId, input)).status.state, TaskState.TASK_STATE_FAILED);
  assert.equal((await rest('GET', `/api/transactions?userId=${f.userId}`)).length, 1);
});
