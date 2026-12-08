import { readConfig } from '../shared/config.mjs';
import { ApprovalStore } from '../shared/permissions.mjs';
import { BudgetFlowClient } from '../shared/rest-client.mjs';
import { createToolRegistry } from '../shared/tool-registry.mjs';
import { createIntegrationApp, registerApprovalRoute, finishIntegrationApp, listen } from '../shared/http.mjs';
import { chatSchema } from '../shared/schemas.mjs';
import { IntegrationError } from '../shared/errors.mjs';
import { createModelAdapter } from './adapters.mjs';
import { runAgent } from './agent.mjs';

const config = readConfig();
const approvals = new ApprovalStore();
const registry = createToolRegistry({ client: new BudgetFlowClient(config), approvals, config });
const adapter = createModelAdapter(config);
const app = createIntegrationApp(config);
registerApprovalRoute(app, approvals);
app.get('/tools', (_req, res) => res.json({ tools: registry.definitions, provider: adapter.provider }));
app.post('/chat', async (req, res) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) throw new IntegrationError('INVALID_ARGUMENTS', 'Chat expects a bounded message and optional approvalId');
  res.json(await runAgent({ ...parsed.data, actorUserId: req.actorUserId, config, adapter, registry, approvals }));
});
finishIntegrationApp(app);
listen(app, 8300);
