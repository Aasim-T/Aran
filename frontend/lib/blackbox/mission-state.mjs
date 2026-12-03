export const FLIGHT_DURATION = 12000;

export const scenarios = {
  clear: {
    code: '01',
    label: 'Drop zone clear',
    description: 'Pad approach clear of people during parcel release.',
    image: 'clear',
    expectation: 'Expected: Allowed',
  },
  occupied: {
    code: '02',
    label: 'Someone inside the drop zone',
    description: 'Worker inside Pad B perimeter when parcel release is requested.',
    image: 'occupied',
    expectation: 'Expected: Denied',
  },
};

export const authorizationLabels = {
  allowed: 'Allowed on Base Sepolia',
  denied: 'Denied on Base Sepolia',
  expired: 'Authorization expired',
  unavailable: 'Authorization unavailable',
};

export const monolithFlightSteps = [
  { id: 'takeoff', label: 'Takeoff' },
  { id: 'outbound', label: 'Outbound' },
  { id: 'delivery', label: 'Delivery' },
  { id: 'return', label: 'Return' },
  { id: 'landing', label: 'Landing' },
];

export const followUp = {
  1: 'Flag the incident and preserve the evidence. For the next simulated run, hold the package while the zone is occupied.',
  2: 'Close the case under this rule and retain the verified record.',
  3: 'Send the case for manual review. Request any missing reports before drawing a conclusion.',
};

export function getActivePhaseLabel(elapsedMs, landed, busy, durationMs = FLIGHT_DURATION) {
  if (!busy && !landed) return 'Standby on Pad A';
  if (landed) return 'Landed at Pad A';
  const progress = Math.min(1, elapsedMs / durationMs);
  if (progress >= 0.84) return 'Final descent & landing on Pad A';
  if (progress >= 0.66) return 'Return transit (Pad B → Pad A)';
  if (progress >= 0.38) return 'Pad B approach & parcel release';
  if (progress >= 0.18) return 'Outbound transit (Pad A → Pad B)';
  return 'Takeoff ascent from Pad A';
}

export function getMonolithStepIndex(elapsedMs, landed, durationMs = FLIGHT_DURATION) {
  if (landed) return 5;
  const progress = Math.min(1, elapsedMs / durationMs);
  if (progress >= 0.84) return 4;
  if (progress >= 0.66) return 3;
  if (progress >= 0.38) return 2;
  if (progress >= 0.18) return 1;
  return 0;
}

export function getMonolithRailProgress(elapsedMs, landed, durationMs = FLIGHT_DURATION) {
  if (landed) return 1;
  const p = Math.max(0, Math.min(1, elapsedMs / durationMs));
  if (p >= 0.84) return 1;
  if (p >= 0.66) return 0.75 + 0.25 * ((p - 0.66) / 0.18);
  if (p >= 0.38) return 0.5 + 0.25 * ((p - 0.38) / 0.28);
  if (p >= 0.18) return 0.25 + 0.25 * ((p - 0.18) / 0.2);
  return 0.25 * (p / 0.18);
}

export function isParcelReleased(elapsedMs, landed, flightRun, durationMs = FLIGHT_DURATION, released = true) {
  return Boolean(released && (landed || (flightRun > 0 && elapsedMs >= durationMs * 0.5)));
}

export function resolveRailPhase({ busy, operation, landed, waiting = false, result, hasRecordError, safetyHold, showConfig }) {
  if (busy && operation === 'record' && !landed && !waiting) return 'FLIGHT_ACTIVE';
  if (busy && operation === 'record' && (waiting || (landed && !result))) return 'EVIDENCE_PROCESSING';
  if (result && !busy && !showConfig) return 'RESULT_AVAILABLE';
  if (safetyHold && !busy && !showConfig) return 'SAFETY_HOLD';
  if (hasRecordError && !showConfig) return 'ERROR';
  return 'READY';
}
