export const participants = ['budget-service', 'analytics-service'];
const columns = `id AS "sagaId",transaction_id AS "transactionId",user_id AS "userId",status,
  completed_steps AS "completedSteps",compensated_steps AS "compensatedSteps",
  failure_mode AS "failureMode",failure_reason AS "failureReason",
  create_event_id AS "createEventId",compensation_event_id AS "compensationEventId",
  deadline_at AS "deadlineAt",created_at AS "createdAt",updated_at AS "updatedAt",snapshot,
  deadline_at<=now() AS expired`;

export async function create(client, sagaId, value, failureMode, timeoutMs, createEventId) {
  await client.query(`INSERT INTO transaction_sagas(id,transaction_id,user_id,snapshot,failure_mode,create_event_id,deadline_at)
    VALUES($1,$2,$3,$4,$5,$6,now()+($7::integer * interval '1 millisecond'))`,
  [sagaId, value.id, value.userId, value, failureMode, createEventId, timeoutMs]);
  await client.query('UPDATE transactions SET saga_id=$1 WHERE id=$2', [sagaId, value.id]);
}

export async function find(client, id, lock = false) {
  return (await client.query(`SELECT ${columns} FROM transaction_sagas WHERE id=$1${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0];
}

export async function claimResult(client, eventId, sagaId) {
  return (await client.query(`INSERT INTO saga_processed_events(event_id,saga_id) VALUES($1,$2)
    ON CONFLICT DO NOTHING RETURNING event_id`, [eventId, sagaId])).rowCount > 0;
}

export async function completeStep(client, sagaId, participant, compensation = false) {
  // Column selection is internal, never an identifier supplied by an HTTP request.
  const field = compensation ? 'compensated_steps' : 'completed_steps';
  await client.query(`UPDATE transaction_sagas SET ${field}=array_append(${field},$2),updated_at=now()
    WHERE id=$1 AND NOT ($2=ANY(${field}))`, [sagaId, participant]);
  const row = await find(client, sagaId);
  if (participants.every(name => (compensation ? row.compensatedSteps : row.completedSteps).includes(name))) {
    await client.query('UPDATE transaction_sagas SET status=$2,updated_at=now() WHERE id=$1',
      [sagaId, compensation ? 'compensated' : 'succeeded']);
  }
}

export async function markCompensating(client, id, reason, eventId) {
  await client.query(`UPDATE transaction_sagas SET status='compensating',failure_reason=$2,
    compensation_event_id=$3,updated_at=now() WHERE id=$1`, [id, reason, eventId]);
}

export async function expired(client) {
  return (await client.query(`SELECT ${columns} FROM transaction_sagas
    WHERE status='pending' AND deadline_at<=now() ORDER BY deadline_at FOR UPDATE SKIP LOCKED LIMIT 20`)).rows;
}

export async function assertMutable(client, transactionId) {
  const { rows } = await client.query(`SELECT s.status FROM transaction_sagas s
    JOIN transactions t ON t.saga_id=s.id WHERE t.id=$1`, [transactionId]);
  return !rows[0] || rows[0].status === 'succeeded';
}
