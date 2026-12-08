import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { readConfig } from '../../integrations/shared/config.mjs';
import { BudgetFlowClient } from '../../integrations/shared/rest-client.mjs';

process.loadEnvFile(new URL('../../.env', import.meta.url));
export const config = readConfig();
export const urls = { llm: 'http://localhost:8300', mcp: 'http://localhost:8301', producer: 'http://localhost:8302', consumer: 'http://localhost:8303' };
export const headers = userId => ({ Authorization: `Bearer ${config.accessToken}`, 'X-BudgetFlow-User': userId, 'Content-Type': 'application/json' });

/** Operator-only fixture creation; these are deliberately not exposed as LLM tools. */
export async function prepareDemo() {
  const backend = new BudgetFlowClient(config);
  const user = await backend.request('POST', '/api/users', { name: 'Lab4 Demo', email: `lab4-${randomUUID()}@example.com` });
  await backend.request('POST', '/api/budgets', { userId: user.id, month: '2026-10', totalLimit: '1000.00', currency: 'UAH' });
  return { userId: user.id, transaction: { userId: user.id, type: 'expense', amount: '250.00', currency: 'UAH', categoryId: 'food', date: '2026-10-22', description: 'Approved lab4 demo groceries' } };
}

export async function approve(service, userId, transaction) {
  const response = await fetch(`${urls[service]}/approvals`, { method: 'POST', headers: headers(userId), body: JSON.stringify({ transaction }) });
  if (response.status !== 201) throw new Error(`Operator approval failed: HTTP ${response.status}`);
  return response.json();
}

export async function saveEvidence(name, value) {
  const directory = new URL('../../.runtime/', import.meta.url);
  await mkdir(directory, { recursive: true });
  await writeFile(new URL(`lab4-${name}.json`, directory), JSON.stringify(value, null, 2));
  console.log(`Evidence: .runtime/lab4-${name}.json`);
}
