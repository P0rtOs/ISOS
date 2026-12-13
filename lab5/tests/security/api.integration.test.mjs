import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { decodeJwt, decodeProtectedHeader, generateKeyPair, SignJWT, UnsecuredJWT } from 'jose';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { apiUrl, issuer, createIdentity, request, admin, login } from './fixtures.mjs';

let viewer; let editor; let transaction;
const date = '2026-10-22';
before(async () => { viewer = await createIdentity({ roles: ['viewer'] }); editor = await createIdentity(); }, { timeout: 90000 });

test('CORS preflight allows cad.kpi.ua/local UI and survives Traefik, independently of JWT', async () => {
  for (const origin of ['https://cad.kpi.ua', 'http://localhost:8482']) {
    const response = await fetch(`${apiUrl}/api/transactions`, { method: 'OPTIONS', headers: {
      Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Authorization, Content-Type'
    } });
    assert.equal(response.status, 204); assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.match(response.headers.get('access-control-allow-headers'), /Authorization/i);
    assert.match(response.headers.get('vary'), /Origin/i); assert.equal(response.headers.get('access-control-allow-credentials'), null);
    const unauthenticated = await fetch(`${apiUrl}/api/users/me`, { headers: { Origin: origin } });
    assert.equal(unauthenticated.status, 401); assert.equal(unauthenticated.headers.get('access-control-allow-origin'), origin);
    const valid = await request(viewer, 'GET', '/api/users/me', undefined, { Origin: origin });
    assert.equal(valid.status, 200); assert.equal(valid.headers.get('access-control-allow-origin'), origin);
  }
  const forbidden = await request(viewer, 'GET', '/api/users/me', undefined, { Origin: 'https://attacker.example' });
  assert.equal(forbidden.status, 403); assert.equal(forbidden.headers.get('access-control-allow-origin'), null);
  const badHeader = await fetch(`${apiUrl}/api/users/me`, { method: 'OPTIONS', headers: {
    Origin: 'https://cad.kpi.ua', 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'X-Untrusted'
  } });
  assert.equal(badHeader.status, 403);
});

test('Real Viewer cannot obtain write scopes by requesting them; Editor can save a real expense', async () => {
  const v = decodeJwt(viewer.tokens.access_token); const e = decodeJwt(editor.tokens.access_token);
  assert.ok(!v.scope.split(' ').includes('transactions:write')); assert.ok(!v.scope.split(' ').includes('budgets:write'));
  assert.ok(e.scope.split(' ').includes('transactions:write'));
  const body = { type: 'expense', amount: '250.00', currency: 'UAH', categoryId: 'food', date };
  assert.equal((await request(viewer, 'POST', '/api/transactions', { ...body, userId: viewer.userId })).status, 403);
  assert.equal((await request(viewer, 'POST', '/api/budgets', { userId: viewer.userId, month: '2026-10', totalLimit: '1000.00' })).status, 403);
  assert.equal((await request(editor, 'POST', '/api/budgets', { userId: editor.userId, month: '2026-10', totalLimit: '1000.00' })).status, 201);
  const created = await request(editor, 'POST', '/api/transactions', { ...body, userId: editor.userId });
  assert.equal(created.status, 201); transaction = await created.json();
  const deadline = Date.now() + 15000;
  let budget; let analytics;
  do {
    budget = await (await request(editor, 'GET', `/api/budgets/${editor.userId}/2026-10`)).json();
    analytics = await (await request(editor, 'GET', `/api/analytics/summary?userId=${editor.userId}&month=2026-10`)).json();
    if (budget.spent === '250.00' && analytics.totalExpenses === '250.00') break;
    await new Promise(resolve => setTimeout(resolve, 200));
  } while (Date.now() < deadline);
  assert.equal(budget.spent, '250.00'); assert.equal(analytics.totalExpenses, '250.00');
  assert.equal(analytics.transactionCount, 1);
});

test('JWT subject binding blocks foreign IDs in paths, queries, bodies and transaction IDs', async () => {
  for (const [method, path, body] of [
    ['GET', `/api/users/${editor.userId}`], ['GET', `/api/transactions?userId=${editor.userId}`],
    ['GET', `/api/budgets/${editor.userId}/2026-10`], ['GET', `/api/analytics/summary?userId=${editor.userId}&month=2026-10`],
    ['GET', `/api/notifications?userId=${editor.userId}&month=2026-10`], ['GET', `/api/transactions/${transaction.id}`]
  ]) assert.equal((await request(viewer, method, path, body)).status, 403);
  assert.equal((await request(editor, 'POST', '/api/transactions', { userId: viewer.userId, type: 'expense', amount: '1.00', categoryId: 'food', date })).status, 403);
  const list = await (await request(viewer, 'GET', '/api/transactions')).json(); assert.equal(list.length, 0);
  const repeated = await login(viewer.username, viewer.password);
  assert.equal((await (await request({ tokens: repeated }, 'GET', '/api/users/me')).json()).id, viewer.userId);
});

