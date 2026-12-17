import * as service from './service.mjs';
import { requireScope, assertOwner } from '../../../shared/auth.mjs';
export function routes(app, pool) {
  app.post('/api/budgets', requireScope('budgets:write'), async (req, res) => {
    assertOwner(req.auth, req.body?.userId); res.status(201).json(await service.create(pool, req.body));
  });
  app.get('/api/budgets/:userId/:month', requireScope('budgets:read'), async (req, res) => {
    assertOwner(req.auth, req.params.userId); res.json(await service.find(pool, req.params.userId, req.params.month));
  });
}
