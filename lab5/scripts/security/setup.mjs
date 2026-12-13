import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { buildRealms } from '../../infrastructure/keycloak/realms.mjs';

const root = new URL('../../', import.meta.url);
const template = await readFile(new URL('.env.example', root), 'utf8');
let text;
try { text = await readFile(new URL('.env', root), 'utf8'); } catch { text = ''; }
const existing = new Map(text.split(/\r?\n/).filter(line => /^[A-Z_]+=/.test(line)).map(line => {
  const i = line.indexOf('='); return [line.slice(0, i), line.slice(i + 1)];
}));
for (const line of template.split(/\r?\n/)) {
  const match = line.match(/^([A-Z_]+)=(.*)$/);
  if (!match) continue;
  if (!existing.has(match[1])) existing.set(match[1], match[2] === 'CHANGE_ME' ? randomBytes(24).toString('hex') : match[2]);
}
if (existing.get('COMPOSE_PROJECT_NAME') !== 'budgetflow-lab5-security') throw new Error('Refusing to reuse another Compose project');
for (const [key, value] of existing) if (value === 'CHANGE_ME') existing.set(key, randomBytes(24).toString('hex'));
await writeFile(new URL('.env', root), [...existing].map(([key, value]) => `${key}=${value}`).join('\n') + '\n');
const realms = buildRealms(Object.fromEntries(existing));
for (const [directory, realm] of [['keycloak', realms.main], ['training-idp', realms.training]]) {
  const folder = new URL(`.runtime/${directory}/`, root); await mkdir(folder, { recursive: true });
  await writeFile(new URL(`${realm.realm}-realm.json`, folder), JSON.stringify(realm, null, 2));
}
console.log('Lab5 credentials preserved/generated; two importable realm JSON files prepared in ignored .runtime.');
