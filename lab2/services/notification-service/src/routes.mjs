import { list } from './service.mjs';
export function routes(app, pool) {
  app.get('/api/notifications', async (req, res) => res.json(await list(pool, req.query)));
}
