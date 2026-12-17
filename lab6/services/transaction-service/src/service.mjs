import { randomUUID } from 'node:crypto';
import * as v from '../../../shared/validation.mjs';
import { transaction } from '../../../shared/db.mjs';
import { enqueue } from '../../../shared/outbox.mjs';
import { log } from '../../../shared/log.mjs';
import * as repository from './repository.mjs';
import { assertMutable } from './saga-repository.mjs';
import { transactionServiceToken } from '../../../shared/service-token.mjs';
import { tracedFetch } from '../../../shared/trace.mjs';

export function validate(input, patch = false) {
  v.fields(input, patch ? ['type', 'amount', 'currency', 'categoryId', 'date', 'description'] : ['userId', 'type', 'amount', 'currency', 'categoryId', 'date', 'description']);
  if (patch) v.requireValue(Object.keys(input).length > 0, 'Patch must contain at least one field');
  const output = {};
  if (!patch) output.userId = v.uuid(input.userId, 'userId');
  if (!patch || 'type' in input) {
    v.requireValue(['income', 'expense'].includes(input.type), 'type must be income or expense');
    output.type = input.type;
  }
  if (!patch || 'amount' in input) output.amount = v.money(input.amount);
  if (!patch || 'currency' in input) output.currency = v.currency(input.currency);
  if (!patch || 'categoryId' in input) output.categoryId = v.text(input.categoryId, 'categoryId', 40);
  if (!patch || 'date' in input) output.date = v.date(input.date);
  if (!patch || 'description' in input) {
    v.requireValue(input.description === undefined || (typeof input.description === 'string' && input.description.length <= 500), 'description must be a string (max 500)');
    output.description = input.description || '';
  }
  return output;
}

export async function validateUser(userId, requestId) {
  const url = `${process.env.USER_SERVICE_URL || 'http://user-service:3000'}/internal/users/${userId}`;
  log('User validation started', { userId, url, requestId });
  try {
    const token = await transactionServiceToken();
    const response = await tracedFetch(url, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(Number(process.env.USER_SERVICE_TIMEOUT_MS || 3000)) });
    await response.arrayBuffer();
    if (response.status === 404) throw new v.HttpError(404, 'User not found');
    if (!response.ok) throw new v.HttpError(502, 'User Service returned an error');
    log('User validation successful', { userId, requestId });
  } catch (error) {
    log('User validation failed', { userId, requestId, error: error.message }, 'warn');
    if (error instanceof v.HttpError) throw error;
    throw new v.HttpError(503, 'User Service unavailable or timed out');
  }
}

async function checkCategory(client, id) {
  if (!await repository.categoryExists(client, id)) throw new v.HttpError(400, 'Category does not exist');
}
function eventData(value) { const { id, ...data } = value; return { transactionId: id, ...data }; }

export async function create(pool, input, requestId) {
  const value = validate(input);
  await checkCategory(pool, value.categoryId);
  await validateUser(value.userId, requestId);
  return transaction(pool, async client => {
    const result = await repository.insert(client, randomUUID(), value);
    const event = await enqueue(client, 'TransactionCreated', 'transaction.created', eventData(result));
    log('Transaction created', { transactionId: result.id, eventId: event.eventId, requestId });
    return result;
  });
}
export async function find(pool, id) {
  const value = await repository.find(pool, v.uuid(id));
  if (!value) throw new v.HttpError(404, 'Transaction not found');
  return value;
}
export async function update(pool, id, input) {
  v.uuid(id);
  const patch = validate(input, true);
  return transaction(pool, async client => {
    const current = await repository.find(client, id, true);
    if (!current) throw new v.HttpError(404, 'Transaction not found');
    if (!await assertMutable(client, id)) throw new v.HttpError(409, 'Wait for the transaction saga to finish');
    const value = { ...current, ...patch };
    await checkCategory(client, value.categoryId);
    const result = await repository.update(client, id, value);
    await enqueue(client, 'TransactionUpdated', 'transaction.updated', eventData(result));
    return result;
  });
}
export async function remove(pool, id) {
  v.uuid(id);
  await transaction(pool, async client => {
    const current = await repository.find(client, id, true);
    if (!current) throw new v.HttpError(404, 'Transaction not found');
    if (!await assertMutable(client, id)) throw new v.HttpError(409, 'Wait for the transaction saga to finish');
    await repository.remove(client, id);
    await enqueue(client, 'TransactionDeleted', 'transaction.deleted', eventData({ ...current, version: current.version + 1 }));
  });
}
export async function createCategory(pool, input) {
  v.fields(input, ['id', 'name']);
  const id = v.text(input.id, 'id', 40);
  v.requireValue(/^[a-z][a-z0-9-]*$/.test(id), 'Category id must be a lowercase slug');
  return repository.createCategory(pool, id, v.text(input.name, 'name', 100));
}
