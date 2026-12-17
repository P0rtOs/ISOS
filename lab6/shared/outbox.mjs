import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { transaction } from './db.mjs';
import { service, log } from './log.mjs';
import { diagnosticContext, withEventContext } from './trace.mjs';

export const outboxSchema = `
CREATE TABLE IF NOT EXISTS outbox (
  id UUID PRIMARY KEY, routing_key TEXT NOT NULL, event JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(), published_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS outbox_pending ON outbox(created_at) WHERE published_at IS NULL;`;

export async function enqueue(client, eventType, routingKey, data) {
  const diagnostics = diagnosticContext();
  const event = { eventId: randomUUID(), eventType, source: service, occurredAt: new Date().toISOString(), data, ...(diagnostics ? { diagnostics } : {}) };
  await client.query('INSERT INTO outbox(id,routing_key,event) VALUES($1,$2,$3)', [event.eventId, routingKey, event]);
  if (diagnostics) log('Event enqueued', { eventId: event.eventId, eventType, transactionId: data.transactionId, routingKey });
  return event;
}

export function startOutbox(pool, broker) {
  let stopped = false;
  const done = (async () => {
    while (!stopped) {
      let sent = false;
      try {
        if (broker.ready) sent = await transaction(pool, async client => {
          const { rows } = await client.query('SELECT * FROM outbox WHERE published_at IS NULL ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1');
          if (!rows[0]) return false;
          const row = rows[0];
          await withEventContext(row.event, async () => {
            await broker.publish(row.routing_key, row.event);
            await client.query('UPDATE outbox SET published_at=now() WHERE id=$1', [row.id]);
            log('Event published', { eventType: row.event.eventType, eventId: row.id, transactionId: row.event.data?.transactionId, routingKey: row.routing_key });
          });
          return true;
        });
      } catch (error) { log('Outbox publication will retry', { error: error.message }, 'warn'); }
      if (!sent) await delay(250);
    }
  })();
  return async () => { stopped = true; await done; };
}
