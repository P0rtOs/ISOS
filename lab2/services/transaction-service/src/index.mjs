import { startService } from '../../../shared/runtime.mjs';
import { routes } from './routes.mjs';
await startService({ schemaUrl: new URL('./schema.sql', import.meta.url), routes, publisher: true });
