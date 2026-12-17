import express from 'express';
import pg from 'pg';
import { IncidentLedger } from './incidents.mjs';

const pool = new pg.Pool({ max: 3, connectionTimeoutMillis: 2000, statement_timeout: 3000 });
pool.on('error', () => {});
await pool.query(`CREATE TABLE IF NOT EXISTS incidents (
  incident_key TEXT PRIMARY KEY, lease_token UUID NOT NULL, lease_until TIMESTAMPTZ NOT NULL,
  ticket_key TEXT, completed_at TIMESTAMPTZ
)`);
const ledger = new IncidentLedger(pool);
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '256kb' }));
app.get('/health', (_req, res) => res.json({ status: 'ready' }));
app.post('/claim', async (req, res) => res.json(await ledger.claim(req.body)));
app.post('/complete', async (req, res) => res.json(await ledger.complete(req.body)));
app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.status ? error.message : 'Incident storage failed' }));
const server = app.listen(3000, '0.0.0.0');
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { server.close(); await pool.end(); });
