import * as v from '../../../shared/validation.mjs';
import { transaction } from '../../../shared/db.mjs';
import { enqueue } from '../../../shared/outbox.mjs';
import { log } from '../../../shared/log.mjs';
import { deadLetter } from '../../../shared/broker.mjs';
import * as repository from './repository.mjs';

async function recalculate(client, userId) {
  for (const row of await repository.refresh(client, userId)) {
    const data = { budgetId: row.id, userId: row.userId, month: row.month, currency: row.currency,
      spent: row.spent, totalLimit: row.totalLimit, usagePercent: row.usagePercent };
    if (row.hit80 && !row.notified_80) await enqueue(client, 'BudgetThresholdReached', 'budget.threshold.reached', { ...data, threshold: 80 });
    if (row.hit100 && !row.notified_100) await enqueue(client, 'BudgetThresholdReached', 'budget.threshold.reached', { ...data, threshold: 100 });
    if (row.exceeded && !row.notified_exceeded) await enqueue(client, 'BudgetLimitExceeded', 'budget.limit.exceeded', { ...data, threshold: 100 });
    await repository.markThresholds(client, row);
    log('Budget usage updated', { userId, month: row.month, spent: row.spent, usagePercent: row.usagePercent });
  }
}
export async function create(pool, input) {
  v.fields(input, ['userId', 'month', 'totalLimit', 'currency']);
  const value = { userId: v.uuid(input.userId, 'userId'), month: v.month(input.month), totalLimit: v.money(input.totalLimit, 'totalLimit'), currency: v.currency(input.currency) };
  return transaction(pool, async client => {
    await repository.lockUser(client, value.userId);
    await repository.create(client, value);
    await recalculate(client, value.userId);
    return repository.find(client, value.userId, value.month);
  });
}
export async function find(pool, userId, month) {
  const value = await repository.find(pool, v.uuid(userId, 'userId'), v.month(month));
  if (!value) throw new v.HttpError(404, 'Budget not found');
  return value;
}
/** A read-only receipt identifies the exact event applied by this participant. */
export async function projection(pool, transactionId, userId) {
  const value = await repository.projection(pool, v.uuid(transactionId, 'transactionId'), v.uuid(userId, 'userId'));
  if (!value) throw new v.HttpError(404, 'Projection not found');
  return value;
}
export async function handle(pool, event) {
  const data = v.transactionEvent(event);
  const controlledFailure = event.eventType === 'TransactionCreated' && data.sagaId
    && ['reject', 'timeout'].includes(data.sagaFailureMode) && process.env.SAGA_DEMO_FAILURES_ENABLED === 'true';
  try {
    await transaction(pool, async client => {
      await repository.lockUser(client, data.userId);
      if (!await repository.applyEvent(client, event)) {
        log('Duplicate or stale transaction event ignored', { eventId: event.eventId, transactionId: data.transactionId });
        return;
      }
      await recalculate(client, data.userId);
      // The projection, budget totals, threshold flags and any outbox inserts above
      // really exist in this SQL transaction. Throwing rolls every one of them back.
      if (controlledFailure) throw new DemoBudgetFailure();
      if (data.sagaId && ['TransactionCreated', 'TransactionCompensated'].includes(event.eventType)) {
        const compensation = event.eventType === 'TransactionCompensated';
        await enqueue(client, compensation ? 'SagaCompensationApplied' : 'SagaStepSucceeded',
          compensation ? 'saga.compensation.applied' : 'saga.step.succeeded', {
            sagaId: data.sagaId, transactionId: data.transactionId, version: data.version,
            triggeringEventId: event.eventId, participant: 'budget-service'
          });
      }
    });
  } catch (error) {
    if (!(error instanceof DemoBudgetFailure)) throw error;
    log('Budget local transaction rolled back after controlled failure', { sagaId: data.sagaId, eventId: event.eventId, error: error.message }, 'warn');
    // A NEW transaction records the outcome only after the failed one rolled back.
    // Database outages during this step propagate and the broker requeues safely.
    await transaction(pool, async client => {
      if (await repository.recordSagaFailure(client, event, error.message) && data.sagaFailureMode !== 'timeout') {
        await enqueue(client, 'SagaStepFailed', 'saga.step.failed', {
          sagaId: data.sagaId, transactionId: data.transactionId, version: data.version,
          triggeringEventId: event.eventId, participant: 'budget-service', reason: error.message
        });
      }
    });
    return deadLetter;
  }
}

class DemoBudgetFailure extends Error {
  constructor() { super('demo: Budget Service rejected the consumer write'); }
}
