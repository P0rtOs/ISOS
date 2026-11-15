import { startService } from '../../../shared/runtime.mjs';
import { routes } from './routes.mjs';
import { handle } from './service.mjs';
await startService({ schemaUrl: new URL('./schema.sql', import.meta.url), routes,
  consumer: { queue: 'analytics.transactions', handle } });
