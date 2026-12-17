export const relevantRoutes = ['transaction.created', 'transaction.updated', 'transaction.deleted', 'transaction.compensated'];

export async function collectLag(transactions, analytics, { batchSize = 500, maxBatches = 200 } = {}) {
  let cursor = null;
  for (let batch = 0; batch < maxBatches; batch++) {
    const { rows } = await transactions.query({ text: `SELECT id, created_at,
      GREATEST(0, EXTRACT(EPOCH FROM (clock_timestamp() - created_at)))::float8 AS age
      FROM outbox WHERE routing_key = ANY($1::text[])
      AND ($2::timestamptz IS NULL OR (created_at,id) > ($2::timestamptz,$3::uuid))
      ORDER BY created_at,id LIMIT $4`, values: [relevantRoutes, cursor?.created_at || null, cursor?.id || null, batchSize] });
    if (!rows.length) return 0;
    const applied = await analytics.query({ text: 'SELECT event_id FROM processed_events WHERE event_id = ANY($1::uuid[])', values: [rows.map(row => row.id)] });
    const processed = new Set(applied.rows.map(row => row.event_id));
    const oldest = rows.find(row => !processed.has(row.id));
    if (oldest) return Number(oldest.age);
    if (rows.length < batchSize) return 0;
    cursor = rows.at(-1);
  }
  throw new Error('Projection lag scan exceeded its bounded budget');
}
