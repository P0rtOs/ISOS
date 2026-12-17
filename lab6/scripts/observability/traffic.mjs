import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createIdentity, request } from '../../tests/security/fixtures.mjs';

export async function traffic({ seconds = 60, delayMs = 0, identity, signal } = {}) {
  identity ||= await createIdentity({ name: 'Lab6 Traffic' });
  const until = Date.now() + seconds * 1000;
  const instances = new Set();
  let count = 0;
  const started = Date.now();
  while (Date.now() < until && !signal?.aborted) {
    await Promise.all(Array.from({ length: 4 }, async () => {
      const response = await request(identity, 'GET', '/api/categories', undefined, delayMs ? { 'X-BudgetFlow-Demo-Delay-Ms': String(delayMs) } : {});
      await response.arrayBuffer();
      if (!response.ok) throw new Error(`Traffic returned ${response.status}`);
      instances.add(response.headers.get('x-instance-id')); count++;
    }));
    await delay(Math.max(0, 1000 - ((Date.now() - started) % 1000)));
  }
  console.log(JSON.stringify({ requests: count, instances: [...instances], delayMs }));
  return instances;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await traffic({ seconds: Number(process.argv[2] || 60), delayMs: Number(process.argv[3] || 0) });
