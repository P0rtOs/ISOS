import * as v from '../../../shared/validation.mjs';
import { log } from '../../../shared/log.mjs';
import * as repository from './repository.mjs';
export async function handle(pool, event) {
  v.object(event); v.uuid(event.eventId, 'eventId');
  v.requireValue(['BudgetThresholdReached', 'BudgetLimitExceeded'].includes(event.eventType), 'Unknown budget event');
  const data = v.object(event.data);
  v.uuid(data.userId, 'userId'); v.month(data.month);
  v.requireValue([80, 100].includes(data.threshold), 'Unknown threshold');
  const message = event.eventType === 'BudgetLimitExceeded'
    ? `Budget limit exceeded for ${data.month}: ${data.usagePercent}%`
    : `Budget threshold ${data.threshold}% reached for ${data.month}: ${data.usagePercent}%`;
  const created = await repository.create(pool, event, message);
  log(created ? 'Notification created' : 'Duplicate notification ignored', { eventId: event.eventId, eventType: event.eventType, userId: data.userId });
}
export async function list(pool, query) {
  return repository.list(pool, query.userId === undefined ? null : v.uuid(query.userId, 'userId'), query.month === undefined ? null : v.month(query.month));
}
