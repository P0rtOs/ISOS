import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { readConfig } from '../shared/config.mjs';
import { ApprovalStore } from '../shared/permissions.mjs';
import { BudgetFlowClient } from '../shared/rest-client.mjs';
import { createToolRegistry } from '../shared/tool-registry.mjs';
import { createIntegrationApp, registerApprovalRoute, finishIntegrationApp, listen } from '../shared/http.mjs';
import { createBudgetMcpServer } from './registry.mjs';

const config = readConfig();
const approvals = new ApprovalStore();
const registry = createToolRegistry({ client: new BudgetFlowClient(config), approvals, config });
const handler = createMcpHandler(({ requestInfo }) => createBudgetMcpServer({
  registry, actorUserId: requestInfo.headers.get('x-budgetflow-user')
}), { responseMode: 'json' });
const nodeHandler = toNodeHandler(handler);
const app = createIntegrationApp(config);
registerApprovalRoute(app, approvals);
app.all('/mcp', (req, res) => void nodeHandler(req, res, req.body));
finishIntegrationApp(app);
listen(app, 8301, () => handler.close());
