import { list } from './service.mjs';
import { requireScope, assertOwner } from '../../../shared/auth.mjs';
export function routes(app, pool) {
  app.get('/api/notifications', requireScope('notifications:read'), async (req, res) => {
    assertOwner(req.auth, req.query.userId); res.json(await list(pool, req.query));
  });
}
