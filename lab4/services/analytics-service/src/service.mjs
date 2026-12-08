import * as v from '../../../shared/validation.mjs';
import { transaction } from '../../../shared/db.mjs';
import { log } from '../../../shared/log.mjs';
import { enqueue } from '../../../shared/outbox.mjs';
import * as repository from './repository.mjs';
export async function projection(pool, transactionId, userId) {
  const value = await repository.projection(pool, v.uuid(transactionId, 'transactionId'), v.uuid(userId, 'userId'));
  if (!value) throw new v.HttpError(404, 'Projection not found');
  return value;
}
export async function handle(pool, event) {
  const data = v.transactionEvent(event);
  await transaction(pool, async client => {
    const changed = await repository.applyEvent(client, event);
    if (changed && data.sagaId && ['TransactionCreated', 'TransactionCompensated'].includes(event.eventType)) {
      const compensation = event.eventType === 'TransactionCompensated';
      await enqueue(client, compensation ? 'SagaCompensationApplied' : 'SagaStepSucceeded',
        compensation ? 'saga.compensation.applied' : 'saga.step.succeeded', {
          sagaId: data.sagaId, transactionId: data.transactionId, version: data.version,
          triggeringEventId: event.eventId, participant: 'analytics-service'
        });
    }
  });
  log('Statistics updated', { eventId: event.eventId, userId: event.data.userId });
}
export async function summary(pool, query) {
  return repository.summary(pool, v.uuid(query.userId, 'userId'), v.month(query.month));
}
