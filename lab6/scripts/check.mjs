import { readdir, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { parse } from 'yaml';
const root = fileURLToPath(new URL('../', import.meta.url));
let checked = 0;
async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (['node_modules', '.runtime', '.git'].includes(entry.name)) continue;
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(target);
    else if (entry.name.endsWith('.mjs')) { execFileSync(process.execPath, ['--check', target], { stdio: 'pipe' }); checked++; }
    else if (entry.name.endsWith('.json')) JSON.parse(await readFile(target, 'utf8'));
    else if (/\.ya?ml$/.test(entry.name)) parse(await readFile(target, 'utf8'));
  }
}
await walk(root);
console.log(`Syntax OK: ${checked} JavaScript modules; JSON and YAML files parsed.`);
