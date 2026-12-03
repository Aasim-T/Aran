export const TOPOLOGY_NODES = [
  {
    id: 'base-seal',
    network: 'base',
    step: '01',
    chain: 'Base Sepolia',
    chainId: '84532',
    contract: 'FlightRegistry.sol',
    title: 'Seal & Case Intake',
    summary: 'Commits checkpoint hashes, encrypted bundle SHA-256, frame digest, and opens the dispute case.',
    events: ['FlightOpened', 'Checkpoint', 'FlightSealed', 'CaseOpened'],
    trust: 'Recorder submits checkpoints and seal; distinct reviewer opens activeCase.',
    linkKeys: ['seal', 'case', 'checkpoints'],
  },
  {
    id: 'unichain',
    network: 'unichain',
    step: '02',
    chain: 'Unichain Sepolia',
    chainId: '1301',
    contract: 'FlightEvidence.sol',
    title: 'Independent Reports',
    summary: 'Captures independent release observation and EfficientDet-Lite0 vision attestation.',
    events: ['Observation', 'Vision'],
    trust: 'Separate observer and modelSigner accounts must match committed frame and bundle digests.',
    linkKeys: ['observer', 'vision'],
  },
  {
    id: 'lasna',
    network: 'lasna',
    step: '03',
    chain: 'Reactive Lasna',
    chainId: '5318007',
    contract: 'FlightJudge.sol',
    title: 'Central Coordination',
    summary: 'Subscribes to Base and Unichain logs, matches digests by flightId + actionId, enforces 90s cron deadline.',
    events: ['CaseEvaluated', 'CRON10 (90s)'],
    trust: 'Evaluates safety rule v1 once all evidence matches or closes incomplete cases after 90s.',
    linkKeys: ['lasna'],
  },
  {
    id: 'base-callback',
    network: 'base',
    step: '04',
    chain: 'Base Sepolia',
    chainId: '84532',
    contract: 'FlightRegistry.sol',
    title: 'Callback Verdict',
    summary: 'Records the immutable verdict delivered through the Reactive Callback Proxy.',
    events: ['VerdictPublished'],
    trust: 'Guarded by onlyServiceProvider and onlyCallbackSender(reactive); clears activeCase.',
    linkKeys: ['callback'],
  },
];

export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function classifyError(message) {
  const lower = String(message || '').toLowerCase();
  if (!lower) return null;
  if (
    lower.startsWith('attach ') ||
    lower.startsWith('enter ') ||
    lower.includes('choose a valid') ||
    lower.includes('under 5 mb')
  ) {
    return { label: 'Missing required input', tone: 'warning' };
  }
  if (
    lower.includes('readable') ||
    lower.includes('json') ||
    lower.includes('missing registry') ||
    lower.includes('missing transaction') ||
    lower.includes('deployment file') ||
    lower.includes('verdict proof')
  ) {
    return { label: 'Invalid file or JSON structure', tone: 'danger' };
  }
  if (
    lower.includes('rpc') ||
    lower.includes('network') ||
    lower.includes('fetch') ||
    lower.includes('timeout') ||
    lower.includes('rate') ||
    lower.includes('unavailable') ||
    lower.includes('did not succeed')
  ) {
    return { label: 'RPC or receipt retrieval failure', tone: 'danger' };
  }
  return { label: 'Cryptographic or receipt mismatch', tone: 'danger' };
}

export async function inspectClientFile(kind, file) {
  if (!file) return null;
  if (file.size <= 0) {
    return { state: 'invalid', message: 'Selected file is empty (0 bytes).' };
  }
  if (file.size > 5_000_000) {
    return { state: 'invalid', message: 'File exceeds the 5 MB intake limit.' };
  }
  const lowerName = file.name.toLowerCase();

  if (kind === 'packet') {
    if (!lowerName.endsWith('.aran') && !lowerName.endsWith('.aegis') && !lowerName.endsWith('.rotorwitness')) {
      return { state: 'invalid', message: 'Expected an .aran, .aegis, or .rotorwitness encrypted packet.' };
    }
    try {
      const parsed = JSON.parse(await file.text());
      if (parsed && parsed.version === 1 && typeof parsed.iv === 'string' && typeof parsed.ciphertext === 'string') {
        return { state: 'formatted', message: 'Envelope ok' };
      }
      return { state: 'invalid', message: 'Envelope missing v1 iv/ciphertext fields.' };
    } catch {
      return { state: 'invalid', message: 'Packet file is not valid JSON envelope syntax.' };
    }
  }

  if (!lowerName.endsWith('.json')) {
    return { state: 'invalid', message: 'Expected a .json artifact.' };
  }

  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { state: 'invalid', message: 'JSON root must be an object.' };
    }
    if (kind === 'proof') {
      if (
        !parsed.flightId ||
        !parsed.transactions ||
        typeof parsed.transactions !== 'object' ||
        !Array.isArray(parsed.transactions.checkpoints)
      ) {
        return { state: 'invalid', message: 'Proof JSON requires flightId, transactions, and checkpoints.' };
      }
      return { state: 'formatted', message: 'Proof schema ok' };
    }
    if (kind === 'deployment') {
      if (!parsed.registry || !parsed.source || !parsed.judge) {
        return { state: 'invalid', message: 'Deployment manifest requires registry, source, and judge.' };
      }
      return { state: 'formatted', message: 'Manifest ok' };
    }
  } catch {
    return { state: 'invalid', message: 'Malformed JSON syntax.' };
  }
  return null;
}

export function validateHexKeyFormat(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return null;
  const normalized = trimmed.startsWith('0x') || trimmed.startsWith('0X') ? trimmed.slice(2) : trimmed;
  if (!/^[0-9a-fA-F]+$/.test(normalized)) {
    return { state: 'invalid', message: 'Contains non-hexadecimal characters.' };
  }
  if (normalized.length !== 64) {
    return { state: 'invalid', message: `Expected 64 hex chars (256-bit); currently ${normalized.length}.` };
  }
  return { state: 'formatted', message: '256-bit hex' };
}
