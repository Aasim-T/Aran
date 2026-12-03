import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampSelectionIndex,
  computeChronographNodes,
  formatCompactPayload,
  formatDeltaMs,
  formatHexPreview,
  formatValue,
  recordMeta,
  simulatorPhaseWindows,
  visionFindings,
} from './recorder-helpers.mjs';

function sampleRecords(t0 = 1_700_000_000_000) {
  return [
    { fields: ['aegis-flight-v1', '0xflight', 1, t0, 'Flight started', 1, 'Clear drop zone', '0x00'], hash: '0xh1', signature: '0xs1' },
    { fields: ['aegis-flight-v1', '0xflight', 2, t0 + 2, 'Drop intended', 1, true, '0xh1'], hash: '0xh2', signature: '0xs2' },
    { fields: ['aegis-flight-v1', '0xflight', 3, t0 + 700, 'Camera captured', 1, '0x' + 'ab'.repeat(32), '0xh2'], hash: '0xh3', signature: '0xs3' },
    { fields: ['aegis-flight-v1', '0xflight', 4, t0 + 701, 'Actuator observed', 1, true, '0xh3'], hash: '0xh4', signature: '0xs4' },
    { fields: ['aegis-flight-v1', '0xflight', 5, t0 + 1250, 'Flight closed', 1, true, '0xh4'], hash: '0xh5', signature: '0xs5' },
  ];
}

test('computeChronographNodes distributes clustered events into non-overlapping lanes', () => {
  const { tMin, spanMs, nodes } = computeChronographNodes(sampleRecords());
  assert.equal(tMin, 1_700_000_000_000);
  assert.equal(spanMs, 1250);
  assert.equal(nodes.length, 5);
  assert.equal(nodes[0].deltaMs, 0);
  assert.equal(nodes[2].meta.category, 'Camera');
  assert.equal(nodes[3].meta.category, 'Actuator');
  assert.notEqual(nodes[0].lane, nodes[1].lane);
  assert.notEqual(nodes[2].lane, nodes[3].lane);
  assert.equal(computeChronographNodes([]).nodes.length, 0);
});

test('formatting helpers keep hashes readable and compact for ledger cells', () => {
  assert.equal(formatDeltaMs(0), '+0ms');
  assert.equal(formatDeltaMs(719), '+719ms');
  assert.equal(formatDeltaMs(1250), '+1.25s');
  assert.equal(formatValue(true), 'true (confirmed)');
  assert.equal(formatValue(false), 'false');

  const frameDigest = '0x' + 'cd'.repeat(32);
  assert.equal(formatCompactPayload('Camera captured', frameDigest), '0xcdcdcdcd…cdcdcd');
  assert.equal(formatCompactPayload('Drop intended', true), 'Confirmed');

  assert.equal(formatHexPreview(frameDigest, false), '0xcdcdcdcdcdcd…cdcdcdcdcd');
  assert.equal(formatHexPreview(frameDigest, true), frameDigest);
});

test('selection clamping and simulator phase weights remain well-bounded on record replacement', () => {
  assert.equal(clampSelectionIndex(4, 5), 4);
  assert.equal(clampSelectionIndex(12, 5), 4);
  assert.equal(clampSelectionIndex(-2, 5), 0);
  assert.equal(clampSelectionIndex(3, 0), 0);

  const totalWeight = simulatorPhaseWindows.reduce((acc, w) => acc + w.weight, 0);
  assert.equal(totalWeight, 100);
  assert.equal(visionFindings[1], 'Person in zone');
  assert.equal(recordMeta['Flight closed'].shortLabel, 'Closed');
});
