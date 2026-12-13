import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium, uiUrl, issuer, admin, createIdentity, authorizationCode, exchangeCode } from './fixtures.mjs';

const screenshots = new URL('../../.runtime/screenshots/', import.meta.url);

test('Actual BFF browser login uses Code + S256, keeps tokens server-side, calls the protected API and logs out', { timeout: 90000 }, async () => {
  const identity = await createIdentity({ name: 'Browser Editor' });
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext(); const page = await context.newPage(); let observed;
    page.on('request', req => {
      const url = new URL(req.url());
      if (url.origin === 'http://localhost:8481' && url.pathname.endsWith('/protocol/openid-connect/auth')) {
        observed = { responseType: url.searchParams.get('response_type'), method: url.searchParams.get('code_challenge_method'),
          hasState: Boolean(url.searchParams.get('state')), hasNonce: Boolean(url.searchParams.get('nonce')) };
      }
    });
    await page.goto(`${uiUrl}/auth/login`);
    await mkdir(screenshots, { recursive: true });
    await page.screenshot({ path: fileURLToPath(new URL('keycloak-login.png', screenshots)), fullPage: true });
    try {
      await page.locator('#username').fill(identity.username); await page.locator('#password').fill(identity.password);
      await page.locator('#kc-login').click();
    } catch { throw new Error('Test-account browser sign-in failed; credentials omitted'); }
    await page.locator('#authenticated').waitFor({ state: 'visible', timeout: 20000 });
    assert.deepEqual(observed, { responseType: 'code', method: 'S256', hasState: true, hasNonce: true });
    const session = await (await page.request.get(`${uiUrl}/session`)).json();
    assert.equal(session.userId, identity.userId); assert.ok(session.claims.scopes.includes('transactions:write'));
    assert.ok(!('access_token' in session) && !('id_token' in session) && !('refresh_token' in session));
    assert.deepEqual(await page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage) })), { local: [], session: [] });
    const cookie = (await context.cookies(uiUrl)).find(c => c.name === 'bf_session'); assert.equal(cookie.httpOnly, true); assert.equal(cookie.sameSite, 'Lax');
    await page.locator('#load').click(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('HTTP 200'));
    assert.ok((await page.locator('#result').innerText()).includes(identity.userId));
    assert.equal((await page.request.post(`${uiUrl}/api/expense`)).status(), 403, 'CSRF header is mandatory');
    await page.locator('#expense').click(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('HTTP 201'));
    await page.screenshot({ path: fileURLToPath(new URL('oidc-editor-api.png', screenshots)), fullPage: true });
    await page.locator('#cors').click(); await page.waitForFunction(() => document.querySelector('#cors-result').textContent.includes('HTTP 200'));
    await page.locator('#logout').click();
    const confirm = page.locator('#kc-logout'); await confirm.waitFor({ state: 'visible', timeout: 10000 }); await confirm.click();
    await page.waitForURL(`${uiUrl}/`, { timeout: 15000 });
    assert.equal((await page.request.get(`${uiUrl}/session`)).status(), 401);
    await page.locator('#anonymous').waitFor({ state: 'visible' });
  } finally { await browser.close(); }
});

test('PKCE verifier, code replay, OAuth state and disabled password/implicit grants are enforced by real Keycloak', { timeout: 90000 }, async () => {
  const [client] = await admin('/clients?clientId=budgetflow-web');
  assert.equal(client.standardFlowEnabled, true); assert.equal(client.implicitFlowEnabled, false);
  assert.equal(client.directAccessGrantsEnabled, false); assert.equal(client.attributes['pkce.code.challenge.method'], 'S256');
  const grant = await authorizationCode('editor', process.env.EDITOR_PASSWORD);
  const valid = await exchangeCode(grant); assert.equal(valid.status, 200);
  assert.equal((await exchangeCode(grant)).status, 400, 'A code cannot be replayed');
  const another = await authorizationCode('editor', process.env.EDITOR_PASSWORD);
  assert.equal((await exchangeCode(another, 'wrong-verifier-value-with-at-least-forty-three-characters')).status, 400);
  assert.equal((await fetch(`${uiUrl}/auth/callback?state=wrong&code=fake`)).status, 400);
  const passwordGrant = await fetch(`${issuer}/protocol/openid-connect/token`, { method: 'POST', body: new URLSearchParams({
    grant_type: 'password', client_id: 'budgetflow-web', username: 'editor', password: process.env.EDITOR_PASSWORD
  }) });
  assert.equal(passwordGrant.status, 400);
});

test('Independent local OIDC provider performs actual identity brokering into the BudgetFlow realm', { timeout: 90000 }, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage(); let upstream = false;
    page.on('request', request => { if (new URL(request.url()).origin === 'http://localhost:8485') upstream = true; });
    await page.goto(`${uiUrl}/auth/login?provider=local-oidc`);
    try {
      await page.locator('#username').fill('student'); await page.locator('#password').fill(process.env.IDP_PASSWORD);
      await page.locator('#kc-login').click();
    } catch { throw new Error('Training IdP sign-in failed; credentials omitted'); }
    await page.locator('#authenticated').waitFor({ state: 'visible', timeout: 30000 });
    const session = await (await page.request.get(`${uiUrl}/session`)).json();
    assert.equal(upstream, true); assert.equal(session.claims.issuer, issuer);
    assert.ok(session.claims.scopes.includes('users:read')); assert.ok(!session.claims.scopes.includes('transactions:write'));
    await page.locator('#load').click(); await page.waitForFunction(() => document.querySelector('#status').textContent.includes('HTTP 200'));
    await mkdir(screenshots, { recursive: true });
    await page.screenshot({ path: fileURLToPath(new URL('local-oidc-broker.png', screenshots)), fullPage: true });
  } finally { await browser.close(); }
});
