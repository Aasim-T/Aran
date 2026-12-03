export const visionFindings = ['', 'Person in zone', 'No person detected', 'Uncertain'];

export const recordMeta = {
  'Flight started': { category: 'Operation', phase: 'Pad A launch', shortLabel: 'Started' },
  'Drop intended': { category: 'Operation', phase: 'Pad B approach', shortLabel: 'Intended' },
  'Camera captured': { category: 'Camera', phase: 'Approach snapshot', shortLabel: 'Camera' },
  'Vision reported': { category: 'Vision', phase: 'Model attestation', shortLabel: 'Vision' },
  'Release authorization': { category: 'Policy', phase: 'Release gate', shortLabel: 'Release auth' },
  'Actuator observed': { category: 'Actuator', phase: 'Parcel release', shortLabel: 'Actuator' },
  'Flight closed': { category: 'Operation', phase: 'Pad A seal', shortLabel: 'Closed' },
};

export const simulatorPhaseWindows = [
  { id: 'takeoff', label: 'Takeoff', weight: 18 },
  { id: 'outbound', label: 'Outbound', weight: 20 },
  { id: 'delivery', label: 'Delivery', weight: 28 },
  { id: 'return', label: 'Return', weight: 18 },
  { id: 'landing', label: 'Landing', weight: 16 },
];

export function formatValue(value) {
  if (typeof value === 'boolean') return value ? 'true (confirmed)' : 'false';
  if (value && typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function formatCompactPayload(kind, value) {
  if (typeof value === 'boolean') return value ? 'Confirmed' : 'False';
  if (value && typeof value === 'object') {
    if (typeof value.status === 'string') return `Status: ${value.status}`;
    if (typeof value.executed === 'boolean') return value.executed ? 'Executed' : 'Held aboard';
    if (typeof value.finding === 'number') return `Finding #${value.finding}`;
    return JSON.stringify(value);
  }
  const str = String(value);
  if (kind === 'Camera captured' && str.startsWith('0x') && str.length > 20) {
    return `${str.slice(0, 10)}…${str.slice(-6)}`;
  }
  return str;
}

export function formatHexPreview(hex, expanded) {
  if (!hex || typeof hex !== 'string') return '';
  if (expanded || hex.length <= 28) return hex;
  return `${hex.slice(0, 14)}…${hex.slice(-10)}`;
}

export function formatDeltaMs(deltaMs) {
  if (deltaMs >= 1000) return `+${(deltaMs / 1000).toFixed(2)}s`;
  return `+${deltaMs}ms`;
}

export function clampSelectionIndex(selectedIndex, recordCount) {
  if (!recordCount || recordCount <= 0) return 0;
  return Math.max(0, Math.min(selectedIndex, recordCount - 1));
}

export function computeChronographNodes(records) {
  if (!Array.isArray(records) || !records.length) return { tMin: 0, tMax: 0, spanMs: 0, nodes: [] };
  const tMin = records[0].fields[3];
  const tMax = records.at(-1).fields[3];
  const spanMs = Math.max(0, tMax - tMin);
  const laneLastPillPct = [-100, -100, -100];
  const MIN_LANE_GAP_PCT = 21;

  const nodes = records.map((record, index) => {
    const [, , sequence, time, kind] = record.fields;
    const meta = recordMeta[kind] || { category: 'Event', phase: 'Flight', shortLabel: kind };
    const deltaMs = Math.max(0, time - tMin);
    const rawPct = spanMs > 0 ? (deltaMs / spanMs) * 100 : 0;

    let chosenLane = -1;
    let bestLane = 0;
    for (let lane = 0; lane < 3; lane++) {
      if (rawPct - laneLastPillPct[lane] >= MIN_LANE_GAP_PCT) {
        chosenLane = lane;
        break;
      }
      if (laneLastPillPct[lane] < laneLastPillPct[bestLane]) {
        bestLane = lane;
      }
    }
    if (chosenLane === -1) {
      chosenLane = bestLane;
    }

    const unclampedPillPct =
      laneLastPillPct[chosenLane] < 0
        ? rawPct
        : Math.max(rawPct, laneLastPillPct[chosenLane] + MIN_LANE_GAP_PCT);
    const pillPct = Math.min(100, Math.max(0, unclampedPillPct));
    laneLastPillPct[chosenLane] = pillPct;

    return {
      index,
      record,
      sequence,
      kind,
      meta,
      time,
      deltaMs,
      isoTime: new Date(time).toISOString(),
      rawPct,
      pillPct,
      lane: chosenLane,
    };
  });

  return { tMin, tMax, spanMs, nodes };
}
