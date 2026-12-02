export const releaseGateAbi = [
  'function recorder() view returns (address)',
  'function modelSigner() view returns (address)',
  'function _CALLBACK_SENDER() view returns (address)',
  'function _SERVICE_PROVIDER() view returns (address)',
  'function requestRelease(bytes32 requestId, bytes32 frame)',
  'function attest(bytes32 requestId, bytes32 frame, bytes32 model, bytes32 result, uint8 finding)',
  'function requests(bytes32 requestId) view returns (bytes32 frame, bytes32 result, uint64 expiresAt, uint8 decision, uint8 finding)',
  'function status(bytes32 requestId) view returns (uint8)',
  'event ReleaseResolved(bytes32 indexed requestId, bytes32 frame, bytes32 result, bool allowed)',
];

export const releasePolicyAbi = [
  'function gate() view returns (address)',
  'function configure(address gate)',
  'event ReleaseEvaluated(bytes32 indexed requestId, bytes32 frame, bytes32 result, bool allowed)',
];

export function releaseDisposition(authorization, time, controlledFixture = false) {
  const {status, expiresAt} = authorization;
  const expired = status === 'allowed' && (!Number.isSafeInteger(expiresAt) || time >= expiresAt);
  const executed = status === 'allowed' && !expired && !controlledFixture;
  const violation = controlledFixture && status === 'denied';
  return {status: expired ? 'expired' : status, executed, reported: executed || violation, violation};
}
