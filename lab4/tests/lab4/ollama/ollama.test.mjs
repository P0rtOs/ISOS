import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { root } from '../helpers.mjs';
import { runOllamaScenario } from '../../../scripts/lab4/ollama-scenario.mjs';
import { saveEvidence } from '../../../scripts/lab4/support.mjs';

test('Real local Ollama selects the complete approved tool chain; REST and all three PostgreSQL databases agree', { timeout: 600000 }, async () => {
  const result = await runOllamaScenario();
  console.log(`Real model: ${result.model}; trace: ${result.trace.map(call => call.tool).join(' -> ')}`);
  console.log(`Actual tokens: ${result.usage.inputTokens} input / ${result.usage.outputTokens} output`);
  await saveEvidence('ollama-test', result);
});

test('Ollama has no published port, shares only the inference network, and cloud inference is disabled', () => {
  const id = execFileSync('docker', ['compose', 'ps', '-q', 'ollama'], { cwd: root, encoding: 'utf8' }).trim();
  assert.ok(id);
  const [container] = JSON.parse(execFileSync('docker', ['inspect', id], { encoding: 'utf8' }));
  assert.equal(Object.keys(container.HostConfig.PortBindings || {}).length, 0);
  assert.ok(container.Config.Env.includes('OLLAMA_NO_CLOUD=1'));
  assert.equal(Object.keys(container.NetworkSettings.Networks).length, 1);
  assert.ok(Object.keys(container.NetworkSettings.Networks)[0].endsWith('_inference'));
});
