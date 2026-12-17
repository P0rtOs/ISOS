import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

export function browserFailure(error) {
  const message = typeof error?.message === 'string' ? error.message : '';
  const reasons = [
    ['timeout', /timeout|timed out/i],
    ['navigation', /navigation|navigations/i],
    ['not-visible', /not visible|hidden/i],
    ['not-stable', /not stable/i],
    ['not-enabled', /not enabled|disabled/i],
    ['blocked-pointer', /intercepts pointer|does not receive pointer/i],
    ['detached', /detached/i],
    ['closed', /closed|crashed/i]
  ].filter(([, pattern]) => pattern.test(message)).map(([name]) => name);
  const code = message.match(/\bnet::ERR_[A-Z_]+\b/)?.[0];
  return { errorType: ['TimeoutError', 'Error', 'TypeError'].includes(error?.name) ? error.name : 'Error', reasons, ...(code ? { networkCode: code } : {}) };
}

export async function recordBrowserFailure(page, error, stage, details = {}) {
  const result = { timestamp: new Date().toISOString(), stage, ...browserFailure(error), ...details };
  if (page && !page.isClosed()) {
    try { result.pagePath = new URL(page.url()).pathname; } catch {}
    for (const [name, selector] of [['loginButtonVisible', '#kc-login'], ['loginErrorVisible', '#input-error'], ['authenticated', '#authenticated']]) {
      result[name] = await page.locator(selector).isVisible().catch(() => null);
    }
    result.loginButtonEnabled = await page.locator('#kc-login').isEnabled({ timeout: 1000 }).catch(() => null);
  }
  const folder = new URL('../../.runtime/browser-diagnostics/', import.meta.url);
  await mkdir(folder, { recursive: true });
  const filename = `login-${randomUUID()}.json`;
  await writeFile(new URL(filename, folder), JSON.stringify(result, null, 2));
  return { ...result, artifact: `.runtime/browser-diagnostics/${filename}` };
}
