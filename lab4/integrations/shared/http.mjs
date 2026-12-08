import express from 'express';
import { randomUUID } from 'node:crypto';
import { tokenMatches } from './permissions.mjs';
import { approvalSchema, userIdSchema } from './schemas.mjs';
import { errorResult, IntegrationError } from './errors.mjs';
import { requireToken } from './config.mjs';

/** Authenticated local integration API. The operator token is not multi-user identity. */
export function createIntegrationApp(config) {
  requireToken(config);
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.set('X-Request-Id', req.requestId);
    const host = req.headers.host?.split(':')[0];
    const origin = req.headers.origin;
    const allowedHosts = ['localhost', '127.0.0.1', 'llm-client', 'mcp-server', 'a2a-producer', 'a2a-consumer'];
    if (!allowedHosts.includes(host) || (origin && !['http://localhost:6274', 'http://127.0.0.1:6274'].includes(origin))) {
      return res.status(403).json({ error: { code: 'INVALID_ORIGIN', message: 'Only local integration clients are allowed' } });
    }
    next();
  });
  app.use(express.json({ limit: '32kb', strict: true }));
  app.get('/health', (_req, res) => res.json({ status: 'ready', service: process.env.SERVICE_NAME || 'lab4' }));
  app.use((req, _res, next) => {
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    if (!tokenMatches(token, config.accessToken)) return next(new IntegrationError('UNAUTHORIZED', 'A local bearer token is required', 401));
    const actor = userIdSchema.safeParse(req.headers['x-budgetflow-user']);
    if (!actor.success) return next(new IntegrationError('USER_REQUIRED', 'X-BudgetFlow-User must identify the selected demo user'));
    req.actorUserId = actor.data;
    next();
  });
  return app;
}

export function registerApprovalRoute(app, approvals) {
  app.post('/approvals', (req, res) => {
    const parsed = approvalSchema.safeParse(req.body);
    if (!parsed.success) throw new IntegrationError('INVALID_ARGUMENTS', 'Approval must contain a valid exact transaction');
    res.status(201).json(approvals.issue(req.actorUserId, parsed.data.transaction));
  });
}

export function finishIntegrationApp(app) {
  app.use((_req, _res, next) => next(new IntegrationError('NOT_FOUND', 'Integration route not found', 404)));
  app.use((error, _req, res, _next) => {
    const status = error.type === 'entity.too.large' ? 413 : error.type === 'entity.parse.failed' ? 400 : error.status || 500;
    res.status(status).json({ error: error.type === 'entity.too.large' ? { code: 'BODY_LIMIT', message: 'Request is too large' } : errorResult(error) });
  });
}

export function listen(app, defaultPort, closeExtra = async () => {}) {
  const server = app.listen(Number(process.env.PORT || defaultPort), '0.0.0.0');
  async function close() { await closeExtra(); await new Promise(resolve => server.close(resolve)); }
  process.once('SIGTERM', () => void close());
  process.once('SIGINT', () => void close());
  return server;
}
