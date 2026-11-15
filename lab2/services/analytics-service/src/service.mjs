import * as v from '../../../shared/validation.mjs';
import { transaction } from '../../../shared/db.mjs';
import { log } from '../../../shared/log.mjs';
import * as repository from './repository.mjs';
export async function handle(pool, event) {
  v.transactionEvent(event);
  await transaction(pool, client => repository.applyEvent(client, event));
  log('Statistics updated', { eventId: event.eventId, userId: event.data.userId });
}
export async function summary(pool, query) {
  return repository.summary(pool, v.uuid(query.userId, 'userId'), v.month(query.month));
}
