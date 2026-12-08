import { IntegrationError } from './errors.mjs';

/** Read bounded integer settings; invalid configuration fails at startup. */
function integer(env, name, fallback, min, max) {
  const value = Number(env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}
function price(env, name) {
  const value = Number(env[name] || 0);
  if (!Number.isFinite(value) || value < 0) throw new Error(`Invalid ${name}`);
  return value;
}

/** Configuration is operator-owned; model arguments cannot change these URLs. */
export function readConfig(env = process.env) {
  const backend = new URL(env.BUDGETFLOW_BASE_URL || 'http://localhost:8280');
  if (!['http:', 'https:'].includes(backend.protocol) || backend.username || backend.password
      || !['localhost', '127.0.0.1', 'traefik'].includes(backend.hostname) || backend.search || backend.hash || backend.pathname !== '/') {
    throw new Error('BUDGETFLOW_BASE_URL must be a local BudgetFlow origin');
  }
  const ollama = new URL(env.OLLAMA_BASE_URL || 'http://localhost:11434');
  if (!['http:', 'https:'].includes(ollama.protocol) || ollama.username || ollama.password
      || !['localhost', '127.0.0.1', 'ollama', 'host.docker.internal'].includes(ollama.hostname)
      || ollama.search || ollama.hash || ollama.pathname !== '/') {
    throw new Error('OLLAMA_BASE_URL must be a local Ollama origin');
  }
  const ollamaModel = env.OLLAMA_MODEL || 'qwen3:4b-instruct-2507-q4_K_M';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,100}$/.test(ollamaModel) || /cloud/i.test(ollamaModel)) {
    throw new Error('OLLAMA_MODEL must be a local model, without a cloud tag');
  }
  return {
    backendUrl: backend.origin,
    accessToken: env.LAB4_ACCESS_TOKEN || '',
    provider: env.LLM_PROVIDER || 'ollama',
    ollamaUrl: ollama.origin,
    ollamaModel,
    ollamaTimeoutMs: integer(env, 'OLLAMA_TIMEOUT_MS', 120000, 1000, 300000),
    ollamaContextTokens: integer(env, 'OLLAMA_CONTEXT_TOKENS', 8192, 2048, 32768),
    model: env.OPENAI_MODEL || 'gpt-4.1-mini',
    apiKey: env.OPENAI_API_KEY || '',
    promptMode: env.LLM_PROMPT_MODE || 'non-reasoning',
    maxModelCalls: integer(env, 'LLM_MAX_MODEL_CALLS', 6, 1, 20),
    maxToolCalls: integer(env, 'LLM_MAX_TOOL_CALLS', 8, 1, 30),
    maxOutputTokens: integer(env, 'LLM_MAX_OUTPUT_TOKENS', 1200, 32, 8000),
    maxTotalTokens: integer(env, 'LLM_MAX_TOTAL_TOKENS', 16000, 128, 100000),
    maxHistoryChars: integer(env, 'LLM_MAX_HISTORY_CHARS', 24000, 256, 200000),
    maxResultChars: integer(env, 'LLM_MAX_RESULT_CHARS', 10000, 512, 40000),
    requestTimeoutMs: integer(env, 'LAB4_HTTP_TIMEOUT_MS', 5000, 100, 30000),
    projectionTimeoutMs: integer(env, 'LAB4_PROJECTION_TIMEOUT_MS', 20000, 500, 60000),
    inputPricePerMillion: price(env, 'LLM_INPUT_USD_PER_MILLION'),
    outputPricePerMillion: price(env, 'LLM_OUTPUT_USD_PER_MILLION')
  };
}

export function requireToken(config) {
  if (config.accessToken.length < 24) throw new IntegrationError('CONFIGURATION', 'Run scripts/setup.ps1 to configure a local access token', 503);
}
