import assert from 'node:assert/strict';
import { BudgetFlowClient } from '../../integrations/shared/rest-client.mjs';
import { prepareDemo, approve, headers, urls, config } from './support.mjs';
import { verifyFinancialState } from './verify-financial-state.mjs';

/** Run an actual natural-language request against the container's local LLM, then verify API and SQL facts. */
export async function runOllamaScenario() {
  const catalogResponse = await fetch(`${urls.llm}/tools`, { headers: headers('5b59be66-5b75-477b-b5a2-471d228c7c9b') });
  assert.equal(catalogResponse.status, 200);
  const catalog = await catalogResponse.json();
  assert.equal(catalog.provider, 'ollama', 'This scenario requires real Ollama; mock and paid providers are not accepted');
  const { userId, transaction } = await prepareDemo();
  const grant = await approve('llm', userId, transaction);
  const message = `Для користувача ${userId} спочатку отримай бюджет за жовтень 2026 року. Потім створи одну погоджену витрату 250.00 грн на продукти, використовуючи точні поля погодження. Після створення окремо прочитай оновлений бюджет і фінансову статистику за 2026-10. Повідом фактичні витрати та залишок. Виконуй дії послідовно, кожний наступний виклик після результату попереднього.`;
  const response = await fetch(`${urls.llm}/chat`, { method: 'POST', headers: headers(userId),
    body: JSON.stringify({ message, approvalId: grant.approvalId }), signal: AbortSignal.timeout(600000) });
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  assert.equal(result.provider, 'ollama'); assert.equal(result.realModel, true);
  assert.equal(result.status, 'completed', `Model did not complete: ${JSON.stringify(result)}`);
  assert.ok(result.trace.every(call => call.ok), 'Every model-selected tool must pass validation and execution');
  const names = result.trace.map(call => call.tool);
  const createIndex = names.indexOf('create_transaction');
  assert.ok(createIndex > 0 && names.slice(0, createIndex).includes('get_budget'), 'Model must read the budget before writing');
  assert.equal(names.filter(name => name === 'create_transaction').length, 1);
  assert.ok(names.slice(createIndex + 1).includes('get_budget'), 'Model must re-read the budget after creating');
  assert.ok(names.slice(createIndex + 1).includes('get_analytics'), 'Model must read analytics after creating');
  assert.equal(new Set(result.trace.map(call => call.modelCall)).size, result.trace.length,
    'Each tool decision must come from a separate model response after the preceding result');
  const created = result.trace[createIndex].result.data;
  assert.equal(created.projections.ready, true);
  assert.equal(result.trace.slice(0, createIndex).find(call => call.tool === 'get_budget').result.data.spent, '0.00');
  assert.equal(result.trace.slice(createIndex + 1).find(call => call.tool === 'get_budget').result.data.spent, '250.00');
  assert.equal(result.trace.slice(createIndex + 1).find(call => call.tool === 'get_analytics').result.data.totalExpenses, '250.00');
  const client = new BudgetFlowClient(config);
  const [transactions, budget, analytics] = await Promise.all([
    client.listTransactions(userId, '2026-10'), client.getBudget(userId, '2026-10'), client.getAnalytics(userId, '2026-10')
  ]);
  assert.equal(transactions.length, 1); assert.equal(transactions[0].id, created.transaction.id);
  assert.equal(budget.spent, '250.00'); assert.equal(budget.remaining, '750.00');
  assert.equal(analytics.totalExpenses, '250.00'); assert.equal(analytics.transactionCount, 1);
  assert.ok(result.usage.inputTokens > 0 && result.usage.outputTokens > 0);
  assert.equal(result.estimatedCostUsd, 0);
  return { userId, message, ...result, actualState: { transactions, budget, analytics },
    postgres: verifyFinancialState(userId, created.transaction.id) };
}
