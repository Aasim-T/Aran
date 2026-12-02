import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const source = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const cockpit = source('DroneConsole.jsx');
test('cockpit keeps the existing simulator and all three display panels', () => {
  for (const component of ['FlightScene', 'CameraEvidence', 'FlightRecorder', 'VerificationPanel']) {
    assert.ok(cockpit.includes('<' + component), component);
  }
  assert.match(cockpit, /gated=\{gated\} waiting=\{false\} released=\{Boolean\(decision\?\.executed\)\}/);
  assert.match(cockpit, /Connect wallet/);
});
test('cockpit keeps provenance, packet compatibility and signed event counts', () => {
  assert.match(cockpit, /Published on-chain verdict/);
  assert.match(cockpit, /No live verdict/);
  assert.match(cockpit, /flight\.aran/);
  assert.match(source('VerificationPanel.jsx'), /\.aran,\.aegis,\.rotorwitness/);
  assert.doesNotMatch(source('FlightRecorder.jsx'), /\/ 5 linked records/);
});
test('wait and release visibility remain tied to the simulator decision', () => {
  const css = source('drone.css');
  assert.match(css, /\[data-waiting="true"\][\s\S]*?animation-play-state: paused/);
  for (const status of ['false', 'true']) assert.ok(css.includes('[data-released="' + status + '"]'));
});
