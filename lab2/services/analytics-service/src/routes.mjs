import { summary } from './service.mjs';
export function routes(app, pool) {
  app.get('/api/analytics/summary', async (req, res) => res.json(await summary(pool, req.query)));
}
