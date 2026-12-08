import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { fixture, approve, connectMcp, root } from '../helpers.mjs';

test('MCP Streamable HTTP exposes tools, resource templates and prompts over the real SDK protocol', { timeout: 60000 }, async () => {
  const f = await fixture(); const client = await connectMcp(f.userId);
  try {
    const tools = await client.listTools(); assert.equal(tools.tools.length, 6);
    const user = await client.callTool({ name: 'get_user', arguments: { userId: f.userId } });
    assert.equal(user.structuredContent.data.id, f.userId);
    const grant = await approve('mcp', f.userId, f.transaction);
    const created = await client.callTool({ name: 'create_transaction', arguments: { ...f.transaction, approvalId: grant.approvalId } });
    assert.ok(!created.isError); assert.equal(created.structuredContent.data.projections.ready, true);
    const templates = await client.listResourceTemplates(); assert.equal(templates.resourceTemplates.length, 2);
    for (const name of ['monthly-budget', 'monthly-analytics']) {
      const result = await client.readResource({ uri: `budgetflow://${name}/${f.userId}/2026-10` });
      const data = JSON.parse(result.contents[0].text);
      assert.equal(data.userId, f.userId);
      assert.equal(name === 'monthly-budget' ? data.spent : data.totalExpenses, '250.00');
    }
    assert.equal((await client.listPrompts()).prompts.length, 2);
    for (const name of ['monthly-budget-review', 'register-expense']) {
      assert.equal((await client.getPrompt({ name, arguments: { userId: f.userId, month: '2026-10' } })).messages.length, 1);
    }
  } finally { await client.close(); }
});

test('MCP refuses malformed arguments, unknown tools, other users, arbitrary URLs and unapproved writes', { timeout: 60000 }, async () => {
  const f = await fixture(); const client = await connectMcp(f.userId);
  try {
    for (const call of [
      { name: 'run_sql', arguments: { sql: 'DROP TABLE users' } },
      { name: 'get_user', arguments: { userId: 'invalid' } },
      { name: 'get_user', arguments: { userId: f.userId, url: 'https://evil.test' } },
      { name: 'get_user', arguments: { userId: randomUUID() } },
      { name: 'create_transaction', arguments: { ...f.transaction, approvalId: randomUUID() } }
    ]) {
      let rejected = false;
      try { rejected = Boolean((await client.callTool(call)).isError); } catch { rejected = true; }
      assert.equal(rejected, true, `MCP must reject ${call.name}`);
    }
  } finally { await client.close(); }
});

test('MCP stdio uses the same real tools without protocol contamination on stdout', { timeout: 60000 }, async () => {
  const f = await fixture();
  const client = new Client({ name: 'stdio-test', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: ['integrations/mcp-server/stdio.mjs'], cwd: root,
    env: { ...process.env, LAB4_STDIO_USER_ID: f.userId, BUDGETFLOW_BASE_URL: 'http://localhost:8280' }, stderr: 'pipe' });
  try {
    await client.connect(transport);
    assert.equal((await client.listTools()).tools.length, 6);
    assert.equal((await client.callTool({ name: 'get_user', arguments: { userId: f.userId } })).structuredContent.data.id, f.userId);
    assert.equal((await client.listResourceTemplates()).resourceTemplates.length, 2);
    assert.equal((await client.listPrompts()).prompts.length, 2);
  } finally { await client.close(); }
});
