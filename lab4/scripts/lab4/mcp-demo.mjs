import assert from 'node:assert/strict';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { prepareDemo, approve, headers, urls, saveEvidence } from './support.mjs';

const { userId, transaction } = await prepareDemo();
const client = new Client({ name: 'budgetflow-lab4-demo', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(`${urls.mcp}/mcp`), { requestInit: { headers: headers(userId) } }));
try {
  console.log('MCP STREAMABLE HTTP');
  const tools = await client.listTools(); console.log(`Tools: ${tools.tools.map(tool => tool.name).join(', ')}`);
  const user = await client.callTool({ name: 'get_user', arguments: { userId } }); assert.equal(user.structuredContent.data.id, userId);
  console.log('get_user: OK');
  const grant = await approve('mcp', userId, transaction);
  const created = await client.callTool({ name: 'create_transaction', arguments: { ...transaction, approvalId: grant.approvalId } });
  assert.ok(!created.isError); console.log(`create_transaction: ${created.structuredContent.data.transaction.id}`);
  const templates = await client.listResourceTemplates(); console.log(`Resource templates: ${templates.resourceTemplates.length}`);
  const resources = [];
  for (const name of ['monthly-budget', 'monthly-analytics']) {
    const result = await client.readResource({ uri: `budgetflow://${name}/${userId}/2026-10` });
    const data = JSON.parse(result.contents[0].text); resources.push(data);
    console.log(`${name}: expenses=${data.spent || data.totalExpenses}`);
  }
  const prompts = await client.listPrompts(); console.log(`Prompts: ${prompts.prompts.map(prompt => prompt.name).join(', ')}`);
  await client.getPrompt({ name: 'monthly-budget-review', arguments: { userId, month: '2026-10' } });
  const replay = await client.callTool({ name: 'create_transaction', arguments: { ...transaction, approvalId: grant.approvalId } });
  assert.equal(replay.isError, true); console.log('Reused write approval: rejected');
  await saveEvidence('mcp', { userId, toolNames: tools.tools.map(tool => tool.name), created: created.structuredContent, resources,
    templates: templates.resourceTemplates, prompts: prompts.prompts, reusedApprovalRejected: replay.isError });
} finally { await client.close(); }
