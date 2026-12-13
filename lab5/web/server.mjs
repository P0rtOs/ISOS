import express from 'express';
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { oidcTransport, createAccessTokenVerifier } from '../shared/auth.mjs';
import { browserScopes } from '../infrastructure/keycloak/realms.mjs';

const issuer = process.env.OIDC_ISSUER || 'http://localhost:8481/realms/budgetflow-lab5';
const transport = oidcTransport(issuer);
const metadataResponse = await transport(`${issuer}/.well-known/openid-configuration`);
if (!metadataResponse.ok) throw new Error('Keycloak discovery is unavailable');
const metadata = await metadataResponse.json();
if (metadata.issuer !== issuer) throw new Error('Unexpected OIDC issuer');
const keys = createRemoteJWKSet(new URL(metadata.jwks_uri), { [customFetch]: transport, cooldownDuration: 1000 });
const verifyAccess = createAccessTokenVerifier();
const origin = 'http://localhost:8482'; const callback = `${origin}/auth/callback`;
const backend = process.env.BUDGETFLOW_BASE_URL || 'http://localhost:8480';
const sessions = new Map(); const random = () => randomBytes(32).toString('base64url');
const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: false, path: '/', maxAge: 900000 };
const app = express(); app.disable('x-powered-by');
app.use(express.json({ limit: '16kb' })); app.use(express.urlencoded({ extended: false, limit: '4kb' }));
app.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store').set('X-Content-Type-Options', 'nosniff').set('Referrer-Policy', 'no-referrer');
  res.set('Content-Security-Policy', "default-src 'self'; connect-src 'self' http://localhost:8480; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  next();
});
function session(req) {
  const id = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith('bf_session='))?.slice(11);
  const value = sessions.get(id);
  if (!value || value.until <= Date.now()) { if (id) sessions.delete(id); return null; }
  return { id, ...value };
}
function requireSession(req, res, next) {
  const value = session(req);
  if (!value?.accessToken || value.expiresAt <= Date.now()) return res.status(401).json({ error: 'Login required' });
  req.session = value; next();
}
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a); const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
function csrf(req, res, next) {
  if (req.headers.origin !== origin || !same(req.session.csrf, req.headers['x-csrf-token'] || req.body?.csrf)) {
    return res.status(403).json({ error: 'CSRF check failed' });
  }
  next();
}
async function api(req, method, path, body) {
  const response = await fetch(`${backend}${path}`, { method, redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${req.session.accessToken}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const value = await response.json();
  if (!response.ok) throw Object.assign(new Error(value.error || 'API request denied'), { status: response.status });
  return value;
}
app.get('/health', (_req, res) => res.json({ status: 'ready' }));
app.get('/auth/login', (req, res) => {
  for (const [id, value] of sessions) if (value.until <= Date.now()) sessions.delete(id);
  if (sessions.size >= 1000) return res.status(429).send('Too many sessions');
  const previous = session(req); if (previous) sessions.delete(previous.id);
  const id = random(); const verifier = random(); const state = random(); const nonce = random();
  sessions.set(id, { verifier, state, nonce, csrf: random(), until: Date.now() + 900000 });
  res.cookie('bf_session', id, cookieOptions);
  const url = new URL(metadata.authorization_endpoint);
  url.search = new URLSearchParams({ client_id: 'budgetflow-web', redirect_uri: callback, response_type: 'code', response_mode: 'query',
    scope: browserScopes, state, nonce, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
  if (['local-oidc', 'github'].includes(req.query.provider)) url.searchParams.set('kc_idp_hint', req.query.provider);
  res.redirect(url.href);
});
app.get('/auth/callback', async (req, res) => {
  const value = session(req);
  if (!value || !same(value.state, req.query.state) || typeof req.query.code !== 'string') return res.status(400).send('Invalid OAuth state or code');
  sessions.get(value.id).state = null; // The callback cannot be replayed, even when token exchange fails.
  const response = await transport(metadata.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'budgetflow-web', redirect_uri: callback,
      code: req.query.code, code_verifier: value.verifier }) });
  if (!response.ok) return res.status(400).send('OAuth code exchange failed');
  const tokens = await response.json();
  const { payload: identity } = await jwtVerify(tokens.id_token, keys, { issuer, audience: 'budgetflow-web', algorithms: ['RS256'] });
  const auth = await verifyAccess(tokens.access_token);
  if (!same(identity.nonce, value.nonce) || identity.sub !== auth.claims.sub) return res.status(400).send('Invalid OIDC nonce or subject');
  sessions.set(value.id, { accessToken: tokens.access_token, userId: auth.userId, csrf: value.csrf,
    name: identity.name || identity.preferred_username, claims: { issuer: auth.claims.iss, subject: auth.claims.sub,
      audience: auth.claims.aud, scopes: [...auth.scopes], expiresAt: auth.claims.exp },
    expiresAt: auth.claims.exp * 1000, until: value.until });
  res.redirect('/');
});
app.get('/session', requireSession, (req, res) => res.json({ name: req.session.name, userId: req.session.userId,
  csrf: req.session.csrf, claims: req.session.claims, tokenStorage: 'server memory; no access or refresh tokens in browser storage' }));
app.get('/api/overview', requireSession, async (req, res) => {
  const user = await api(req, 'GET', '/api/users/me');
  let budget = null;
  try { budget = await api(req, 'GET', `/api/budgets/${user.id}/2026-10`); } catch (error) { if (error.status !== 404) throw error; }
  const analytics = await api(req, 'GET', `/api/analytics/summary?userId=${user.id}&month=2026-10`);
  res.json({ user, budget, analytics });
});
app.post('/api/expense', requireSession, csrf, async (req, res) => {
  const user = await api(req, 'GET', '/api/users/me');
  try { await api(req, 'GET', `/api/budgets/${user.id}/2026-10`); }
  catch (error) {
    if (error.status !== 404) throw error;
    await api(req, 'POST', '/api/budgets', { userId: user.id, month: '2026-10', totalLimit: '1000.00', currency: 'UAH' });
  }
  const transaction = await api(req, 'POST', '/api/transactions', { userId: user.id, type: 'expense', amount: '250.00',
    currency: 'UAH', categoryId: 'food', date: '2026-10-22', description: 'Authorized browser demo' });
  res.status(201).json({ transaction, message: 'Saved; refresh the overview after projections update.' });
});
app.post('/auth/logout', requireSession, csrf, (req, res) => {
  sessions.delete(req.session.id); res.clearCookie('bf_session', cookieOptions);
  const url = new URL(metadata.end_session_endpoint);
  url.search = new URLSearchParams({ client_id: 'budgetflow-web', post_logout_redirect_uri: `${origin}/` });
  // Keycloak asks the browser to confirm logout; no token appears in the URL.
  res.json({ logoutUrl: url.href });
});
app.use(express.static(fileURLToPath(new URL('./public', import.meta.url)), { etag: false }));
app.use((error, _req, res, _next) => {
  // Never log callback URLs, token response bodies, credentials or raw provider errors.
  res.status(error.status || 500).json({ error: error.status ? error.message : 'Request failed' });
});
app.listen(3000, '0.0.0.0');
