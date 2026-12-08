import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { prepareDemo, approve, headers, saveEvidence, urls } from './support.mjs';

// The generated session file contains a local bearer token and stays in ignored .runtime.
const fixture = await prepareDemo();
const grant = await approve('mcp', fixture.userId, fixture.transaction);
const sessionPath = fileURLToPath(new URL('../../.runtime/inspector-session.json', import.meta.url));
await saveEvidence('inspector-input', { userId: fixture.userId, month: '2026-10',
  createArguments: { ...fixture.transaction, approvalId: grant.approvalId } });
await writeFile(sessionPath, JSON.stringify({ mcpServers: { budgetflow: {
  type: 'http', url: `${urls.mcp}/mcp`, headers: headers(fixture.userId), protocolEra: 'modern'
} } }, null, 2));
const launcher = fileURLToPath(new URL('../../node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js', import.meta.url));

if (process.argv.includes('--web')) {
  console.log('Inspector opens with the selected demo user. Input arguments: .runtime/lab4-inspector-input.json');
  const child = spawnSync(process.execPath, [launcher, '--web', '--config', sessionPath, '--server', 'budgetflow'], { stdio: 'inherit' });
  process.exit(child.status ?? 1);
}

/** Run the installed official Inspector CLI without printing authentication headers. */
function inspect(method, args = [], expectError = false) {
  const result = spawnSync(process.execPath, [launcher, '--cli', '--config', sessionPath, '--server', 'budgetflow',
    '--method', method, '--format', 'json', ...args], { encoding: 'utf8', timeout: 60000 });
  if (result.error) throw result.error;
  if (result.status !== 0 && !expectError) throw new Error(`Inspector ${method} failed: ${result.stderr}`);
  const data = result.stdout.trim() ? JSON.parse(result.stdout) : { error: result.status };
  if (expectError && result.status === 0 && !JSON.stringify(data).includes('isError')) throw new Error('Inspector accepted an invalid call');
  console.log(`Inspector ${method}: ${expectError ? 'rejected as expected' : 'PASS'}`);
  return data;
}
const output = {};
output.tools = inspect('tools/list');
output.user = inspect('tools/call', ['--tool-name', 'get_user', '--tool-args-json', JSON.stringify({ userId: fixture.userId })]);
output.created = inspect('tools/call', ['--tool-name', 'create_transaction', '--tool-args-json', JSON.stringify({ ...fixture.transaction, approvalId: grant.approvalId })]);
output.templates = inspect('resources/templates/list');
output.budget = inspect('resources/read', ['--uri', `budgetflow://monthly-budget/${fixture.userId}/2026-10`]);
output.prompts = inspect('prompts/list');
output.invalid = inspect('tools/call', ['--tool-name', 'get_user', '--tool-args-json', '{"userId":"invalid"}'], true);
await saveEvidence('inspector', output);
