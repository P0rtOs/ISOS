import * as service from './service.mjs';
import * as repository from './repository.mjs';
import { requireScope, requireTransactionService, assertOwner } from '../../../shared/auth.mjs';

export function routes(app, pool) {
  app.get('/internal/users/:id', requireTransactionService, async (req, res) => res.json(await service.find(pool, req.params.id)));
  app.post('/api/users', requireScope('users:read'), async (req, res) => res.status(201).json(await service.create(pool, req.body, req.auth)));
  app.get('/api/users/me', requireScope('users:read'), async (req, res) => {
    let user = await repository.find(pool, req.auth.userId);
    if (!user) {
      const claims = req.auth.claims;
      try { user = await service.create(pool, { name: claims.name || claims.preferred_username || 'BudgetFlow user',
        email: claims.email || `${req.auth.userId}@identity.local` }, req.auth); }
      catch (error) { if (error.code !== '23505') throw error; user = await service.find(pool, req.auth.userId); }
    }
    res.json(user);
  });
  app.get('/api/users', requireScope('users:read'), async (req, res) => {
    const user = await repository.find(pool, req.auth.userId); res.json(user ? [user] : []);
  });
  app.get('/api/users/:id', requireScope('users:read'), async (req, res) => {
    assertOwner(req.auth, req.params.id); res.json(await service.find(pool, req.params.id));
  });
}
