import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { TaskState } from '@a2a-js/sdk';
import { z } from 'zod';
import { readConfig } from '../../../integrations/shared/config.mjs';
import { createIntegrationApp, finishIntegrationApp } from '../../../integrations/shared/http.mjs';
import { startAgent, skill } from '../../../integrations/shared/a2a-server.mjs';
import { connectAgent, taskMessage, artifactData } from '../../../integrations/shared/a2a-client.mjs';

const actorUserId = randomUUID();
const config = { ...readConfig({}), accessToken: 'local-unit-token-not-for-production' };
const headers = { Authorization: `Bearer ${config.accessToken}`, 'X-BudgetFlow-User': actorUserId };

test('MCP v2 HTTP wiring carries the authenticated actor into an actual SDK request', async () => {
  const handler = createMcpHandler(({ requestInfo }) => {
    const server = new McpServer({ name: 'wiring-test', version: '1.0.0' });
    server.registerTool('whoami', { inputSchema: z.object({}).strict() }, async () => ({ content: [{ type: 'text', text: requestInfo.headers.get('x-budgetflow-user') }] }));
    return server;
  }, { responseMode: 'json' });
  const node = toNodeHandler(handler); const app = createIntegrationApp(config);
  app.all('/mcp', (req, res) => void node(req, res, req.body)); finishIntegrationApp(app);
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  const client = new Client({ name: 'wiring-client', version: '1.0.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${server.address().port}/mcp`), { requestInit: { headers } }));
    assert.equal((await client.listTools()).tools.length, 1);
    assert.equal((await client.callTool({ name: 'whoami', arguments: {} })).content[0].text, actorUserId);
  } finally { await client.close(); await handler.close(); await new Promise(resolve => server.close(resolve)); }
});

test('A2A 1.0 SDK wiring serves a card, completes a task and stores its structured artifact', async () => {
  const previous = process.env.PORT; process.env.PORT = '0';
  const server = startAgent({ role: 'wiring-test', skills: [skill('echo', 'Echo a structured input')], config, port: 8302,
    executeSkill: async (input, context) => ({ input, actor: context.actorUserId }) });
  if (previous === undefined) delete process.env.PORT; else process.env.PORT = previous;
  await once(server, 'listening');
  try {
    const client = await connectAgent(`http://127.0.0.1:${server.address().port}`, config.accessToken, actorUserId);
    const task = await client.sendMessage({ message: taskMessage({ skill: 'echo', value: 42 }) });
    assert.equal(task.status.state, TaskState.TASK_STATE_COMPLETED);
    assert.equal(artifactData(task).input.value, 42);
    assert.equal(artifactData(task).actor, actorUserId);
    assert.equal((await client.getTask({ id: task.id })).status.state, TaskState.TASK_STATE_COMPLETED);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
