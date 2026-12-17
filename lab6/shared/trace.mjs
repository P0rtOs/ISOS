import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, randomUUID } from 'node:crypto';
import { log } from './log.mjs';

export const traceStorage = new AsyncLocalStorage();
const hex = size => randomBytes(size).toString('hex');

export function parseTraceparent(value) {
  if (typeof value !== 'string') return null;
  const match = /^00-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/.exec(value);
  if (!match || /^0+$/.test(match[1]) || /^0+$/.test(match[2])) return null;
  return { traceId: match[1], spanId: match[2], flags: match[3] };
}

export function createContext(value, requestId) {
  const parent = parseTraceparent(value);
  return { traceId: parent?.traceId || hex(16), spanId: hex(8), parentSpanId: parent?.spanId,
    flags: parent?.flags || '01', ...(requestId ? { requestId } : {}) };
}

export function traceparent(context = traceStorage.getStore()) {
  return context ? `00-${context.traceId}-${context.spanId}-${context.flags}` : undefined;
}

export function diagnosticContext() {
  const context = traceStorage.getStore();
  return context ? { traceparent: traceparent(context), ...(context.requestId ? { requestId: context.requestId } : {}) } : undefined;
}

export function withEventContext(event, operation) {
  const context = createContext(event?.diagnostics?.traceparent);
  const requestId = event?.diagnostics?.requestId;
  if (typeof requestId === 'string' && /^[0-9a-f-]{36}$/.test(requestId)) context.requestId = requestId;
  return traceStorage.run(context, operation);
}

export function traceHttp(req, res, next) {
  req.requestId = randomUUID();
  const context = createContext(req.headers.traceparent, req.requestId);
  traceStorage.run(context, () => {
    res.set('X-Request-Id', req.requestId).set('X-Trace-Id', context.traceId).set('traceparent', traceparent(context));
    const path = req.path;
    res.on('finish', () => traceStorage.run(context, () => log('HTTP request completed', {
      method: req.method, route: typeof req.route?.path === 'string' ? req.route.path : path.startsWith('/api/') ? 'unmatched-api' : 'unmatched',
      status: res.statusCode
    })));
    next();
  });
}

export async function tracedFetch(url, options = {}) {
  const parent = traceStorage.getStore();
  if (!parent) return fetch(url, options);
  const context = createContext(traceparent(parent), parent.requestId);
  return traceStorage.run(context, async () => {
    const headers = new Headers(options.headers);
    headers.set('traceparent', traceparent(context));
    try {
      const response = await fetch(url, { ...options, headers });
      log('HTTP dependency completed', { dependency: new URL(url).hostname, status: response.status });
      return response;
    } catch (error) {
      log('HTTP dependency failed', { dependency: new URL(url).hostname }, 'warn');
      throw error;
    }
  });
}
