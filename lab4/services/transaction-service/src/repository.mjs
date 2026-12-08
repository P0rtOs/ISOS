export const columns = 'id,user_id AS "userId",type,amount,currency,category_id AS "categoryId",date,description,version';
export async function categoryExists(client, id) {
  return (await client.query('SELECT 1 FROM categories WHERE id=$1', [id])).rowCount > 0;
}
export async function find(client, id, lock = false) {
  return (await client.query(`SELECT ${columns} FROM transactions WHERE id=$1${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0];
}
export async function list(client, userId, month) {
  return (await client.query(`SELECT ${columns} FROM transactions WHERE ($1::uuid IS NULL OR user_id=$1)
    AND ($2::text IS NULL OR to_char(date,'YYYY-MM')=$2) ORDER BY date,id`, [userId || null, month || null])).rows;
}
export async function insert(client, id, value) {
  return (await client.query(`INSERT INTO transactions(id,user_id,type,amount,currency,category_id,date,description)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${columns}`,
  [id, value.userId, value.type, value.amount, value.currency, value.categoryId, value.date, value.description])).rows[0];
}
export async function update(client, id, value) {
  return (await client.query(`UPDATE transactions SET type=$2,amount=$3,category_id=$4,date=$5,description=$6,version=version+1
    WHERE id=$1 RETURNING ${columns}`, [id, value.type, value.amount, value.categoryId, value.date, value.description])).rows[0];
}
export async function remove(client, id) { await client.query('DELETE FROM transactions WHERE id=$1', [id]); }
export async function categories(client) { return (await client.query('SELECT id,name FROM categories ORDER BY id')).rows; }
export async function createCategory(client, id, name) {
  return (await client.query('INSERT INTO categories(id,name) VALUES($1,$2) RETURNING id,name', [id, name])).rows[0];
}
