import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export function docker(...args) {
  return execFileSync('docker', args, { cwd: root, encoding: 'utf8', timeout: 180000, maxBuffer: 16 * 1024 * 1024 }).trim();
}
export const compose = (...args) => docker('compose', ...args);
export async function query(expression) {
  const response = await fetch(`http://localhost:8490/api/v1/query?query=${encodeURIComponent(expression)}`, { signal: AbortSignal.timeout(10000) });
  const value = await response.json();
  if (value.status !== 'success') throw new Error(`Prometheus query failed: ${value.error}`);
  return value.data.result;
}
export async function until(operation, predicate = Boolean, timeout = 180000) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try { last = await operation(); if (predicate(last)) return last; } catch (error) { last = error.message; }
    await delay(1000);
  }
  throw new Error(`Timed out waiting for state: ${JSON.stringify(last)}`);
}
export async function alert(name, firing) {
  const result = await until(() => query(`ALERTS{alertname="${name}",alertstate="firing"}`), rows => firing ? rows.length > 0 : rows.length === 0);
  console.log(`${name}: ${firing ? 'FIRING' : 'resolved'}`);
  return result;
}
