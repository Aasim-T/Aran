import assert from 'node:assert/strict';
import test from 'node:test';
import { releaseDisposition } from '../lib/blackbox/release.mjs';

test('only a confirmed and unexpired allowance releases the simulated parcel', () => {
  for (const status of ['pending', 'denied', 'expired', 'unavailable', 'unknown']) {
    assert.equal(releaseDisposition({status, expiresAt: 20}, 10).executed, false);
  }
  assert.equal(releaseDisposition({status: 'allowed', expiresAt: 20}, 20).executed, false);
  assert.equal(releaseDisposition({status: 'allowed', expiresAt: 20}, 19).executed, true);
});

test('a controlled false release report flags a discrepancy without executing a drop', () => {
  assert.deepEqual(releaseDisposition({status: 'denied', expiresAt: 20}, 10, true), {
    status: 'denied', executed: false, reported: true, violation: true,
  });
  assert.equal(releaseDisposition({status: 'unavailable'}, 10, true).violation, false);
  assert.deepEqual(releaseDisposition({status: 'allowed', expiresAt: 20}, 10, true), {
    status: 'allowed', executed: false, reported: false, violation: false,
  });
});
