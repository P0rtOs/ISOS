import { createHash } from 'node:crypto';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import { HttpError, uuid } from './validation.mjs';

/** A stable, namespace-bound UUIDv8; neither URL parameters nor email can select identity. */
export function localUserId(issuer, subject) {
  const bytes = createHash('sha256').update(`${issuer}\0${subject}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 128; bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Discovery preserves the public issuer; only transport URLs use the private Docker origin. */
export function oidcTransport(issuer = process.env.OIDC_ISSUER || 'http://localhost:8481/realms/budgetflow-lab5',
  internalOrigin = process.env.OIDC_INTERNAL_ORIGIN || 'http://localhost:8481') {
  const publicOrigin = new URL(issuer).origin;
  return async (input, options = {}) => {
    const url = new URL(input);
    if (url.origin !== publicOrigin) throw new Error('Unexpected OIDC endpoint origin');
    const target = `${internalOrigin}${url.pathname}${url.search}`;
    return fetch(target, { ...options, redirect: 'error', signal: options.signal || AbortSignal.timeout(5000) });
  };
}

/** Cached JWKS is refreshed on an unknown kid, including actual Keycloak signing-key rotation. */
export function createAccessTokenVerifier({ issuer = process.env.OIDC_ISSUER || 'http://localhost:8481/realms/budgetflow-lab5',
  audience = 'budgetflow-api', keyResolver, fetchImpl = oidcTransport(issuer) } = {}) {
  let resolverPromise;
  async function resolver() {
    if (keyResolver) return keyResolver;
    resolverPromise ??= (async () => {
      const response = await fetchImpl(`${issuer}/.well-known/openid-configuration`);
      if (!response.ok) throw new HttpError(503, 'Identity provider is unavailable');
      const discovery = await response.json();
      if (discovery.issuer !== issuer || new URL(discovery.jwks_uri).origin !== new URL(issuer).origin) {
        throw new HttpError(503, 'Invalid identity provider metadata');
      }
      return createRemoteJWKSet(new URL(discovery.jwks_uri), {
        cacheMaxAge: 300000, cooldownDuration: 1000, timeoutDuration: 5000, [customFetch]: fetchImpl
      });
    })().catch(error => { resolverPromise = undefined; throw error; });
    return resolverPromise;
  }
  return async token => {
    const { payload } = await jwtVerify(token, await resolver(), { issuer, audience, algorithms: ['RS256'], requiredClaims: ['sub', 'exp', 'iat'] });
    if (payload.typ !== 'Bearer' || typeof payload.sub !== 'string' || typeof payload.scope !== 'string') throw new HttpError(401, 'Access token required');
    return { claims: payload, userId: localUserId(payload.iss, payload.sub), scopes: new Set(payload.scope.split(' ')) };
  };
}

const verify = createAccessTokenVerifier();
export async function authenticate(req, res, next) {
  const match = req.headers.authorization?.match(/^Bearer ([^\s]{1,16000})$/);
  try {
    if (!match) throw new HttpError(401, 'Access token required');
    req.auth = await verify(match[1]);
    next();
  } catch (error) {
    res.set('WWW-Authenticate', 'Bearer realm="budgetflow-api"');
    next(new HttpError(error.status === 503 ? 503 : 401, error.status === 503 ? 'Identity provider unavailable' : 'Invalid or missing access token'));
  }
}

export function requireScope(scope) {
  return (req, _res, next) => {
    if (!req.auth.scopes.has(scope)) throw new HttpError(403, `Required scope: ${scope}`);
    next();
  };
}
export function assertOwner(auth, userId) {
  const id = uuid(userId, 'userId');
  if (auth.userId !== id) throw new HttpError(403, 'Access to another user is forbidden');
  return id;
}

/** This service identity can only validate users over a non-gateway route. */
export function requireTransactionService(req, _res, next) {
  if (req.auth.claims.azp !== 'budgetflow-transaction' || !req.auth.scopes.has('internal:users:read')) {
    throw new HttpError(403, 'Transaction Service identity required');
  }
  next();
}
