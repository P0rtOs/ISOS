import os from 'node:os';
import { instanceId } from '../../../shared/log.mjs';
import * as v from '../../../shared/validation.mjs';
import * as service from './service.mjs';
import * as repository from './repository.mjs';
import * as saga from './saga-service.mjs';
import { requireScope, assertOwner } from '../../../shared/auth.mjs';

export function routes(app, pool) {
  const read = requireScope('transactions:read'); const write = requireScope('transactions:write');
  app.get('/api/transactions/debug/instance', read, (_req, res) => res.json({ service: 'transaction-service', instanceId, hostname: os.hostname(), status: 'running' }));
  app.post('/api/transactions/sagas', write, async (req, res) => {
    assertOwner(req.auth, req.body?.userId); res.status(202).json(await saga.create(pool, req.body, req.requestId));
  });
  app.get('/api/transactions/sagas/:sagaId', read, async (req, res) => {
    const value = await saga.find(pool, req.params.sagaId); assertOwner(req.auth, value.userId); res.json(value);
  });
  app.post('/api/transactions', write, async (req, res) => {
    assertOwner(req.auth, req.body?.userId); res.status(201).json(await service.create(pool, req.body, req.requestId));
  });
  app.get('/api/transactions', read, async (req, res) => {
    const userId = req.query.userId === undefined ? req.auth.userId : assertOwner(req.auth, req.query.userId);
    const month = req.query.month === undefined ? null : v.month(req.query.month);
    res.json(await repository.list(pool, userId, month));
  });
  app.get('/api/transactions/:id', read, async (req, res) => {
    const value = await service.find(pool, req.params.id); assertOwner(req.auth, value.userId); res.json(value);
  });
  app.patch('/api/transactions/:id', write, async (req, res) => {
    assertOwner(req.auth, (await service.find(pool, req.params.id)).userId); res.json(await service.update(pool, req.params.id, req.body));
  });
  app.delete('/api/transactions/:id', write, async (req, res) => {
    assertOwner(req.auth, (await service.find(pool, req.params.id)).userId); await service.remove(pool, req.params.id); res.sendStatus(204);
  });
  app.get('/api/categories', read, async (_req, res) => res.json(await repository.categories(pool)));
  app.post('/api/categories', requireScope('categories:write'), async (req, res) => res.status(201).json(await service.createCategory(pool, req.body)));
}
