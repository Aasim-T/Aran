// Keep these demo policy thresholds aligned with DroneReactive.sol.
export const minimumQuality = 40;
export const maximumUncertain = 3;
export const requestLifetime = 120_000;

export const scenes = {
  clear: { label: 'Clear zone', observation: 'Clear', quality: 92 },
  occupied: { label: 'Person in zone', observation: 'Occupied', quality: 92 },
  fog: { label: 'Poor visibility', observation: 'Uncertain', quality: 24 },
};

export function newMission(generation = 1, sequence = 0) {
  return { generation, sequence, streak: 0, reason: null, request: null, events: [] };
}

function record(mission, message, time) {
  const events = [...mission.events, { message, time }];
  return { ...mission, events };
}

export function assess(mission, scene, frameHash, now) {
  if (mission.reason || canRelease(mission, now)) return mission;
  const evidence = scenes[scene];
  const uncertain = evidence.quality < minimumQuality || evidence.observation === 'Uncertain';
  const streak = uncertain ? mission.streak + 1 : 0;
  const reason = streak >= maximumUncertain ? 'Degraded perception' : null;
  const request = {
    id: mission.sequence + 1,
    scene,
    frameHash,
    expiresAt: now + requestLifetime,
    status: reason || uncertain || evidence.observation === 'Occupied' ? 'Denied' : 'Authorized',
    reported: false,
  };

  return record({
    ...mission, sequence: request.id, streak, reason, request,
  }, reason ? 'Mission suspended for degraded perception' : request.status, now);
}

export function canRelease(mission, now) {
  return !mission.reason && mission.request?.status === 'Authorized' && now < mission.request.expiresAt;
}

export function release(mission, now) {
  if (!canRelease(mission, now)) return mission;
  return record({
    ...mission, request: { ...mission.request, status: 'Consumed', reported: true },
  }, 'Release authorized and reported', now);
}

export function reportFault(mission, now) {
  if (mission.reason || mission.request?.status !== 'Denied' || mission.request.reported) return mission;
  return record({
    ...mission,
    reason: 'Unauthorized release',
    request: { ...mission.request, reported: true },
  }, 'Mission suspended after an unauthorized release', now);
}
