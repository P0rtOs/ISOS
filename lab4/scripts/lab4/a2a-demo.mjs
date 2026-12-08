import assert from 'node:assert/strict';
import { TaskState } from '@a2a-js/sdk';
import { connectAgent, taskMessage, artifactData } from '../../integrations/shared/a2a-client.mjs';
import { prepareDemo, approve, config, urls, saveEvidence } from './support.mjs';

const { userId, transaction } = await prepareDemo();
const producer = await connectAgent(urls.producer, config.accessToken, userId);
const consumer = await connectAgent(urls.consumer, config.accessToken, userId);
console.log('A2A PRODUCER -> CONSUMER');
for (const [role, client] of [['producer', producer], ['consumer', consumer]]) {
  const card = await client.getAgentCard(); console.log(`${role} skills: ${card.skills.map(item => item.id).join(', ')}`);
}
const grant = await approve('producer', userId, transaction);
const task = await producer.sendMessage({ message: taskMessage({ skill: 'create_expense', transaction: { ...transaction, approvalId: grant.approvalId } }) });
assert.equal(task.status.state, TaskState.TASK_STATE_COMPLETED);
const result = artifactData(task);
const child = await consumer.getTask({ id: result.consumerTaskId });
assert.equal(child.status.state, TaskState.TASK_STATE_COMPLETED);
console.log(`Producer task: ${task.id} -> COMPLETED`);
console.log(`Consumer task: ${child.id} -> COMPLETED`);
console.log(`Transaction: ${result.transaction.id}`);
console.log(`Budget spent: ${result.consumerResult.budget.spent}; Analytics expenses: ${result.consumerResult.analytics.totalExpenses}`);
const failed = await producer.sendMessage({ message: taskMessage({ skill: 'publish_arbitrary_event' }) });
assert.equal(failed.status.state, TaskState.TASK_STATE_FAILED);
console.log(`Unknown skill task: ${failed.id} -> FAILED (expected)`);
await saveEvidence('a2a', { userId, task, consumerTask: child, failedTask: failed });
