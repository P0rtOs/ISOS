const columns = 'id,name,email,created_at AS "createdAt"';
export async function create(pool, name, email, identity) {
  const { rows } = await pool.query(`INSERT INTO users(id,name,email,oidc_issuer,oidc_subject) VALUES($1,$2,$3,$4,$5) RETURNING ${columns}`,
    [identity.userId, name, email, identity.claims.iss, identity.claims.sub]);
  return rows[0];
}
export async function find(pool, id) {
  return (await pool.query(`SELECT ${columns} FROM users WHERE id=$1`, [id])).rows[0];
}
export async function list(pool) {
  return (await pool.query(`SELECT ${columns} FROM users ORDER BY created_at,id`)).rows;
}
