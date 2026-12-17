import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

process.loadEnvFile(new URL('../../.env', import.meta.url));
process.env.PLAYWRIGHT_BROWSERS_PATH ||= fileURLToPath(new URL('../../.runtime/browsers', import.meta.url));
const { chromium } = await import('@playwright/test');
const authorization = `Basic ${Buffer.from(`admin:${process.env.GRAFANA_ADMIN_PASSWORD}`).toString('base64')}`;
const response = await fetch('http://localhost:8491/api/dashboards/uid/budgetflow-lab6', { headers: { Authorization: authorization } });
assert.equal(response.status, 200);
const { dashboard } = await response.json();
assert.equal(dashboard.panels.length, 10);
let queries = 0;
for (const panel of dashboard.panels) for (const target of panel.targets) {
  const expression = target.expr.replaceAll('$service', '.*').replaceAll('$instance', '.*');
  const result = await fetch(`http://localhost:8490/api/v1/query?query=${encodeURIComponent(expression)}`).then(r => r.json());
  assert.equal(result.status, 'success', panel.title);
  queries++;
}
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } });
  await page.goto('http://localhost:8491/login');
  await page.locator('input[name="user"]').fill('admin');
  await page.locator('input[name="password"]').fill(process.env.GRAFANA_ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.waitForURL(url => !url.pathname.startsWith('/login'));
  await page.goto('http://localhost:8491/d/budgetflow-lab6');
  await page.getByText('Business requests per second', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelectorAll('canvas').length >= 3);
  await page.waitForTimeout(1000);
  const folder = new URL('../../.runtime/screenshots/', import.meta.url);
  await mkdir(folder, { recursive: true });
  await page.screenshot({ path: fileURLToPath(new URL('lab6-grafana.png', folder)) });
} finally { await browser.close(); }
console.log(JSON.stringify({ result: 'PASS', panels: dashboard.panels.length, queries }));
