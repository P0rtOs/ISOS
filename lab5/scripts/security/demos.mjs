import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { decodeJwt } from 'jose';
import { apiUrl, createIdentity, request } from '../../tests/security/fixtures.mjs';

const mode = process.argv[2] || 'all';
if (!['all', 'cors', 'jwt', 'scopes'].includes(mode)) throw new Error('Expected all, cors, jwt or scopes');
const evidence = {};
if (mode === 'all' || mode === 'cors') {
  console.log('CORS THROUGH TRAEFIK'); const rows = [];
  for (const origin of ['https://cad.kpi.ua', 'http://localhost:8482', 'https://attacker.example']) {
    const response = await fetch(`${apiUrl}/api/transactions`, { method: 'OPTIONS', headers: {
      Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'Authorization, Content-Type'
    } });
    assert.equal(response.status, origin.includes('attacker') ? 403 : 204);
    const row = { origin, status: response.status, allowOrigin: response.headers.get('access-control-allow-origin'),
      allowHeaders: response.headers.get('access-control-allow-headers'), vary: response.headers.get('vary') };
    rows.push(row); console.log(JSON.stringify(row));
  }
  const response = await fetch(`${apiUrl}/api/users/me`, { headers: { Origin: 'https://cad.kpi.ua' } });
  assert.equal(response.status, 401); console.log('Allowed Origin without JWT: HTTP 401');
  evidence.cors = rows;
}
if (mode === 'all' || mode === 'jwt') {
  console.log('JWT: REAL AUTHORIZATION CODE + PKCE');
  const identity = await createIdentity({ roles: ['viewer'] });
  const rows = [];
  for (const [label, token, expected] of [['Access Token', identity.tokens.access_token, 200], ['Missing token', null, 401],
    ['Damaged token', 'broken.token', 401], ['ID Token used as Access Token', identity.tokens.id_token, 401]]) {
    const response = await fetch(`${apiUrl}/api/users/me`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    assert.equal(response.status, expected); rows.push({ label, status: response.status }); console.log(`${label}: HTTP ${response.status}`);
  }
  const claims = decodeJwt(identity.tokens.access_token);
  const safe = { issuer: claims.iss, audience: claims.aud, subject: claims.sub, type: claims.typ, scopes: claims.scope.split(' '), expiresAt: new Date(claims.exp * 1000).toISOString() };
  console.log('Verified-token claims (no raw JWT):'); console.log(JSON.stringify(safe, null, 2)); evidence.jwt = { rows, claims: safe };
}
if (mode === 'all' || mode === 'scopes') {
  console.log('SCOPES AND OWNERSHIP');
  const viewer = await createIdentity({ roles: ['viewer'] }); const editor = await createIdentity();
  const expense = { type: 'expense', amount: '250.00', currency: 'UAH', categoryId: 'food', date: '2026-10-22' };
  assert.equal((await request(viewer, 'GET', '/api/users/me')).status, 200);
  assert.equal((await request(viewer, 'POST', '/api/transactions', { ...expense, userId: viewer.userId })).status, 403);
  assert.equal((await request(editor, 'GET', `/api/users/${viewer.userId}`)).status, 403);
  assert.equal((await request(editor, 'POST', '/api/budgets', { userId: editor.userId, month: '2026-10', totalLimit: '1000.00' })).status, 201);
  const created = await request(editor, 'POST', '/api/transactions', { ...expense, userId: editor.userId });
  assert.equal(created.status, 201); const transaction = await created.json();
  let budget; let analytics;
  const deadline = Date.now() + 15000;
  do {
    budget = await (await request(editor, 'GET', `/api/budgets/${editor.userId}/2026-10`)).json();
    analytics = await (await request(editor, 'GET', `/api/analytics/summary?userId=${editor.userId}&month=2026-10`)).json();
    if (budget.spent === '250.00' && analytics.totalExpenses === '250.00') break;
    await new Promise(resolve => setTimeout(resolve, 200));
  } while (Date.now() < deadline);
  assert.equal(budget.spent, '250.00'); assert.equal(analytics.totalExpenses, '250.00');
  console.log('Viewer read: 200; Viewer write: 403; Editor write: 201; foreign userId: 403');
  console.log(`Transaction ${transaction.id}; Budget spent=${budget.spent}; remaining=${budget.remaining}; Analytics=${analytics.totalExpenses}`);
  evidence.scopes = { viewerRead: 200, viewerWrite: 403, editorWrite: 201, foreignUser: 403, transaction, budget, analytics };
}
await writeFile(new URL(`../../.runtime/lab5-${mode}.json`, import.meta.url), JSON.stringify(evidence, null, 2));
console.log(`PASS: ${mode}. Evidence: .runtime/lab5-${mode}.json (no tokens/passwords).`);
