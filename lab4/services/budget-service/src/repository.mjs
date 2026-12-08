import { randomUUID } from 'node:crypto';

export async function projection(client, transactionId, userId) {
  return (await client.query('SELECT id AS "transactionId",user_id AS "userId",version,deleted FROM transaction_projection WHERE id=$1 AND user_id=$2', [transactionId, userId])).rows[0];
}

const columns = `id,user_id AS "userId",month,total_limit AS "totalLimit",currency,spent,
  (total_limit-spent)::numeric(24,2)::text AS remaining,
  ROUND(spent*100/total_limit,2)::text AS "usagePercent"`;

export async function lockUser(client, userId) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [userId]);
}
export async function create(client, value) {
  await client.query('INSERT INTO budgets(id,user_id,month,total_limit,currency) VALUES($1,$2,$3,$4,$5)',
    [randomUUID(), value.userId, value.month, value.totalLimit, value.currency]);
}
export async function find(client, userId, month) {
  return (await client.query(`SELECT ${columns} FROM budgets WHERE user_id=$1 AND month=$2`, [userId, month])).rows[0];
}
export async function applyEvent(client, event) {
  const claimed = await client.query('INSERT INTO processed_events(event_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING event_id', [event.eventId]);
  if (!claimed.rowCount) return false;
  const d = event.data;
  const result = await client.query(`INSERT INTO transaction_projection(id,user_id,version,type,amount,date,deleted)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO UPDATE SET
    user_id=EXCLUDED.user_id,version=EXCLUDED.version,type=EXCLUDED.type,amount=EXCLUDED.amount,date=EXCLUDED.date,deleted=EXCLUDED.deleted
    WHERE transaction_projection.version < EXCLUDED.version RETURNING id`,
  [d.transactionId, d.userId, d.version, d.type, d.amount, d.date, ['TransactionDeleted', 'TransactionCompensated'].includes(event.eventType)]);
  return result.rowCount > 0;
}

export async function recordSagaFailure(client, event, reason) {
  await lockUser(client, event.data.userId);
  const result = await client.query(`INSERT INTO processed_events(event_id) VALUES($1)
    ON CONFLICT DO NOTHING RETURNING event_id`, [event.eventId]);
  if (!result.rowCount) return false;
  await client.query(`INSERT INTO saga_failures(event_id,saga_id,transaction_id,reason,failure_mode)
    VALUES($1,$2,$3,$4,$5)`, [event.eventId, event.data.sagaId, event.data.transactionId, reason, event.data.sagaFailureMode]);
  return true;
}
export async function refresh(client, userId) {
  return (await client.query(`UPDATE budgets b SET spent=(SELECT COALESCE(SUM(p.amount),0)
    FROM transaction_projection p WHERE p.user_id=b.user_id AND to_char(p.date,'YYYY-MM')=b.month
    AND p.type='expense' AND NOT p.deleted) WHERE b.user_id=$1
    RETURNING ${columns},notified_80,notified_100,notified_exceeded,
    spent*100>=total_limit*80 AS hit80,spent>=total_limit AS hit100,spent>total_limit AS exceeded`, [userId])).rows;
}
export async function markThresholds(client, row) {
  await client.query(`UPDATE budgets SET notified_80=notified_80 OR $2,notified_100=notified_100 OR $3,
    notified_exceeded=notified_exceeded OR $4 WHERE id=$1`, [row.id, row.hit80, row.hit100, row.exceeded]);
}
