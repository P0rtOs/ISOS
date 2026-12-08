import { z } from 'zod';
import { TaskState } from '@a2a-js/sdk';
import { readConfig } from '../shared/config.mjs';
import { BudgetFlowClient } from '../shared/rest-client.mjs';
import { ApprovalStore, assertOwner } from '../shared/permissions.mjs';
import { createToolRegistry } from '../shared/tool-registry.mjs';
import { toolSchemas, userIdSchema } from '../shared/schemas.mjs';
import { IntegrationError } from '../shared/errors.mjs';
import { startAgent, skill } from '../shared/a2a-server.mjs';
import { connectAgent, taskMessage, artifactData } from '../shared/a2a-client.mjs';

const config = readConfig();
const client = new BudgetFlowClient(config);
const approvals = new ApprovalStore();
const registry = createToolRegistry({ client, approvals, config });
const taskSchema = z.discriminatedUnion('skill', [
  z.object({ skill: z.literal('create_expense'), transaction: toolSchemas.create_transaction.extend({ type: z.literal('expense') }).strict() }).strict(),
  z.object({ skill: z.literal('get_transaction'), userId: userIdSchema, transactionId: z.string().uuid() }).strict()
]);

async function executeSkill(input, context) {
  const parsed = taskSchema.safeParse(input);
  if (!parsed.success) throw new IntegrationError('INVALID_TASK', 'Unknown or invalid Producer skill');
  const task = parsed.data;
  if (task.skill === 'get_transaction') {
    assertOwner(context.actorUserId, task.userId);
    const transaction = await client.getTransaction(task.transactionId);
    assertOwner(context.actorUserId, transaction.userId);
    return { agent: 'producer', transaction };
  }
  const receipt = await registry.execute('create_transaction', task.transaction, context);
  try {
    const consumer = await connectAgent(process.env.CONSUMER_URL || 'http://localhost:8303', config.accessToken, context.actorUserId);
    const result = await consumer.sendMessage({ message: taskMessage({ skill: 'inspect_transaction',
      userId: context.actorUserId, transactionId: receipt.transaction.id }) });
    if (result.status?.state !== TaskState.TASK_STATE_COMPLETED) throw new IntegrationError('CONSUMER_FAILED', 'Consumer task failed after the transaction was saved', 502);
    return { agent: 'producer', transaction: receipt.transaction, projectionReady: receipt.projections.ready,
      consumerTaskId: result.id, consumerResult: artifactData(result) };
  } catch (error) {
    // A2A is an additional workflow, not a SAGA compensation command.
    throw new IntegrationError('CONSUMER_FAILED', `Transaction ${receipt.transaction.id} was saved, but Consumer did not complete. Do not repeat the write.`, 502);
  }
}

startAgent({ role: 'producer', config, port: 8302, executeSkill, approvals,
  skills: [skill('create_expense', 'Create one approved expense and ask Consumer to inspect it through A2A'), skill('get_transaction', 'Read a transaction owned by the selected user')] });
