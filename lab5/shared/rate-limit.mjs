import { HttpError } from './validation.mjs';

/** A small per-process, per-subject fixed-window limiter; no financial data is stored. */
export function rateLimit({ max = Number(process.env.RATE_LIMIT_MAX || 100), windowMs = Number(process.env.RATE_LIMIT_WINDOW_MS || 10000), now = Date.now } = {}) {
  if (!Number.isInteger(max) || max < 1 || !Number.isInteger(windowMs) || windowMs < 100) throw new Error('Invalid rate limit configuration');
  const buckets = new Map();
  return (req, res, next) => {
    const time = now(); const key = `${req.auth.claims.iss}:${req.auth.claims.sub}`;
    if (buckets.size > 10000) for (const [id, row] of buckets) if (row.until <= time) buckets.delete(id);
    let row = buckets.get(key);
    if (!row || row.until <= time) { row = { count: 0, until: time + windowMs }; buckets.set(key, row); }
    if (++row.count > max) { res.set('Retry-After', String(Math.ceil((row.until - time) / 1000))); throw new HttpError(429, 'Rate limit exceeded'); }
    next();
  };
}
