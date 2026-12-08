import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from '../helpers.mjs';
import { readConfig } from '../../../integrations/shared/config.mjs';
import { BudgetFlowClient } from '../../../integrations/shared/rest-client.mjs';
import { ApprovalStore } from '../../../integrations/shared/permissions.mjs';
import { createToolRegistry } from '../../../integrations/shared/tool-registry.mjs';
import { OpenAIModelAdapter } from '../../../integrations/llm-client/adapters.mjs';
import { runAgent } from '../../../integrations/llm-client/agent.mjs';

const liveEnabled = process.env.LAB4_RUN_LIVE_LLM === 'true' && Boolean(process.env.OPENAI_API_KEY);
test('Live OpenAI selects a tool and reads actual BudgetFlow data', {
  skip: liveEnabled ? false : 'Requires explicit LAB4_RUN_LIVE_LLM=true and OPENAI_API_KEY; no external LLM call was made', timeout: 120000
}, async () => {
  const f = await fixture(); const config = { ...readConfig(), provider: 'openai' };
  const approvals = new ApprovalStore(); const registry = createToolRegistry({ client: new BudgetFlowClient(config), approvals, config });
  const result = await runAgent({ message: `Прочитай бюджет користувача ${f.userId} за 2026-10 через get_budget і коротко назви ліміт.`, actorUserId: f.userId,
    config, adapter: new OpenAIModelAdapter(config), registry, approvals });
  assert.equal(result.realModel, true); assert.equal(result.status, 'completed');
  assert.ok(result.trace.some(call => call.tool === 'get_budget' && call.ok));
});
