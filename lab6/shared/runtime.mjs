import { readFile } from 'node:fs/promises';
import { createPool, migrate } from './db.mjs';
import { createApp, finishApp } from './http.mjs';
import { Broker } from './broker.mjs';
import { outboxSchema, startOutbox } from './outbox.mjs';
import { log } from './log.mjs';

export async function startService({ schemaUrl, routes, consumer, publisher = false, worker }) {
  const pool = createPool();
  await migrate(pool, await readFile(schemaUrl, 'utf8') + (publisher ? outboxSchema : ''));
  if (process.env.SERVICE_NAME === 'transaction-service') {
    await pool.query('GRANT SELECT ON outbox TO budgetflow_monitor');
    await pool.query('CREATE INDEX IF NOT EXISTS outbox_monitoring ON outbox(created_at,id) INCLUDE (routing_key)');
  }
  if (process.env.SERVICE_NAME === 'analytics-service') await pool.query('GRANT SELECT ON processed_events TO budgetflow_monitor');
  const broker = consumer || publisher ? new Broker(consumer?.queue, event => consumer.handle(pool, event)) : null;
  broker?.start();
  const stopOutbox = publisher ? startOutbox(pool, broker) : null;
  const stopWorker = worker ? worker(pool) : null;
  const app = createApp(pool, broker);
  routes(app, pool);
  finishApp(app);
  const server = app.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => log('HTTP server listening'));
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    log('Graceful shutdown started');
    const deadline = setTimeout(() => process.exit(1), 10000).unref();
    await new Promise(resolve => server.close(resolve));
    if (stopWorker) await stopWorker();
    if (stopOutbox) await stopOutbox();
    if (broker) await broker.stop();
    await pool.end();
    clearTimeout(deadline);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}
