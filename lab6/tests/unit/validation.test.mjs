import { test } from 'node:test';
import assert from 'node:assert/strict';
import { date, money, month, uuid } from '../../shared/validation.mjs';
import { validate } from '../../services/transaction-service/src/service.mjs';

test('Money stays decimal text, including the NUMERIC(12,2) boundary', () => {
  assert.equal(money('0.01'), '0.01');
  assert.equal(money('850'), '850.00');
  assert.equal(money('1.2'), '1.20');
  assert.equal(money('9999999999.99'), '9999999999.99');
  for (const invalid of [0.1, 850, '0', '0.00', '-1', '01.00', '1e3', '0.001', '10000000000.00', NaN, null, {}, ' 1.00']) {
    assert.throws(() => money(invalid), { status: 400 });
  }
});
test('Calendar validation rejects impossible dates and malformed queries', () => {
  assert.equal(date('2024-02-29'), '2024-02-29');
  for (const invalid of ['2026-02-29', '2026-04-31', '2026-13-01', '0000-01-01', '2026-10-22T12:00:00Z']) assert.throws(() => date(invalid));
  for (const invalid of ['2026-00', '2026-13', ['2026-10'], null]) assert.throws(() => month(invalid));
  assert.throws(() => uuid('not-an-id'));
});
test('Transaction patches cannot mutate ownership or accept empty/unknown payloads', () => {
  assert.deepEqual(validate({ amount: '0.1' }, true), { amount: '0.10' });
  for (const invalid of [{}, { userId: 'anything' }, { version: 2 }, [], null, { description: false }, { currency: 'USD' }]) {
    assert.throws(() => validate(invalid, true), { status: 400 });
  }
});
