import assert from 'node:assert/strict';
import { api, user, expense } from '../tests/helpers.mjs';
const u = await user('Scaling Demo');
const created = [];
for (const amount of ['10.10', '20.20', '30.30']) created.push(await expense(u.id, amount));
const distribution = {};
const readers = new Set();
for (let i = 0; i < 30; i++) {
  const debug = (await api('GET', '/api/transactions/debug/instance')).body;
  distribution[debug.instanceId] = (distribution[debug.instanceId] || 0) + 1;
  const result = await api('GET', `/api/transactions?userId=${u.id}`);
  readers.add(result.instanceId);
  assert.deepEqual(new Set(result.body.map(t => t.id)), new Set(created.map(t => t.id)));
}
assert.equal(Object.keys(distribution).length, 3, 'Start three replicas before the scale test');
assert.equal(readers.size, 3, 'Must read shared records through every replica');
console.log(JSON.stringify({ requests: 30, distribution, sharedDataReaders: [...readers], transactionsVisibleOnEveryReplica: created.length }, null, 2));
