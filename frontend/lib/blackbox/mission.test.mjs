import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FLIGHT_DURATION,
  followUp,
  getActivePhaseLabel,
  getMonolithRailProgress,
  getMonolithStepIndex,
  isParcelReleased,
  monolithFlightSteps,
  resolveRailPhase,
  scenarios,
} from './mission-state.mjs';

test('mission scenarios define expected profiles and outcomes', () => {
  assert.deepEqual(Object.keys(scenarios), ['clear', 'occupied', 'missing']);
  assert.equal(scenarios.clear.code, '01');
  assert.equal(scenarios.occupied.code, '02');
  assert.equal(scenarios.missing.code, '03');
  assert.equal(scenarios.clear.image, 'clear');
  assert.equal(scenarios.occupied.image, 'occupied');
  assert.equal(scenarios.missing.image, 'occupied');
  assert.match(followUp[1], /Flag the incident/i);
  assert.match(followUp[2], /Close the case/i);
  assert.match(followUp[3], /manual review/i);
});

test('flight progression maps cleanly across all five milestones and rail progress', () => {
  assert.deepEqual(
    monolithFlightSteps.map((s) => s.label),
    ['Takeoff', 'Outbound', 'Delivery', 'Return', 'Landing'],
  );

  assert.equal(getActivePhaseLabel(0, false, false), 'Standby on Pad A');
  assert.equal(getActivePhaseLabel(0, false, true), 'Takeoff ascent from Pad A');
  assert.equal(getActivePhaseLabel(FLIGHT_DURATION * 0.25, false, true), 'Outbound transit (Pad A → Pad B)');
  assert.equal(getActivePhaseLabel(FLIGHT_DURATION * 0.5, false, true), 'Pad B approach & parcel release');
  assert.equal(getActivePhaseLabel(FLIGHT_DURATION * 0.72, false, true), 'Return transit (Pad B → Pad A)');
  assert.equal(getActivePhaseLabel(FLIGHT_DURATION * 0.9, false, true), 'Final descent & landing on Pad A');
  assert.equal(getActivePhaseLabel(FLIGHT_DURATION, true, false), 'Landed at Pad A');

  assert.equal(getMonolithStepIndex(0, false), 0);
  assert.equal(getMonolithStepIndex(FLIGHT_DURATION * 0.2, false), 1);
  assert.equal(getMonolithStepIndex(FLIGHT_DURATION * 0.5, false), 2);
  assert.equal(getMonolithStepIndex(FLIGHT_DURATION * 0.7, false), 3);
  assert.equal(getMonolithStepIndex(FLIGHT_DURATION * 0.9, false), 4);
  assert.equal(getMonolithStepIndex(FLIGHT_DURATION, true), 5);

  assert.equal(getMonolithRailProgress(0, false), 0);
  assert.equal(getMonolithRailProgress(FLIGHT_DURATION * 0.18, false), 0.25);
  assert.equal(getMonolithRailProgress(FLIGHT_DURATION * 0.38, false), 0.5);
  assert.equal(getMonolithRailProgress(FLIGHT_DURATION * 0.66, false), 0.75);
  assert.equal(getMonolithRailProgress(FLIGHT_DURATION, true), 1);
});

test('parcel attachment holds before midpoint and releases at Pad B midpoint or landing', () => {
  assert.equal(isParcelReleased(0, false, 0), false);
  assert.equal(isParcelReleased(FLIGHT_DURATION * 0.49, false, 1), false);
  assert.equal(isParcelReleased(FLIGHT_DURATION * 0.5, false, 1), true);
  assert.equal(isParcelReleased(0, true, 1), true);
});

test('railPhase state machine enforces lifecycle transitions and previous-record retention', () => {
  assert.equal(
    resolveRailPhase({ busy: false, operation: 'record', landed: false, result: null, hasRecordError: false, showConfig: false }),
    'READY',
  );
  assert.equal(
    resolveRailPhase({ busy: true, operation: 'record', landed: false, result: null, hasRecordError: false, showConfig: false }),
    'FLIGHT_ACTIVE',
  );
  assert.equal(
    resolveRailPhase({ busy: true, operation: 'record', landed: true, result: null, hasRecordError: false, showConfig: false }),
    'EVIDENCE_PROCESSING',
  );
  assert.equal(
    resolveRailPhase({ busy: false, operation: 'record', landed: true, result: { outcome: 2 }, hasRecordError: false, showConfig: false }),
    'RESULT_AVAILABLE',
  );
  // Opening scenario selector after completion preserves result while displaying READY manifest
  assert.equal(
    resolveRailPhase({ busy: false, operation: 'record', landed: true, result: { outcome: 2 }, hasRecordError: false, showConfig: true }),
    'READY',
  );
  assert.equal(
    resolveRailPhase({ busy: false, operation: 'record', landed: true, result: null, hasRecordError: true, showConfig: false }),
    'ERROR',
  );
});
