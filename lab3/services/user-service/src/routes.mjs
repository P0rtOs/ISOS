import * as service from './service.mjs';
import * as repository from './repository.mjs';

export function routes(app, pool) {
  app.post('/api/users', async (req, res) => res.status(201).json(await service.create(pool, req.body)));
  app.get('/api/users', async (_req, res) => res.json(await repository.list(pool)));
  app.get('/api/users/:id', async (req, res) => res.json(await service.find(pool, req.params.id)));
}
