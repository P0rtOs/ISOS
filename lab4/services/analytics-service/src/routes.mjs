import { summary, projection } from './service.mjs';
export function routes(app, pool) {
  app.get('/api/analytics/projections/:transactionId', async (req, res) => res.json(await projection(pool, req.params.transactionId, req.query.userId)));
  app.get('/api/analytics/summary', async (req, res) => res.json(await summary(pool, req.query)));
}
