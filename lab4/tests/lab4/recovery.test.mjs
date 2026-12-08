import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { TaskState } from '@a2a-js/sdk';
import { fixture, approve, sendTask, rest, root } from './helpers.mjs';

test('Unavailable A2A Consumer fails the task without hiding or repeating the saved expense', { timeout: 120000 }, async () => {
  const f = await fixture(); const grant = await approve('producer', f.userId, f.transaction);
  const command = { skill: 'create_expense', transaction: { ...f.transaction, approvalId: grant.approvalId } };
  function docker(args) { execFileSync('docker', ['compose', ...args], { cwd: root, stdio: 'pipe', timeout: 60000 }); }
  try {
    docker(['stop', 'a2a-consumer']);
    const task = await sendTask('producer', f.userId, command);
    assert.equal(task.status.state, TaskState.TASK_STATE_FAILED);
    const transactions = await rest('GET', `/api/transactions?userId=${f.userId}`);
    assert.equal(transactions.length, 1); assert.equal(transactions[0].amount, '250.00');
    assert.equal((await sendTask('producer', f.userId, command)).status.state, TaskState.TASK_STATE_FAILED);
    assert.equal((await rest('GET', `/api/transactions?userId=${f.userId}`)).length, 1);
  } finally {
    docker(['up', '-d', '--no-deps', '--wait', 'a2a-consumer']);
  }
});
