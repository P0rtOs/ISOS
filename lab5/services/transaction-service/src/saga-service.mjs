import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import * as v from '../../../shared/validation.mjs';
import { transaction } from '../../../shared/db.mjs';
import { enqueue } from '../../../shared/outbox.mjs';
import { log } from '../../../shared/log.mjs';
import { validate, validateUser } from './service.mjs';
import * as transactions from './repository.mjs';
import * as repository from './saga-repository.mjs';

export function sagaOptions(input) {
  v.object(input);
  const { failureMode = 'none', ...financialInput } = input;
  v.requireValue(['none', 'reject', 'timeout'].includes(failureMode), 'failureMode must be none, reject or timeout');
  if (failureMode !== 'none' && process.env.SAGA_DEMO_FAILURES_ENABLED !== 'true') {
    throw new v.HttpError(403, 'Demonstration failures are disabled');
  }
  return { failureMode, value: validate(financialInput) };
}

function timeoutMs() {
  const value = Number(process.env.SAGA_TIMEOUT_MS || 15000);
  if (!Number.isSafeInteger(value) || value < 1000 || value > 3600000) throw new Error('SAGA_TIMEOUT_MS must be 1000..3600000');
  return value;
}

export async function create(pool, input, requestId) {
  const { failureMode, value } = sagaOptions(input);
  if (!await transactions.categoryExists(pool, value.categoryId)) throw new v.HttpError(400, 'Category does not exist');
  await validateUser(value.userId, requestId);
  return transaction(pool, async client => {
    const result = await transactions.insert(client, randomUUID(), value);
    const sagaId = randomUUID();
    const { id, ...snapshot } = result;
    const event = await enqueue(client, 'TransactionCreated', 'transaction.created',
      { transactionId: id, ...snapshot, sagaId, sagaFailureMode: failureMode });
    await repository.create(client, sagaId, result, failureMode, timeoutMs(), event.eventId);
    log('Saga started', { sagaId, transactionId: id, eventId: event.eventId, requestId });
    return repository.find(client, sagaId);
  });
}

export async function find(pool, sagaId) {
  const row = await repository.find(pool, v.uuid(sagaId, 'sagaId'));
  if (!row) throw new v.HttpError(404, 'Saga not found');
  return row;
}

async function compensate(client, saga, reason) {
  if (saga.status !== 'pending') return;
  const current = await transactions.find(client, saga.transactionId, true);
  // Pending saga records are protected from PATCH/DELETE; missing data is an invariant violation.
  if (!current) throw new Error(`Pending saga ${saga.sagaId} has no transaction`);
  await transactions.remove(client, current.id);
  const { id, ...snapshot } = current;
  const event = await enqueue(client, 'TransactionCompensated', 'transaction.compensated', {
    transactionId: id, ...snapshot, version: current.version + 1, sagaId: saga.sagaId, reason
  });
  await repository.markCompensating(client, saga.sagaId, reason, event.eventId);
  log('Saga source transaction deleted; compensation queued', { sagaId: saga.sagaId, transactionId: id, eventId: event.eventId, reason });
}

export function validateResult(event) {
  v.object(event); v.uuid(event.eventId, 'eventId');
  v.requireValue(['SagaStepSucceeded', 'SagaStepFailed', 'SagaCompensationApplied'].includes(event.eventType), 'Unknown saga result');
  const data = v.object(event.data);
  v.uuid(data.sagaId, 'sagaId'); v.uuid(data.transactionId, 'transactionId');
  v.uuid(data.triggeringEventId, 'triggeringEventId');
  v.requireValue(repository.participants.includes(data.participant) && event.source === data.participant, 'Invalid saga participant/source');
  v.requireValue(Number.isSafeInteger(data.version) && data.version > 0, 'Invalid saga result version');
  if (event.eventType === 'SagaStepFailed') v.text(data.reason, 'reason', 500);
  return data;
}

export async function handle(pool, event) {
  const data = validateResult(event);
  await transaction(pool, async client => {
    const saga = await repository.find(client, data.sagaId, true);
    if (!saga) throw new v.HttpError(400, 'Saga result references an unknown saga');
    const compensation = event.eventType === 'SagaCompensationApplied';
    const expectedEventId = compensation ? saga.compensationEventId : saga.createEventId;
    const expectedVersion = saga.snapshot.version + (compensation ? 1 : 0);
    v.requireValue(data.transactionId === saga.transactionId && data.triggeringEventId === expectedEventId && data.version === expectedVersion, 'Saga result does not match its original command');
    if (!await repository.claimResult(client, event.eventId, saga.sagaId)) return;
    if (compensation) {
      if (saga.status === 'compensating') await repository.completeStep(client, saga.sagaId, data.participant, true);
    } else if (saga.status === 'pending') {
      if (saga.expired) await compensate(client, saga, 'timeout');
      else if (event.eventType === 'SagaStepFailed') await compensate(client, saga, data.reason);
      else await repository.completeStep(client, saga.sagaId, data.participant);
    }
    const result = await repository.find(client, saga.sagaId);
    log('Saga result processed', { sagaId: saga.sagaId, eventId: event.eventId, participant: data.participant, status: result.status });
  });
}

export function startTimeoutWorker(pool) {
  timeoutMs(); // Fail fast for invalid configuration.
  let stopped = false;
  const done = (async () => {
    while (!stopped) {
      try {
        await transaction(pool, async client => {
          for (const saga of await repository.expired(client)) await compensate(client, saga, 'timeout');
        });
      } catch (error) { log('Saga timeout worker will retry', { error: error.message }, 'warn'); }
      if (!stopped) await delay(250);
    }
  })();
  return async () => { stopped = true; await done; };
}
