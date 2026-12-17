import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserFailure } from '../security/browser-diagnostics.mjs';

test('Browser failure diagnostics classify the error without retaining credentials or callback values', () => {
  const error = Object.assign(new Error('Timeout 30000ms exceeded while waiting for scheduled navigations at http://localhost/auth/callback?code=private-code&state=private-state password=private-password'), { name: 'TimeoutError' });
  const result = browserFailure(error);
  assert.equal(result.errorType, 'TimeoutError');
  assert.deepEqual(result.reasons, ['timeout', 'navigation']);
  assert.doesNotMatch(JSON.stringify(result), /private-|password|callback\?/);
  assert.equal(browserFailure(new Error('net::ERR_CONNECTION_REFUSED at http://localhost?secret=private')).networkCode, 'net::ERR_CONNECTION_REFUSED');
});
