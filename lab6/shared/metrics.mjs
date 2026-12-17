import { Registry, Counter, Histogram, collectDefaultMetrics } from 'prom-client';
import { service, instanceId } from './log.mjs';

export function createMetrics({ defaults = true } = {}) {
  const registry = new Registry();
  registry.setDefaultLabels({ service, instance_id: instanceId });
  if (defaults) collectDefaultMetrics({ register: registry });
  const labelNames = ['method', 'route', 'status_class'];
  const requests = new Counter({ name: 'budgetflow_http_requests_total', help: 'Completed business HTTP requests', labelNames, registers: [registry] });
  const duration = new Histogram({ name: 'budgetflow_http_request_duration_seconds', help: 'Business HTTP duration in seconds',
    labelNames, buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 1, 1.5, 2.5, 5, 10], registers: [registry] });
  function middleware(req, res, next) {
    if (['/metrics', '/live', '/health'].includes(req.path) || /^\/api\/[^/]+\/health$/.test(req.path)) return next();
    const started = process.hrtime.bigint();
    res.once('finish', () => {
      const labels = {
        method: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS', 'HEAD'].includes(req.method) ? req.method : 'OTHER',
        route: typeof req.route?.path === 'string' ? req.route.path : 'unmatched', status_class: `${Math.floor(res.statusCode / 100)}xx`
      };
      requests.inc(labels);
      duration.observe(labels, Number(process.hrtime.bigint() - started) / 1e9);
    });
    next();
  }
  return { registry, middleware };
}
