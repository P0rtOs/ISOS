import { compose, until } from './support.mjs';

console.log(compose('--profile', 'acceptance', 'up', '-d', '--build', 'jira-mock'));
await until(async () => (await fetch('http://localhost:8493/healthz')).ok);
console.log(compose('exec', '-T', 'n8n', 'n8n', 'import:workflow', '--input=/imports/budgetflow-local.json'));
console.log(compose('exec', '-T', 'n8n', 'n8n', 'publish:workflow', '--id=budgetflow-local'));
await until(async () => {
  const response = await fetch('http://localhost:8493/webhook/budgetflow-alerts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ alerts: [] }) });
  return response.ok;
});
console.log('Local Jira acceptance workflow published. Real Jira delivery is disabled in this workflow.');