test('Different service permissions are independent: expense-write does not imply budget-write', { timeout: 60000 }, async () => {
  const restricted = await createIdentity({ scope: 'openid profile email transactions:write' });
  assert.ok(!decodeJwt(restricted.tokens.access_token).scope.split(' ').includes('budgets:write'));
  assert.equal((await request(restricted, 'POST', '/api/budgets', { userId: restricted.userId, month: '2026-10', totalLimit: '1000.00' })).status, 403);
  assert.equal((await request(restricted, 'POST', '/api/transactions', { userId: restricted.userId, type: 'expense', amount: '1.00', categoryId: 'food', date })).status, 201);
});

test('API rejects missing, damaged, wrong-signature, expired, wrong-issuer/audience and ID tokens', async () => {
  assert.equal((await fetch(`${apiUrl}/api/users/me`)).status, 401);
  const pair = await generateKeyPair('RS256');
  const claims = decodeJwt(viewer.tokens.access_token);
  const invalid = ['broken.token', viewer.tokens.id_token, new UnsecuredJWT(claims).encode()];
  for (const patch of [{}, { exp: 1 }, { iss: 'http://wrong.local' }, { aud: 'other-api' }, { nbf: Math.floor(Date.now() / 1000) + 60 }]) {
    invalid.push(await new SignJWT({ ...claims, ...patch }).setProtectedHeader({ alg: 'RS256', kid: randomUUID() }).sign(pair.privateKey));
  }
  for (const token of invalid) {
    const response = await fetch(`${apiUrl}/api/users/me`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(response.status, 401); assert.match(response.headers.get('www-authenticate'), /Bearer/);
  }
});

test('Internal User validation requires the exact Transaction service identity and least-privilege scope', async () => {
  const response = await fetch(`${issuer}/protocol/openid-connect/token`, { method: 'POST', body: new URLSearchParams({
    grant_type: 'client_credentials', client_id: 'budgetflow-transaction', client_secret: process.env.TRANSACTION_OIDC_SECRET
  }) });
  assert.equal(response.status, 200); const service = await response.json();
  const claims = decodeJwt(service.access_token);
  assert.deepEqual(new Set(claims.scope.split(' ')), new Set(['internal:users:read', 'api-audience']));
  assert.ok(!claims.scope.includes('transactions:write'));
  assert.equal((await request({ tokens: service }, 'GET', '/api/users/me')).status, 403);
  assert.equal((await fetch(`${apiUrl}/internal/users/${editor.userId}`)).status, 404);
  const code = `import {readFileSync} from 'node:fs'; const input=JSON.parse(readFileSync(0,'utf8')); const statuses=[];
    for(const token of [null,input.userToken,input.serviceToken]) { const r=await fetch('http://localhost:3000/internal/users/'+input.userId,{headers:token?{Authorization:'Bearer '+token}:{}});statuses.push(r.status); } console.log(JSON.stringify(statuses));`;
  const statuses = JSON.parse(execFileSync('docker', ['compose', 'exec', '-T', 'user-service', 'node', '--input-type=module', '-e', code], {
    cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8', input: JSON.stringify({ userToken: editor.tokens.access_token, serviceToken: service.access_token, userId: editor.userId })
  }));
  assert.deepEqual(statuses, [401, 403, 200]);
});

test('Real Keycloak signing-key rotation is accepted by the running API without restart', { timeout: 60000 }, async () => {
  const realm = await admin(''); const previous = decodeProtectedHeader(viewer.tokens.access_token).kid;
  await admin('/components', { method: 'POST', expected: 201, body: { name: `rotation-${randomUUID()}`,
    providerId: 'rsa-generated', providerType: 'org.keycloak.keys.KeyProvider', parentId: realm.id,
    config: { priority: [String(Math.floor(Date.now() / 1000))], enabled: ['true'], active: ['true'], keySize: ['2048'], algorithm: ['RS256'] } } });
  const tokens = await login(viewer.username, viewer.password);
  assert.notEqual(decodeProtectedHeader(tokens.access_token).kid, previous);
  assert.equal((await request({ tokens }, 'GET', '/api/users/me')).status, 200);
  assert.equal((await request(viewer, 'GET', '/api/users/me')).status, 200);
});

test('Actual rate limit allows normal calls and returns HTTP 429 plus Retry-After on a burst', { timeout: 60000 }, async () => {
  const identity = await createIdentity({ roles: ['viewer'] });
  const responses = await Promise.all(Array.from({ length: 110 }, () => request(identity, 'GET', '/api/users/me')));
  assert.ok(responses.some(r => r.status === 200)); assert.ok(responses.some(r => r.status === 429));
  assert.ok(Number(responses.find(r => r.status === 429).headers.get('retry-after')) > 0);
});
