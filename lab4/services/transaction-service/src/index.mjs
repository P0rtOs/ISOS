import { startService } from '../../../shared/runtime.mjs';
import { routes } from './routes.mjs';
import { handle, startTimeoutWorker } from './saga-service.mjs';
await startService({ schemaUrl: new URL('./schema.sql', import.meta.url), routes, publisher: true,
  consumer: { queue: 'transactions.saga-results', handle }, worker: startTimeoutWorker });
