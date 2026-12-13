import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { localUserId } from '../../shared/auth.mjs';
import { browserScopes } from '../../infrastructure/keycloak/realms.mjs';

process.loadEnvFile(new URL('../../.env', import.meta.url));
process.env.PLAYWRIGHT_BROWSERS_PATH ||= fileURLToPath(new URL('../../.runtime/browsers', import.meta.url));
export const { chromium } = await import('@playwright/test');
export const issuer = 'http://localhost:8481/realms/budgetflow-lab5';
export const apiUrl = 'http://localhost:8480';
export const uiUrl = 'http://localhost:8482';
let adminToken;

/** Setup-only service account. Its token has no BudgetFlow API audience or financial scopes. */
export async function admin(path, { method = 'GET', body, expected = 200 } = {}) {
  if (!adminToken || adminToken.until <= Date.now()) {
    const response = await fetch(`${issuer}/protocol/openid-connect/token`, { method: 'POST',
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: 'budgetflow-test-admin', client_secret: process.env.TEST_ADMIN_OIDC_SECRET }) });
    if (!response.ok) throw new Error(`Test provisioning authentication failed: ${response.status}`);
    const value = await response.json(); adminToken = { value: value.access_token, until: Date.now() + (value.expires_in - 10) * 1000 };
  }
  const response = await fetch(`http://localhost:8481/admin/realms/budgetflow-lab5${path}`, { method,
    headers: { Authorization: `Bearer ${adminToken.value}`, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (response.status !== expected) throw new Error(`Test provisioning ${method} ${path} returned ${response.status}, expected ${expected}`);
  if (response.status === 204 || response.status === 201) return response;
  return response.json();
}

/** Real browser Authorization Code + S256 PKCE. No password grant or CC user-token shortcut. */
export async function authorizationCode(username, password, { scope = browserScopes } = {}) {
  const verifier = randomBytes(32).toString('base64url'); const state = randomUUID(); const nonce = randomUUID();
  const callback = `${uiUrl}/auth/callback`;
  const url = new URL(`${issuer}/protocol/openid-connect/auth`);
  url.search = new URLSearchParams({ client_id: 'budgetflow-web', response_type: 'code', response_mode: 'query', redirect_uri: callback, scope, state, nonce,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
  const browser = await chromium.launch({ headless: true });
  let stage = 'navigation'; let oauthError; let callbackKeys = []; let safeLocation = '';
  try {
    const page = await browser.newPage();
    let captured;
    let completeCallback;
    const callbackReceived = new Promise(resolve => { completeCallback = resolve; });
    // Read the authorization server's Location response to validate state and exchange the code.
    page.on('response', response => {
      const location = response.headers().location;
      if (!location) return;
      const result = new URL(location, response.url());
      if (result.origin !== uiUrl || result.pathname !== '/auth/callback') return;
      safeLocation = `${result.origin}${result.pathname}`;
      callbackKeys = [...result.searchParams.keys()];
      oauthError = result.searchParams.get('error');
      if (result.searchParams.get('state') === state) captured = result.searchParams.get('code');
      completeCallback();
    });
    await page.goto(url.href);
    stage = 'username';
    await page.locator('#username').fill(username);
    stage = 'password';
    await page.locator('#password').fill(password);
    stage = 'submit';
    await page.locator('#kc-login').click();
    stage = 'callback';
    let callbackTimeout;
    try {
      await Promise.race([callbackReceived, new Promise((_resolve, reject) => {
        callbackTimeout = setTimeout(() => reject(new Error('Callback timeout')), 30000);
      })]);
    } finally { clearTimeout(callbackTimeout); }
    stage = 'captured-code';
    if (!captured) {
      const location = new URL(page.url());
      safeLocation += `; page path=${location.pathname}; hash keys=${[...new URLSearchParams(location.hash.slice(1)).keys()].join(',')}`;
      throw new Error('Authorization code was not returned');
    }
    return { code: captured, verifier, nonce, callback };
  } catch { throw new Error(`Real browser authorization failed at ${stage}; callback parameter names: ${callbackKeys.join(',')}; ${safeLocation}${oauthError ? ` (${String(oauthError).replace(/[^a-z_]/g, '').slice(0, 60)})` : ''}; credentials and callback values are omitted`); }
  finally { await browser.close(); }
}

export async function exchangeCode(grant, verifier = grant.verifier) {
  return fetch(`${issuer}/protocol/openid-connect/token`, { method: 'POST', body: new URLSearchParams({
    grant_type: 'authorization_code', client_id: 'budgetflow-web', redirect_uri: grant.callback, code: grant.code, code_verifier: verifier
  }) });
}
export async function login(username, password, options) {
  const grant = await authorizationCode(username, password, options);
  const response = await exchangeCode(grant);
  if (!response.ok) throw new Error(`Authorization Code exchange failed: ${response.status}`);
  return response.json();
}

export async function createIdentity({ name = 'Regression user', roles = ['editor'], provision = true, scope } = {}) {
  const username = `test-${randomUUID()}`; const password = randomBytes(24).toString('hex');
  const email = `${username}@example.local`;
  const response = await admin('/users', { method: 'POST', expected: 201, body: {
    username, enabled: true, firstName: name, lastName: 'Test', email, emailVerified: true,
    credentials: [{ type: 'password', value: password, temporary: false }]
  } });
  const subject = response.headers.get('Location').split('/').at(-1);
  const roleRows = await Promise.all(roles.map(role => admin(`/roles/${role}`)));
  await admin(`/users/${subject}/role-mappings/realm`, { method: 'POST', expected: 204, body: roleRows });
  const tokens = await login(username, password, { scope });
  const userId = localUserId(issuer, subject);
  const result = { username, password, subject, userId, tokens, name, email };
  if (provision) {
    const registered = await request(result, 'POST', '/api/users', { name, email });
    if (registered.status !== 201) throw new Error(`Identity registration failed: ${registered.status}`);
    result.profile = await registered.json();
  }
  return result;
}
export function request(identity, method, path, body, extra = {}) {
  return fetch(`${apiUrl}${path}`, { method, headers: { Authorization: `Bearer ${identity.tokens.access_token}`,
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...extra },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000) });
}
