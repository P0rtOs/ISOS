import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sagaOptions, validateResult } from '../../services/transaction-service/src/saga-service.mjs';

const userId = '38a55520-124b-4b20-8d30-e68b4a2ec27a';
test('Failure injection is opt-in, validated and disabled by the configuration gate', () => {
  const previous = process.env.SAGA_DEMO_FAILURES_ENABLED;
  try {
    process.env.SAGA_DEMO_FAILURES_ENABLED = 'false';
    const body = { userId, type: 'expense', amount: '0.10', categoryId: 'food', date: '2026-10-27' };
    assert.equal(sagaOptions(body).failureMode, 'none');
    assert.throws(() => sagaOptions({ ...body, failureMode: 'reject' }), { status: 403 });
    process.env.SAGA_DEMO_FAILURES_ENABLED = 'true';
    assert.equal(sagaOptions({ ...body, failureMode: 'timeout' }).failureMode, 'timeout');
    assert.throws(() => sagaOptions({ ...body, failureMode: 'broken' }), { status: 400 });
  } finally {
    if (previous === undefined) delete process.env.SAGA_DEMO_FAILURES_ENABLED;
    else process.env.SAGA_DEMO_FAILURES_ENABLED = previous;
  }
});
test('SAGA replies require a known participant, matching source and a valid command reference', () => {
  const event = { eventId: userId, eventType: 'SagaStepSucceeded', source: 'budget-service', data: {
    sagaId: userId, transactionId: userId, triggeringEventId: userId, participant: 'budget-service', version: 1
  } };
  assert.equal(validateResult(event).version, 1);
  assert.throws(() => validateResult({ ...event, source: 'unknown' }), { status: 400 });
  assert.throws(() => validateResult({ ...event, data: { ...event.data, version: 0 } }), { status: 400 });
});
