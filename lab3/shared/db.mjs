import pg from 'pg';
import { setTimeout as delay } from 'node:timers/promises';
import { log } from './log.mjs';

// Keep DATE and NUMERIC values as exact strings at the JSON boundary.
pg.types.setTypeParser(1082, value => value);

export function createPool() {
  const pool = new pg.Pool({ max: 10, connectionTimeoutMillis: 3000, idleTimeoutMillis: 30000,
    statement_timeout: 15000, application_name: process.env.SERVICE_NAME });
  pool.on('error', error => log('Idle database connection failed', { error: error.message }, 'error'));
  return pool;
}

export async function transaction(pool, operation) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}

export async function migrate(pool, sql) {
  for (let attempt = 1; ; attempt++) {
    try {
      await transaction(pool, async client => {
        await client.query('SELECT pg_advisory_xact_lock(724195)');
        await client.query(sql);
      });
      return;
    } catch (error) {
      if (attempt >= 60) throw error;
      log('Waiting for database/schema', { attempt, error: error.message }, 'warn');
      await delay(2000);
    }
  }
}
