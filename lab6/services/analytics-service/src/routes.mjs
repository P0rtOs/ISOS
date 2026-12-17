import { summary } from './service.mjs';
import { requireScope, assertOwner } from '../../../shared/auth.mjs';
export function routes(app, pool) {
  app.get('/api/analytics/summary', requireScope('analytics:read'), async (req, res) => {
    assertOwner(req.auth, req.query.userId); res.json(await summary(pool, req.query));
  });
}
