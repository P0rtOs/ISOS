import { recordBrowserFailure } from './browser-diagnostics.mjs';

export function browserLoginTimeout() {
  const value = Number(process.env.BROWSER_LOGIN_TIMEOUT_MS || 60000);
  if (!Number.isSafeInteger(value) || value < 1000 || value > 120000) throw new Error('BROWSER_LOGIN_TIMEOUT_MS must be an integer from 1000 to 120000');
  return value;
}

export async function submitBrowserLogin(page, username, password, { timeoutMs = browserLoginTimeout() } = {}) {
  let stage = 'username';
  try {
    await page.locator('#username').fill(username, { timeout: timeoutMs });
    stage = 'password';
    await page.locator('#password').fill(password, { timeout: timeoutMs });
    stage = 'submit';
    await page.locator('#kc-login').click({ noWaitAfter: true, timeout: timeoutMs });
  } catch (error) {
    const diagnostics = await recordBrowserFailure(page, error, stage);
    const failure = new Error(`Browser login failed at ${stage}; ${diagnostics.errorType}; reasons=${diagnostics.reasons.join(',') || 'unknown'}; diagnostics=${diagnostics.artifact}; credentials omitted`);
    failure.browserDiagnostics = diagnostics;
    throw failure;
  }
}
