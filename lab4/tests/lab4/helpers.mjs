import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { taskMessage, connectAgent } from '../../integrations/shared/a2a-client.mjs';

process.loadEnvFile(new URL('../../.env', import.meta.url));
export const root = fileURLToPath(new URL('../../', import.meta.url));
export const backend = process.env.BASE_URL || 'http://localhost:8280';
export const endpoints = { llm: 'http://localhost:8300', mcp: 'http://localhost:8301', producer: 'http://localhost:8302', consumer: 'http://localhost:8303' };
export const token = process.env.LAB4_ACCESS_TOKEN;

export function headers(userId) { return { Authorization: `Bearer ${token}`, 'X-BudgetFlow-User': userId, 'Content-Type': 'application/json' }; }

export async function rest(method, path, body) {
  const response = await fetch(`${backend}${path}`, { method, headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Fixture REST ${method} ${path} returned ${response.status}`);
  return response.json();
}

export async function fixture() {
  const user = await rest('POST', '/api/users', { name: 'Lab4 user', email: `lab4-${randomUUID()}@example.com` });
  await rest('POST', '/api/budgets', { userId: user.id, month: '2026-10', totalLimit: '1000.00', currency: 'UAH' });
  const transaction = { userId: user.id, type: 'expense', amount: '250.00', currency: 'UAH', categoryId: 'food', date: '2026-10-22', description: 'Operator approved groceries' };
  return { userId: user.id, transaction };
}

export async function approve(service, userId, transaction) {
  const response = await fetch(`${endpoints[service]}/approvals`, { method: 'POST', headers: headers(userId), body: JSON.stringify({ transaction }) });
  if (response.status !== 201) throw new Error(`Approval failed: HTTP ${response.status}`);
  return response.json();
}

export async function connectMcp(userId) {
  const client = new Client({ name: 'budgetflow-lab4-tests', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${endpoints.mcp}/mcp`), { requestInit: { headers: headers(userId) } });
  await client.connect(transport);
  return client;
}

export async function sendTask(service, userId, input) {
  const client = await connectAgent(endpoints[service], token, userId);
  return client.sendMessage({ message: taskMessage(input) });
}
