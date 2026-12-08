import OpenAI from 'openai';
import { randomUUID } from 'node:crypto';
import { IntegrationError } from '../shared/errors.mjs';
import { OllamaModelAdapter } from './ollama-adapter.mjs';
export { OllamaModelAdapter } from './ollama-adapter.mjs';

/** Official Responses API adapter. Retries are disabled to keep call budgets explicit. */
export class OpenAIModelAdapter {
  provider = 'openai';
  constructor(config) {
    if (!config.apiKey) throw new IntegrationError('LLM_KEY_REQUIRED', 'Configure OPENAI_API_KEY before choosing the OpenAI provider', 503);
    this.config = config;
    this.client = new OpenAI({ apiKey: config.apiKey, timeout: 30000, maxRetries: 0 });
  }
  async respond(request) {
    try {
      const response = await this.client.responses.create({
        model: this.config.model, instructions: request.instructions, input: request.input,
        tools: request.tools, max_output_tokens: request.maxOutputTokens, parallel_tool_calls: false, store: false
      });
      return { output: response.output, text: response.output_text || '',
        usage: { inputTokens: response.usage?.input_tokens || 0, outputTokens: response.usage?.output_tokens || 0 } };
    } catch { throw new IntegrationError('LLM_PROVIDER_ERROR', 'The configured LLM provider request failed', 502); }
  }
}

/** Scripted decisions only; every selected tool still calls the real REST adapter. */
export class MockModelAdapter {
  provider = 'mock';
  async respond(request) {
    const { actorUserId, approval, month, message } = request.mockContext;
    const read = name => ({ name, arguments: { userId: actorUserId, month } });
    let plan;
    if (/get_user|ім.?я|профіль|profile/i.test(message)) plan = [{ name: 'get_user', arguments: { userId: actorUserId } }];
    else if (approval) plan = [read('get_budget'), { name: 'create_transaction', arguments: { ...approval.transaction, approvalId: approval.approvalId } }, read('get_budget'), read('get_analytics')];
    else plan = [read('get_budget'), read('get_analytics'), read('get_notifications')];
    const completed = request.input.filter(item => item.type === 'function_call_output').length;
    const next = plan[completed];
    if (next) return { output: [{ type: 'function_call', call_id: randomUUID(), name: next.name, arguments: JSON.stringify(next.arguments) }], usage: { inputTokens: 60, outputTokens: 30 } };
    const results = request.input.filter(item => item.type === 'function_call_output').map(item => JSON.parse(item.output));
    return { output: [], text: `Тестовий модельний адаптер завершив сценарій. Реальні результати API: ${JSON.stringify(results.at(-1))}`, usage: { inputTokens: 60, outputTokens: 50 } };
  }
}

export function createModelAdapter(config) {
  if (config.provider === 'ollama') return new OllamaModelAdapter(config);
  if (config.provider === 'mock') return new MockModelAdapter();
  if (config.provider === 'openai') return new OpenAIModelAdapter(config);
  throw new Error('LLM_PROVIDER must be ollama, mock or openai');
}
