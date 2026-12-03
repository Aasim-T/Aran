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

test('mission setup distinguishes the recipient from someone inside Pad B', () => {
  assert.ok(cockpit.includes('Drop zone clear'));
  assert.ok(cockpit.includes('Someone inside the drop zone'));
  assert.ok(cockpit.includes('The recipient waits outside marked Pad B and collects the parcel after the drone leaves.'));
  assert.ok(cockpit.includes('The drop is blocked, not the recipient.'));
});

test('mission receipts stay visible until a completed flight exposes them in Flight Recorder', () => {
  assert.match(cockpit, /proofLinks\.length > 0 && !flight\?\.links\?\.length && <ul/);
  assert.match(source('FlightRecorder.jsx'), /result\.links\?\.length > 0/);
});
