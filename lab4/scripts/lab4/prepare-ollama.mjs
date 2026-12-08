import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { config, saveEvidence } from './support.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
function show() {
  const probe = `import {readFileSync} from 'node:fs';
    const {model}=JSON.parse(readFileSync(0,'utf8'));
    const origin=process.env.OLLAMA_BASE_URL;
    const response=await fetch(origin+'/api/show',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model}),signal:AbortSignal.timeout(10000)});
    if(!response.ok) process.exit(1);
    const info=await response.json();
    if(info.remote_host || info.remote_model) process.exit(1);
    const tags=await fetch(origin+'/api/tags').then(r=>r.json());
    const version=await fetch(origin+'/api/version').then(r=>r.json());
    console.log(JSON.stringify({capabilities:info.capabilities,details:info.details,
      digest:tags.models.find(item=>item.name===model)?.digest,version:version.version}));`;
  return spawnSync('docker', ['compose', 'exec', '-T', 'llm-client', 'node', '--input-type=module', '-e', probe], {
    cwd: root, input: JSON.stringify({ model: config.ollamaModel }), encoding: 'utf8', timeout: 30000
  });
}
let result = show();
if (result.status !== 0) {
  console.log(`Downloading local model ${config.ollamaModel} into the persistent Docker volume...`);
  const pull = spawnSync('docker', ['compose', 'exec', '-T', 'ollama', 'ollama', 'pull', config.ollamaModel], { cwd: root, stdio: 'inherit' });
  if (pull.status !== 0) throw new Error('Local model download failed; no alternate provider was used');
  result = show();
}
assert.equal(result.status, 0, 'Ollama must have the configured local model');
const model = JSON.parse(result.stdout);
assert.ok(model.capabilities.includes('tools'), 'The selected local model must support tool calling');
console.log(`Local model ready: ${config.ollamaModel}; capabilities: ${model.capabilities.join(', ')}`);
console.log('Ollama API has no published host port; cloud inference is disabled.');
await saveEvidence('ollama-model', { name: config.ollamaModel, ...model });
