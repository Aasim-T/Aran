import assert from 'node:assert/strict';
import test from 'node:test';
import { assess, canRelease, newMission, release, reportFault, requestLifetime } from './mission.mjs';

test('a clear scene can authorize one release before expiry', () => {
  const mission = assess(newMission(), 'clear', 'hash', 0);
  assert.equal(mission.request.status, 'Authorized');
  assert.equal(canRelease(mission, requestLifetime), false);
  assert.strictEqual(release(mission, requestLifetime), mission);
  const released = release(mission, 1);
  assert.equal(released.request.status, 'Consumed');
  assert.strictEqual(release(released, 2), released);
});

test('an occupied scene denies release and an observer fault suspends the mission', () => {
  const occupied = assess(newMission(), 'occupied', 'hash', 1);
  assert.equal(occupied.request.status, 'Denied');
  assert.strictEqual(release(occupied, 2), occupied);
  const suspended = reportFault(occupied, 2);
  assert.equal(suspended.reason, 'Unauthorized release');
  assert.strictEqual(assess(suspended, 'clear', 'new-hash', 3), suspended);
  const fresh = newMission(suspended.generation + 1, suspended.sequence);
  assert.equal(assess(fresh, 'clear', 'new-hash', 4).request.id, 2);
});

test('three consecutive poor frames suspend while a conclusive report resets the streak', () => {
  let mission = assess(newMission(), 'fog', 'first', 1);
  mission = assess(mission, 'occupied', 'occupied', 2);
  assert.equal(mission.streak, 0);
  for (let time = 3; time <= 5; time++) mission = assess(mission, 'fog', 'fog', time);
  assert.equal(mission.streak, 3);
  assert.equal(mission.reason, 'Degraded perception');
});
