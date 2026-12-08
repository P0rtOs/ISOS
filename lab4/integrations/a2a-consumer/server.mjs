import { z } from 'zod';
import { readConfig } from '../shared/config.mjs';
import { BudgetFlowClient } from '../shared/rest-client.mjs';
import { ApprovalStore, assertOwner } from '../shared/permissions.mjs';
import { createToolRegistry } from '../shared/tool-registry.mjs';
import { userIdSchema, monthSchema, toMinor } from '../shared/schemas.mjs';
import { IntegrationError } from '../shared/errors.mjs';
import { startAgent, skill } from '../shared/a2a-server.mjs';

const config = readConfig();
const client = new BudgetFlowClient(config);
const registry = createToolRegistry({ client, approvals: new ApprovalStore(), config });
const taskSchema = z.discriminatedUnion('skill', [
  z.object({ skill: z.literal('review_budget'), userId: userIdSchema, month: monthSchema }).strict(),
  z.object({ skill: z.literal('inspect_transaction'), userId: userIdSchema, transactionId: z.string().uuid() }).strict()
]);

async function executeSkill(input, context) {
  const parsed = taskSchema.safeParse(input);
  if (!parsed.success) throw new IntegrationError('INVALID_TASK', 'Unknown or invalid Consumer skill');
  const task = parsed.data;
  assertOwner(context.actorUserId, task.userId);
  let transaction = null;
  if (task.skill === 'inspect_transaction') {
    transaction = await client.getTransaction(task.transactionId);
    assertOwner(context.actorUserId, transaction.userId);
  }
  const month = transaction ? transaction.date.slice(0, 7) : task.month;
  const [budget, analytics] = await Promise.all([
    registry.execute('get_budget', { userId: task.userId, month }, context),
    registry.execute('get_analytics', { userId: task.userId, month }, context)
  ]);
  return { agent: 'consumer', transactionId: transaction?.id || null, budget, analytics,
    thresholdReached: toMinor(budget.spent) * 100n >= toMinor(budget.totalLimit) * 80n };
}

startAgent({ role: 'consumer', config, port: 8303, executeSkill,
  skills: [skill('review_budget', 'Read monthly budget and statistics'), skill('inspect_transaction', 'Inspect a saved transaction and its monthly projections')] });
