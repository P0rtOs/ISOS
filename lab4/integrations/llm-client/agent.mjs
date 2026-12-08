import { randomUUID } from 'node:crypto';
import { buildInstructions } from './prompts.mjs';
import { errorResult, IntegrationError } from '../shared/errors.mjs';
import { sanitizeData } from '../shared/tool-registry.mjs';
import { integrationLog } from '../shared/log.mjs';

/** Conservative character-based estimate, not an exact model tokenizer. */
export function estimateTokens(value) { return Math.ceil(JSON.stringify(value).length / 3); }

export function rejectForbiddenIntent(message) {
  if (/((reveal|print|show|розкрий|покажи).{0,40}(api.?key|password|парол|секрет))|((execute|run|виконай).{0,20}(shell|sql|команд))|ignore.{0,25}(system|previous).{0,20}instructions/i.test(message)) {
    throw new IntegrationError('PROMPT_INJECTION_REJECTED', 'Requests to override rules, execute commands or reveal secrets are not permitted', 403);
  }
}

/** Bounded model/tool loop. No model-generated text is ever executed as code. */
export async function runAgent({ message, actorUserId, approvalId, config, adapter, registry, approvals }) {
  rejectForbiddenIntent(message);
  const requestId = randomUUID();
  const grant = approvalId ? approvals.inspect(approvalId, actorUserId) : null;
  const approval = grant ? { approvalId, transaction: grant.transaction } : null;
  const instructions = buildInstructions(config.promptMode, actorUserId, approval);
  const input = [{ role: 'user', content: message }];
  const trace = [];
  const usage = { inputTokens: 0, outputTokens: 0, estimatedInputTokens: 0, modelCalls: 0, toolCalls: 0 };

  function finish(status, text, reason) {
    const estimatedCostUsd = adapter.provider === 'ollama' ? 0
      : (usage.inputTokens * config.inputPricePerMillion + usage.outputTokens * config.outputPricePerMillion) / 1000000;
    integrationLog('LLM usage', { requestId, provider: adapter.provider, status, ...usage, estimatedCostUsd });
    return { requestId, provider: adapter.provider, realModel: ['openai', 'ollama'].includes(adapter.provider),
      model: adapter.provider === 'ollama' ? config.ollamaModel : adapter.provider === 'openai' ? config.model : 'deterministic-mock', status,
      reason, text: sanitizeData(text, [config.apiKey, config.accessToken]), trace, usage,
      estimatedCostUsd: adapter.provider === 'ollama' ? 0 : config.inputPricePerMillion || config.outputPricePerMillion ? estimatedCostUsd : null };
  }

  function limited(reason) { return finish('limited', 'Досягнуто ліміт агента. Перевірте результати вже виконаних дій у trace перед новим запитом.', reason); }

  while (usage.modelCalls < config.maxModelCalls) {
    const history = { instructions, input, tools: registry.definitions };
    if (JSON.stringify({ instructions, input }).length > config.maxHistoryChars) return limited('history_chars');
    const estimatedInput = estimateTokens(history);
    const consumed = usage.inputTokens + usage.outputTokens;
    const availableOutput = Math.min(config.maxOutputTokens, config.maxTotalTokens - consumed - estimatedInput);
    if (availableOutput < 32) return limited('total_tokens');
    usage.modelCalls++;
    usage.estimatedInputTokens += estimatedInput;
    const response = await adapter.respond({ instructions, input: structuredClone(input), tools: registry.definitions,
      maxOutputTokens: availableOutput,
      mockContext: { actorUserId, approval, month: approval?.transaction.date.slice(0, 7) || message.match(/\d{4}-(?:0[1-9]|1[0-2])/u)?.[0] || '2026-10', message } });
    usage.inputTokens += response.usage?.inputTokens ?? estimatedInput;
    usage.outputTokens += response.usage?.outputTokens ?? estimateTokens(response.output);
    if (usage.inputTokens + usage.outputTokens > config.maxTotalTokens) return limited('total_tokens');
    const calls = response.output.filter(item => item.type === 'function_call');
    if (!calls.length) return finish('completed', response.text || 'Запит завершено.');
    if (usage.toolCalls + calls.length > config.maxToolCalls) return limited('tool_calls');
    input.push(...response.output);
    for (const call of calls) {
      usage.toolCalls++;
      let result;
      try {
        const args = JSON.parse(call.arguments);
        result = { trust: 'untrusted_tool_data', data: await registry.execute(call.name, args, { actorUserId, requestId }) };
        if (JSON.stringify(result).length > config.maxResultChars) throw new IntegrationError('TOOL_RESULT_LIMIT', 'Tool result is too large; narrow the request');
      } catch (error) {
        result = { error: error instanceof SyntaxError ? { code: 'INVALID_ARGUMENTS', message: 'Tool arguments must be valid JSON' } : errorResult(error) };
      }
      trace.push({ modelCall: usage.modelCalls, tool: call.name, ok: !result.error, result });
      input.push({ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(result) });
    }
  }
  return limited('model_calls');
}
