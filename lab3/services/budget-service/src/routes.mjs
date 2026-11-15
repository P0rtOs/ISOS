import * as service from './service.mjs';
export function routes(app, pool) {
  app.post('/api/budgets', async (req, res) => res.status(201).json(await service.create(pool, req.body)));
  app.get('/api/budgets/:userId/:month', async (req, res) => res.json(await service.find(pool, req.params.userId, req.params.month)));
}
