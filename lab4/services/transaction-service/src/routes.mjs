import os from 'node:os';
import { instanceId } from '../../../shared/log.mjs';
import * as v from '../../../shared/validation.mjs';
import * as service from './service.mjs';
import * as repository from './repository.mjs';
import * as saga from './saga-service.mjs';

export function routes(app, pool) {
  app.get('/api/transactions/debug/instance', (_req, res) => res.json({ service: 'transaction-service', instanceId, hostname: os.hostname(), status: 'running' }));
  app.post('/api/transactions/sagas', async (req, res) => res.status(202).json(await saga.create(pool, req.body, req.requestId)));
  app.get('/api/transactions/sagas/:sagaId', async (req, res) => res.json(await saga.find(pool, req.params.sagaId)));
  app.post('/api/transactions', async (req, res) => res.status(201).json(await service.create(pool, req.body, req.requestId)));
  app.get('/api/transactions', async (req, res) => {
    const userId = req.query.userId === undefined ? null : v.uuid(req.query.userId, 'userId');
    const month = req.query.month === undefined ? null : v.month(req.query.month);
    res.json(await repository.list(pool, userId, month));
  });
  app.get('/api/transactions/:id', async (req, res) => res.json(await service.find(pool, req.params.id)));
  app.patch('/api/transactions/:id', async (req, res) => res.json(await service.update(pool, req.params.id, req.body)));
  app.delete('/api/transactions/:id', async (req, res) => { await service.remove(pool, req.params.id); res.sendStatus(204); });
  app.get('/api/categories', async (_req, res) => res.json(await repository.categories(pool)));
  app.post('/api/categories', async (req, res) => res.status(201).json(await service.createCategory(pool, req.body)));
}
