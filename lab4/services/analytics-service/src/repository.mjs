export async function projection(client, transactionId, userId) {
  return (await client.query('SELECT id AS "transactionId",user_id AS "userId",version,deleted FROM transaction_projection WHERE id=$1 AND user_id=$2', [transactionId, userId])).rows[0];
}
export async function applyEvent(client, event) {
  const result = await client.query('INSERT INTO processed_events(event_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING event_id', [event.eventId]);
  if (!result.rowCount) return false;
  const d = event.data;
  // Retain a versioned tombstone on delete so an older create cannot resurrect it.
  const applied = await client.query(`INSERT INTO transaction_projection(id,user_id,version,type,amount,date,deleted)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(id) DO UPDATE SET
    user_id=EXCLUDED.user_id,version=EXCLUDED.version,type=EXCLUDED.type,amount=EXCLUDED.amount,date=EXCLUDED.date,deleted=EXCLUDED.deleted
    WHERE transaction_projection.version < EXCLUDED.version RETURNING id`,
  [d.transactionId, d.userId, d.version, d.type, d.amount, d.date, ['TransactionDeleted', 'TransactionCompensated'].includes(event.eventType)]);
  return applied.rowCount > 0;
}
export async function summary(pool, userId, month) {
  const { rows } = await pool.query(`SELECT COUNT(*)::integer AS "transactionCount",
    COALESCE(SUM(amount) FILTER(WHERE type='income'),0)::numeric(24,2)::text AS "totalIncome",
    COALESCE(SUM(amount) FILTER(WHERE type='expense'),0)::numeric(24,2)::text AS "totalExpenses"
    FROM transaction_projection WHERE user_id=$1 AND to_char(date,'YYYY-MM')=$2 AND NOT deleted`, [userId, month]);
  return { userId, month, ...rows[0] };
}
