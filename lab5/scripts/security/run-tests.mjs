import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const folder = new URL('../../.runtime/', import.meta.url); await mkdir(folder, { recursive: true });
const checks = ['test:security:unit', 'test:security', 'test:browser', 'test', 'test:integration', 'test:saga', 'test:resilience', 'test:scale', 'demo', 'check'];
const results = [];
for (const script of checks) {
  // All command names are constants; no credentials or user text are shell arguments.
  const windows = process.platform === 'win32';
  const child = spawnSync(windows ? process.env.ComSpec : 'npm', windows ? ['/d', '/s', '/c', `npm.cmd run ${script}`] : ['run', script], {
    cwd: root, encoding: 'utf8', timeout: 300000, maxBuffer: 4 * 1024 * 1024
  });
  const log = `${child.stdout || ''}\n${child.stderr || ''}`;
  await writeFile(new URL(`lab5-${script.replaceAll(':', '-')}.log`, folder), log);
  const passed = Number(log.match(/\bpass\s+(\d+)/)?.[1] || 0);
  const failed = Number(log.match(/\bfail\s+(\d+)/)?.[1] || 0);
  const skipped = Number(log.match(/\bskipped\s+(\d+)/)?.[1] || 0);
  results.push({ script, exitCode: child.status, passed, failed, skipped });
  console.log(`${child.status === 0 ? 'PASS' : 'FAIL'} ${script}${passed || failed || skipped ? `: ${passed} passed / ${failed} failed / ${skipped} skipped` : ''}`);
  if (child.status !== 0) {
    console.error(log.slice(-6000));
    await writeFile(new URL('lab5-test-results.json', folder), JSON.stringify(results, null, 2));
    process.exit(1);
  }
}
await writeFile(new URL('lab5-test-results.json', folder), JSON.stringify(results, null, 2));
console.log('All sequential checks completed. No stop/restart test ran alongside browser login.');
