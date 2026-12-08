import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const queries = {
  'transaction-service': `SELECT id,user_id,amount::text,version FROM transactions WHERE user_id=$1 ORDER BY created_at`,
  'budget-service': `SELECT b.spent::text,b.total_limit::text,p.id AS transaction_id,p.version,p.deleted FROM budgets b
    JOIN transaction_projection p ON p.user_id=b.user_id WHERE b.user_id=$1 AND b.month='2026-10' AND p.id=$2`,
  'analytics-service': `SELECT id AS transaction_id,user_id,amount::text,version,deleted FROM transaction_projection WHERE user_id=$1 AND id=$2`
};

/** Operator-side SQL verification. No SQL or database credentials are exposed as tools to the model. */
export function verifyFinancialState(userId, transactionId) {
  const result = {};
  for (const [service, query] of Object.entries(queries)) {
    const code = `import pg from 'pg'; import {readFileSync} from 'node:fs';
      const {userId,transactionId,query}=JSON.parse(readFileSync(0,'utf8'));
      const pool=new pg.Pool();
      try { const {rows}=await pool.query(query,query.includes('$2')?[userId,transactionId]:[userId]); console.log(JSON.stringify(rows)); }
      finally { await pool.end(); }`;
    const output = execFileSync('docker', ['compose', 'exec', '-T', service, 'node', '--input-type=module', '-e', code], {
      cwd: root, input: JSON.stringify({ userId, transactionId, query }), encoding: 'utf8', timeout: 30000
    });
    result[service] = JSON.parse(output);
    assert.equal(result[service].length, 1, `${service} must contain exactly one matching record`);
  }
  const source = result['transaction-service'][0];
  assert.equal(source.id, transactionId); assert.equal(source.user_id, userId); assert.equal(source.amount, '250.00');
  const budget = result['budget-service'][0]; const analytics = result['analytics-service'][0];
  assert.equal(budget.spent, '250.00'); assert.equal(budget.total_limit, '1000.00'); assert.equal(analytics.amount, '250.00');
  for (const row of [budget, analytics]) {
    assert.equal(row.transaction_id, source.id); assert.equal(row.version, source.version); assert.equal(row.deleted, false);
  }
  return result;
}
