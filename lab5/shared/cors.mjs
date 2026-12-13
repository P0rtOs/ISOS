import { HttpError } from './validation.mjs';

const origins = new Set(['https://cad.kpi.ua', 'http://localhost:8482']);
const methods = new Set(['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS']);
const headers = new Set(['authorization', 'content-type']);

/** CORS controls browser access, independently of JWT authentication. No credential cookies. */
export function cors(req, res, next) {
  res.vary('Origin');
  const origin = req.headers.origin;
  if (origin && !origins.has(origin)) throw new HttpError(403, 'Origin is not allowed');
  if (origin) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Access-Control-Expose-Headers', 'X-Request-Id, X-Instance-Id, WWW-Authenticate, Retry-After');
  }
  if (req.method !== 'OPTIONS') return next();
  const method = req.headers['access-control-request-method'];
  const requested = (req.headers['access-control-request-headers'] || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  if (!origin || !methods.has(method) || requested.some(value => !headers.has(value))) throw new HttpError(403, 'Preflight is not allowed');
  res.set('Access-Control-Allow-Methods', [...methods].join(', '));
  res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.set('Access-Control-Max-Age', '600');
  res.status(204).end();
}
