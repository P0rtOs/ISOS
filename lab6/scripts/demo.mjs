import { mkdir, writeFile } from 'node:fs/promises';
import { waitHealthy, user, budget, expense, state, eventually } from '../tests/helpers.mjs';
await waitHealthy();
const u = await user('Demo User'); await budget(u.id); const operation = await expense(u.id);
const result = await eventually(() => state(u.id), s => s.budget.usagePercent === '85.00' && s.summary.totalExpenses === '850.00' && s.notifications.length === 1);
await mkdir(new URL('../.runtime', import.meta.url), { recursive: true });
const output = JSON.stringify({ user: u, transaction: operation, state: result }, null, 2);
await writeFile(new URL('../.runtime/demo-state.json', import.meta.url), output);
console.log(output);
