import { randomUUID } from 'node:crypto';
const columns = 'id,event_id AS "eventId",event_type AS "eventType",user_id AS "userId",month,threshold,message,data,created_at AS "createdAt"';
export async function create(pool, event, message) {
  return (await pool.query(`INSERT INTO notifications(id,event_id,event_type,user_id,month,threshold,message,data)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id`,
  [randomUUID(), event.eventId, event.eventType, event.data.userId, event.data.month, event.data.threshold, message, event.data])).rowCount > 0;
}
export async function list(pool, userId, month) {
  return (await pool.query(`SELECT ${columns} FROM notifications
    WHERE ($1::uuid IS NULL OR user_id=$1) AND ($2::text IS NULL OR month=$2) ORDER BY created_at,id`, [userId, month])).rows;
}
