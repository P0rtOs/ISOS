import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT, UnsecuredJWT, exportJWK } from 'jose';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { createAccessTokenVerifier, localUserId } from '../../shared/auth.mjs';
import { rateLimit } from '../../shared/rate-limit.mjs';

const issuer = 'http://localhost:8481/realms/budgetflow-lab5';
const keys = await generateKeyPair('RS256');
function signed(overrides = {}, key = keys.privateKey, header = { alg: 'RS256' }) {
  return new SignJWT({ typ: 'Bearer', scope: 'users:read', sub: 'stable-subject', iss: issuer, aud: 'budgetflow-api',
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 60, ...overrides }).setProtectedHeader(header).sign(key);
}
test('JWT validates signature, issuer, audience, expiry, nbf, algorithm and Access Token type independently', async () => {
  const verify = createAccessTokenVerifier({ keyResolver: keys.publicKey });
  assert.equal((await verify(await signed())).userId, localUserId(issuer, 'stable-subject'));
  for (const change of [{ iss: 'http://attacker.local' }, { aud: 'other-api' }, { exp: 1 }, { nbf: Math.floor(Date.now() / 1000) + 120 },
    { typ: 'ID' }, { sub: undefined }, { scope: undefined }]) await assert.rejects(verify(await signed(change)));
  const other = await generateKeyPair('RS256');
  await assert.rejects(verify(await signed({}, other.privateKey)));
  await assert.rejects(verify(new UnsecuredJWT({ sub: 'attacker' }).encode()));
  await assert.rejects(verify(await signed({}, new Uint8Array(32), { alg: 'HS256' })));
  await assert.rejects(verify('broken.token.value'));
  assert.notEqual(localUserId(issuer, 'one'), localUserId(issuer, 'two'));
  assert.notEqual(localUserId(issuer, 'one'), localUserId('http://other-issuer', 'one'));
});

test('Discovery/JWKS cache performs a real refresh when a signing key rotates', async () => {
  const first = await generateKeyPair('RS256'); const second = await generateKeyPair('RS256');
  let published = [{ ...await exportJWK(first.publicKey), kid: 'first', alg: 'RS256' }]; let requests = 0; let origin;
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url.endsWith('/openid-configuration')) res.end(JSON.stringify({ issuer: `${origin}/realm`, jwks_uri: `${origin}/certs` }));
    else { requests++; res.end(JSON.stringify({ keys: published })); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const verify = createAccessTokenVerifier({ issuer: `${origin}/realm`, fetchImpl: fetch });
    const token = await signed({ iss: `${origin}/realm` }, first.privateKey, { alg: 'RS256', kid: 'first' });
    await verify(token); await verify(token); assert.equal(requests, 1);
    published = [...published, { ...await exportJWK(second.publicKey), kid: 'second', alg: 'RS256' }];
    await delay(1100);
    await verify(await signed({ iss: `${origin}/realm` }, second.privateKey, { alg: 'RS256', kid: 'second' }));
    assert.equal(requests, 2);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('Rate limit returns 429 with Retry-After and admits requests after the window resets', () => {
  let time = 0; const limit = rateLimit({ max: 2, windowMs: 1000, now: () => time });
  const req = { auth: { claims: { iss: issuer, sub: 'subject' } } }; let admitted = 0; let retry;
  const res = { set: (name, value) => { if (name === 'Retry-After') retry = value; } };
  limit(req, res, () => admitted++); limit(req, res, () => admitted++);
  assert.throws(() => limit(req, res, () => admitted++), { status: 429 }); assert.equal(retry, '1');
  time = 1001; limit(req, res, () => admitted++); assert.equal(admitted, 3);
});
