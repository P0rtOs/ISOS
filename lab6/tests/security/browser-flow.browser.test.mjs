import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { chromium } from './fixtures.mjs';
import { submitBrowserLogin } from './browser-login.mjs';

test('Submitting login does not wait for a delayed navigation; the callback is awaited separately', { timeout: 30000 }, async () => {
  const app = express();
  let releaseAuthentication;
  const authentication = new Promise(resolve => { releaseAuthentication = resolve; });
  app.get('/', (_req, res) => res.send('<form action="/authenticate" method="post"><input id="username" name="username"><input id="password" name="password" type="password"><button id="kc-login" type="submit">Login</button></form>'));
  app.post('/authenticate', async (_req, res) => { await authentication; res.redirect('/callback'); });
  app.get('/callback', (_req, res) => res.send('<div id="complete">Signed in</div>'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(200);
    await page.goto(`http://127.0.0.1:${server.address().port}`, { timeout: 5000 });
    await submitBrowserLogin(page, 'local-user', 'local-password', { timeoutMs: 5000 });
    releaseAuthentication();
    await page.waitForURL(url => url.pathname === '/callback', { waitUntil: 'domcontentloaded', timeout: 5000 });
    assert.equal(await page.locator('#complete').innerText(), 'Signed in');
  } finally {
    releaseAuthentication();
    await browser?.close();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
