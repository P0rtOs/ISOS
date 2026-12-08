import { randomUUID } from 'node:crypto';
import { IntegrationError } from '../shared/errors.mjs';

/** Translate the shared function-calling history into Ollama chat messages.
 * Tool text remains in role=tool; it never becomes a system instruction.
 */
export function ollamaMessages(instructions, input) {
  const messages = [{ role: 'system', content: instructions }];
  const names = new Map();
  for (const item of input) {
    if (item.type === 'function_call') {
      let previous = messages.at(-1);
      if (previous.role !== 'assistant') {
        previous = { role: 'assistant', content: '' }; messages.push(previous);
      }
      previous.tool_calls ??= [];
      previous.tool_calls.push({ type: 'function', function: { name: item.name, arguments: JSON.parse(item.arguments) } });
      names.set(item.call_id, item.name);
    } else if (item.type === 'function_call_output') {
      if (!names.has(item.call_id)) throw new IntegrationError('INVALID_TOOL_HISTORY', 'Tool result has no matching model call');
      messages.push({ role: 'tool', tool_name: names.get(item.call_id), content: item.output });
    } else if (item.role === 'user' || item.type === 'message') {
      const content = typeof item.content === 'string' ? item.content : item.content.map(part => part.text || '').join('');
      messages.push({ role: item.role, content });
    }
  }
  return messages;
}

/** Real local inference via Ollama's /api/chat. This adapter never selects tools in code. */
export class OllamaModelAdapter {
  provider = 'ollama';
  constructor(config, fetchImpl = fetch) { this.config = config; this.fetch = fetchImpl; }

  async request(path, body) {
    let response;
    try {
      response = await this.fetch(`${this.config.ollamaUrl}${path}`, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(this.config.ollamaTimeoutMs),
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      });
    } catch { throw new IntegrationError('OLLAMA_UNAVAILABLE', 'Local Ollama is unavailable or timed out; no cloud fallback was used', 503); }
    if (!response.ok) throw new IntegrationError('OLLAMA_HTTP_ERROR', `Local Ollama returned HTTP ${response.status}; check that the configured model is pulled`, 502);
    const raw = await response.text();
    if (raw.length > 1000000) throw new IntegrationError('OLLAMA_RESULT_LIMIT', 'Local model response is too large', 502);
    try { return JSON.parse(raw); } catch { throw new IntegrationError('OLLAMA_INVALID_RESPONSE', 'Local Ollama returned invalid JSON', 502); }
  }

  async respond(request) {
    const response = await this.request('/api/chat', {
      model: this.config.ollamaModel, stream: false, think: false, keep_alive: '5m',
      messages: ollamaMessages(request.instructions, request.input),
      tools: request.tools.map(({ name, description, parameters }) => {
        // Omit only the repeated dialect URI; every validation constraint is retained.
        const { $schema, ...schema } = parameters;
        return { type: 'function', function: { name, description, parameters: schema } };
      }),
      options: { temperature: 0, seed: 42, num_ctx: this.config.ollamaContextTokens, num_predict: request.maxOutputTokens }
    });
    if (response.done !== true || !response.message || response.message.role !== 'assistant'
        || typeof response.message.content !== 'string' || !Array.isArray(response.message.tool_calls ?? [])) {
      throw new IntegrationError('OLLAMA_INVALID_RESPONSE', 'Local model returned an invalid assistant message', 502);
    }
    // A truncated JSON tool call must never be executed as a financial operation.
    if (response.done_reason === 'length') throw new IntegrationError('OLLAMA_OUTPUT_LIMIT', 'Local model reached its output-token limit; no truncated call was executed', 422);
    const output = [];
    if (response.message.content) output.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: response.message.content }] });
    for (const call of response.message.tool_calls ?? []) {
      if (typeof call.function?.name !== 'string' || !call.function.arguments || typeof call.function.arguments !== 'object' || Array.isArray(call.function.arguments)) {
        throw new IntegrationError('OLLAMA_INVALID_RESPONSE', 'Local model returned an invalid tool call', 502);
      }
      output.push({ type: 'function_call', call_id: randomUUID(), name: call.function.name, arguments: JSON.stringify(call.function.arguments) });
    }
    return { output, text: response.message.content,
      usage: { inputTokens: response.prompt_eval_count, outputTokens: response.eval_count } };
  }
}
