import express from 'express';
import { log, instanceId, service } from './log.mjs';
import { HttpError } from './validation.mjs';
import { authenticate } from './auth.mjs';
import { cors } from './cors.mjs';
import { rateLimit } from './rate-limit.mjs';
import { traceHttp } from './trace.mjs';
import { createMetrics } from './metrics.mjs';
import { demoDelay } from './demo-delay.mjs';

export function createApp(pool, broker) {
  const app = express();
  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  const metrics = createMetrics();
  app.use(traceHttp);
  app.use((_req, res, next) => { res.set('X-Instance-Id', instanceId); next(); });
  app.use(metrics.middleware);
  app.get('/metrics', async (_req, res) => res.type(metrics.registry.contentType).send(await metrics.registry.metrics()));
  app.use(cors);
  app.get('/live', (_req, res) => res.json({ service, instanceId, status: 'alive' }));
  app.get(['/health', `/api/${process.env.API_PREFIX}/health`], async (_req, res) => {
    let database = false;
    try { await pool.query('SELECT 1'); database = true; } catch {  }
    const rabbitmq = broker ? broker.ready : null;
    const ready = database && (!broker || rabbitmq);
    res.status(ready ? 200 : 503).json({ service, instanceId, status: ready ? 'ready' : 'unavailable', database, rabbitmq });
  });
  app.use(authenticate);
  app.use(rateLimit());
  app.use(demoDelay);
  app.use(express.json({ limit: '32kb', strict: true }));
  return app;
}

export function finishApp(app) {
  app.use((_req, _res, next) => next(new HttpError(404, 'Route not found')));
  app.use((error, req, res, _next) => {
    let status = error.status || 500;
    let message = error.message;
    if (error.type === 'entity.parse.failed') { status = 400; message = 'Invalid JSON'; }
    if (error.code === '23505') { status = 409; message = 'Record already exists'; }
    if (error.code === '22P02' || error.code === '22003') { status = 400; message = 'Invalid input value'; }
    if (error.code?.startsWith('08') || ['57P01', 'ECONNREFUSED', 'ECONNRESET'].includes(error.code)) {
      status = 503; message = 'Database temporarily unavailable';
    }
    log('HTTP request failed', { requestId: req.requestId, status, error: error.message }, status >= 500 ? 'error' : 'warn');
    res.status(status).json({ error: status === 500 ? 'Internal server error' : message, requestId: req.requestId });
  });
}
