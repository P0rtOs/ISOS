import { createHash, randomUUID } from 'node:crypto';

export function incidentInput(input) {
  const { alert, jiraUrl, projectKey, issueType = 'Task' } = input;
  if (!alert || !['firing', 'resolved'].includes(alert.status) || !/^[a-f0-9]{8,64}$/i.test(alert.fingerprint || '') || !Number.isFinite(Date.parse(alert.startsAt))) {
    throw Object.assign(new Error('Expected alert status, fingerprint and startsAt'), { status: 400 });
  }
  const url = new URL(jiraUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw Object.assign(new Error('Invalid Jira URL'), { status: 400 });
  if (!/^[A-Z][A-Z0-9_]{1,30}$/.test(projectKey || '') || typeof issueType !== 'string' || !issueType.trim() || issueType.length > 80) {
    throw Object.assign(new Error('Invalid Jira project or issue type'), { status: 400 });
  }
  const key = createHash('sha256').update(`${alert.fingerprint}:${alert.startsAt}`).digest('hex');
  const dedupLabel = `budgetflow-${key}`;
  const name = String(alert.labels?.alertname || 'BudgetFlow alert').slice(0, 100);
  const component = String(alert.labels?.component || alert.labels?.service || alert.labels?.instance || 'unknown').slice(0, 150);
  const description = [`Alert: ${name}`, `Service / instance: ${component}`, `Severity: ${alert.labels?.severity || 'unknown'}`,
    `Started: ${alert.startsAt}`, `Description: ${String(alert.annotations?.description || alert.annotations?.summary || '').slice(0, 4000)}`,
    `Source: ${String(alert.generatorURL || '').slice(0, 2000)}`, `Incident: ${key}`].join('\n');
  return { key, dedupLabel, alert, jiraUrl: url.href.replace(/\/$/, ''), projectKey, issueType,
    ticket: { fields: { project: { key: projectKey }, issuetype: { name: issueType }, summary: `${name}: ${component}`.slice(0, 255), description, labels: [dedupLabel] } } };
}

export class IncidentLedger {
  constructor(pool) { this.pool = pool; }

  async claim(input) {
    const value = incidentInput(input);
    if (value.alert.status === 'resolved') return { state: 'resolved', key: value.key };
    const lease = randomUUID();
    const result = await this.pool.query(`INSERT INTO incidents(incident_key, lease_token, lease_until)
      VALUES($1,$2,now()+interval '120 seconds') ON CONFLICT(incident_key) DO UPDATE
      SET lease_token=EXCLUDED.lease_token, lease_until=EXCLUDED.lease_until
      WHERE incidents.ticket_key IS NULL AND incidents.lease_until < now()
      RETURNING incident_key`, [value.key, lease]);
    if (result.rowCount) return { ...value, state: 'claimed', lease };
    const { rows } = await this.pool.query('SELECT ticket_key FROM incidents WHERE incident_key=$1', [value.key]);
    if (rows[0]?.ticket_key) return { state: 'duplicate', key: value.key, ticketKey: rows[0].ticket_key };
    throw Object.assign(new Error('Incident is leased; retry after 120 seconds'), { status: 409 });
  }

  async complete({ key, lease, ticketKey }) {
    if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(ticketKey || '')) throw Object.assign(new Error('Invalid Jira issue key'), { status: 400 });
    const result = await this.pool.query(`UPDATE incidents SET ticket_key=$3, completed_at=now()
      WHERE incident_key=$1 AND lease_token=$2 RETURNING ticket_key`, [key, lease, ticketKey]);
    if (!result.rowCount) throw Object.assign(new Error('Lease lost; retry the original alert'), { status: 409 });
    return { state: 'created', ticketKey, key };
  }
}
