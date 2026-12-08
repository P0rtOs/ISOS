import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { readConfig } from '../shared/config.mjs';
import { ApprovalStore } from '../shared/permissions.mjs';
import { BudgetFlowClient } from '../shared/rest-client.mjs';
import { createToolRegistry } from '../shared/tool-registry.mjs';
import { userIdSchema, financialSchema } from '../shared/schemas.mjs';
import { createBudgetMcpServer } from './registry.mjs';

const config = readConfig();
const actorUserId = userIdSchema.parse(process.env.LAB4_STDIO_USER_ID);
const approvals = new ApprovalStore();
if (process.env.LAB4_STDIO_APPROVAL_JSON) {
  const transaction = financialSchema.parse(JSON.parse(process.env.LAB4_STDIO_APPROVAL_JSON));
  console.error(JSON.stringify({ approval: approvals.issue(actorUserId, transaction) }));
}
const registry = createToolRegistry({ client: new BudgetFlowClient(config), approvals, config });
const handle = serveStdio(() => createBudgetMcpServer({ registry, actorUserId }));
process.once('SIGINT', () => void handle.close());
process.once('SIGTERM', () => void handle.close());
