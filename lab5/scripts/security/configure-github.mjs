import { buildRealms } from '../../infrastructure/keycloak/realms.mjs';

process.loadEnvFile(new URL('../../.env', import.meta.url));
const provider = buildRealms(process.env).main.identityProviders.find(item => item.alias === 'github');
if (!provider) throw new Error('Set both GITHUB_IDP_CLIENT_ID and GITHUB_IDP_CLIENT_SECRET in the ignored .env first');
// Bootstrap administration only. The budgetflow-web client never permits password grant.
const response = await fetch('http://localhost:8481/realms/master/protocol/openid-connect/token', {
  method: 'POST', body: new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: 'admin', password: process.env.KEYCLOAK_ADMIN_PASSWORD })
});
if (!response.ok) throw new Error(`Local Keycloak administration failed: ${response.status}`);
const { access_token } = await response.json();
const url = 'http://localhost:8481/admin/realms/budgetflow-lab5/identity-provider/instances';
const headers = { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };
const existing = await fetch(`${url}/github`, { headers });
if (![200, 404].includes(existing.status)) throw new Error(`Cannot inspect local provider configuration: ${existing.status}`);
const applied = await fetch(existing.status === 200 ? `${url}/github` : url, {
  method: existing.status === 200 ? 'PUT' : 'POST', headers, body: JSON.stringify(provider)
});
if (![201, 204].includes(applied.status)) throw new Error(`Cannot configure provider: ${applied.status}`);
console.log('GitHub Identity Provider configuration saved in Keycloak.');
