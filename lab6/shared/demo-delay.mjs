import { setTimeout as delay } from 'node:timers/promises';

export async function demoDelay(req, _res, next) {
  if (process.env.OBSERVABILITY_DEMO_ENABLED === 'true' && req.path.startsWith('/api/')) {
    const value = req.headers['x-budgetflow-demo-delay-ms'];
    if (typeof value === 'string' && /^\d{1,4}$/.test(value)) await delay(Math.min(Number(value), 2000));
  }
  next();
}
