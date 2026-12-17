import express from 'express';
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const folder = '/data';
await mkdir(folder, { recursive: true });
let issues = [];
try { issues = JSON.parse(await readFile(`${folder}/issues.json`, 'utf8')); } catch {}
let failNext = false;
const app = express();
app.use(express.json());
app.get('/health', (_req, res) => res.json({ status: 'ready' }));
app.get('/issues', (_req, res) => res.json(issues));
app.post('/fail-next', (_req, res) => { failNext = true; res.json({ armed: true }); });
app.get('/rest/api/3/search/jql', (req, res) => {
  const label = String(req.query.jql).match(/labels = "([^"]+)"/)?.[1];
  res.json({ issues: issues.filter(issue => issue.fields.labels.includes(label)), isLast: true });
});
app.post('/rest/api/2/issue', async (req, res) => {
  if (failNext) { failNext = false; return res.status(503).json({ errorMessages: ['Controlled local Jira failure'] }); }
  const fields = req.body.fields;
  if (!fields?.project?.key || !fields.summary || !fields.description || !fields.labels?.length) return res.sendStatus(400);
  const issue = { id: String(issues.length + 1), key: `${fields.project.key}-${issues.length + 1}`, fields };
  issues.push(issue);
  await writeFile(`${folder}/issues.json`, JSON.stringify(issues, null, 2));
  res.status(201).json({ id: issue.id, key: issue.key });
});
app.listen(3000, '0.0.0.0');
