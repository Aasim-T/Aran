import { AbiCoder, Contract, JsonRpcProvider, ZeroHash, keccak256 } from 'ethers';
import { actionId, bytesOf, evaluateEvidence, sha256, verifyPacket } from './evidence.mjs';

export const registryAbi = [
  'function recorder() view returns (address)',
  'function openFlight(bytes32)',
  'function checkpoint(bytes32,uint32,bytes32,bytes32)',
  'function sealFlight(bytes32,uint32,uint32,bytes32,bytes32,bytes32,bytes32)',
  'function openCase(bytes32,uint32)',
  'function activeCase() view returns (bytes32)',
  'function verdicts(bytes32) view returns (uint8 outcome,uint8 reason,bytes32 evidence)',
  'event Checkpoint(bytes32 indexed flightId,uint32 count,bytes32 previous,bytes32 head)',
  'event FlightSealed(bytes32 indexed flightId,uint32 indexed actionId,bytes32 frame,bytes32 bundle,bytes32 head)',
  'event CaseOpened(bytes32 indexed flightId,uint32 indexed actionId)',
  'event VerdictPublished(bytes32 indexed flightId,uint8 outcome,uint8 reason,bytes32 evidence)',
];
export const sourceAbi = [
  'function observe(bytes32,uint32,bytes32,bytes32,bool)',
  'function attestVision(bytes32,uint32,bytes32,bytes32,bytes32,uint8)',
  'event Observation(bytes32 indexed flightId,uint32 indexed actionId,bytes32 frame,bytes32 bundle,bool released)',
  'event Vision(bytes32 indexed flightId,uint32 indexed actionId,bytes32 frame,bytes32 model,bytes32 result,uint8 finding)',
];
export const judgeAbi = [
  'function configure(address,address)',
  'function retryVerdict(bytes32)',
  'function cases(bytes32) view returns (uint64 deadline,uint32 action,uint8 outcome,uint8 reason,bytes32 evidenceDigest)',
  'event CaseEvaluated(bytes32 indexed flightId,uint32 indexed action,uint8 outcome,uint8 reason,bytes32 evidenceDigest)',
];

export const networks = {
  base: { id: 84532n, rpc: 'https://sepolia.base.org', explorer: 'https://sepolia.basescan.org/tx/',
    proxy: '0x476F44b11F5C942c58f4c8E3d0300E5710743585' },
  unichain: { id: 1301n, rpc: 'https://sepolia.unichain.org', explorer: 'https://sepolia.uniscan.xyz/tx/' },
  lasna: { id: 5318007n, rpc: 'https://lasna-rpc.rnk.dev', explorer: 'https://lasna.reactscan.net/tx/',
    system: '0x8888888888888888888888888888888888888888' },
};

export async function connect(deployment, urls = {}) {
  const providers = Object.fromEntries(Object.entries(networks).map(([name, net]) => [
    name, new JsonRpcProvider(urls[name] || net.rpc, undefined, { batchMaxCount: 1 }),
  ]));
  try {
    await Promise.all(Object.entries(providers).map(async ([name, provider]) => {
      if ((await provider.getNetwork()).chainId !== networks[name].id) throw new Error(`Invalid ${name} network`);
    }));
    return {
      providers,
      registry: new Contract(deployment.registry, registryAbi, providers.base),
      source: new Contract(deployment.source, sourceAbi, providers.unichain),
      judge: new Contract(deployment.judge, judgeAbi, providers.lasna),
    };
  } catch (error) {
    Object.values(providers).forEach(provider => provider.destroy());
    throw error;
  }
}

export async function logsFor(contract, name, flightId, fromBlock) {
  const latest = await contract.runner.getBlockNumber();
  const matches = [];
  const filter = contract.filters[name](flightId);
  let width = 500;
  for (let first = fromBlock; first <= latest;) {
    const last = Math.min(first + width - 1, latest);
    try {
      matches.push(...await contract.queryFilter(filter, first, last));
      first = last + 1;
    } catch (error) {
      if (error.response?.statusCode !== 413 || first === last) throw error;
      width = Math.floor((last - first + 1) / 2);
    }
  }
  return matches;
}

function sameAction(event, flightId) {
  return event && event.args[0] === flightId && Number(event.args[1]) === actionId;
}

async function receiptEvent(contract, hash, name, flightId) {
  if (!hash) return null;
  const receipt = await contract.runner.getTransactionReceipt(hash);
  if (receipt?.status !== 1) throw new Error(`Missing successful ${name} receipt`);
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== contract.target.toLowerCase()) continue;
    const event = contract.interface.parseLog(log);
    if (event?.name === name && event.args[0] === flightId) return event;
  }
  throw new Error(`Expected ${name} event is missing from the receipt`);
}

export function verdictDigest(flightId, seal, witness, vision) {
  return keccak256(AbiCoder.defaultAbiCoder().encode([
    'uint8', 'bytes32', 'uint32',
    'tuple(bytes32,bytes32,bytes32,bytes32,bytes32,bytes32,bytes32,bytes32,uint8,bool)',
  ], [1, flightId, actionId, [
    seal?.frame ?? ZeroHash, seal?.bundle ?? ZeroHash, seal?.head ?? ZeroHash,
    witness?.frame ?? ZeroHash, witness?.bundle ?? ZeroHash,
    vision?.frame ?? ZeroHash, vision?.model ?? ZeroHash, vision?.result ?? ZeroHash,
    vision?.finding ?? 0, witness?.released ?? false,
  ]]));
}

export async function readFlightAnchor(registry, proof) {
  const { flightId, transactions: tx } = proof;
  const [event, recorder, ...checkpoints] = await Promise.all([
    receiptEvent(registry, tx.seal, 'FlightSealed', flightId),
    registry.recorder(),
    ...tx.checkpoints.map(hash => receiptEvent(registry, hash, 'Checkpoint', flightId)),
  ]);
  if (!sameAction(event, flightId)) throw new Error('The Base seal receipt does not match the flight');
  return {
    flightId, recorder, frame: event.args.frame, bundle: event.args.bundle, head: event.args.head,
    checkpoints: checkpoints.map(checkpoint => ({
      count: Number(checkpoint.args.count), previous: checkpoint.args.previous, head: checkpoint.args.head,
    })),
  };
}

export async function verifyPublishedFlight(packet, key, proof, deployment, urls) {
  const { flightId, transactions: tx } = proof;
  const { providers, registry, source, judge } = await connect(deployment, urls);
  try {
    const [seal, observed, inferred, evaluated, published, opened] =
      await Promise.all([
        readFlightAnchor(registry, proof),
        receiptEvent(source, tx.observer, 'Observation', flightId),
        receiptEvent(source, tx.vision, 'Vision', flightId),
        receiptEvent(judge, tx.lasna, 'CaseEvaluated', flightId),
        receiptEvent(registry, tx.callback, 'VerdictPublished', flightId),
        receiptEvent(registry, tx.case, 'CaseOpened', flightId),
      ]);
    if (![evaluated, opened].every(event => sameAction(event, flightId)) || !published
      || (observed && !sameAction(observed, flightId)) || (inferred && !sameAction(inferred, flightId))) {
      throw new Error('Receipts do not prove the same case and action');
    }
    const witness = observed && { frame: observed.args.frame, bundle: observed.args.bundle, released: observed.args.released };
    const vision = inferred && { frame: inferred.args.frame, model: inferred.args.model, result: inferred.args.result,
      finding: Number(inferred.args.finding) };

    // Proof inputs are the reports actually accepted for the case before the deadline.
    const digest = verdictDigest(flightId, seal, witness, vision);
    const [outcome, reason] = evaluateEvidence({ ...seal, witness, vision });
    if (evaluated.args.evidenceDigest !== digest || published.args.evidence !== digest
      || Number(evaluated.args.outcome) !== outcome || Number(evaluated.args.reason) !== reason
      || Number(published.args.outcome) !== outcome || Number(published.args.reason) !== reason) {
      throw new Error('On-chain verdict differs from the supplied accepted evidence');
    }
    if (vision && (!proof.vision || proof.vision.frame !== vision.frame || proof.vision.model !== vision.model
      || proof.vision.finding !== vision.finding || await sha256(bytesOf(proof.vision)) !== vision.result)) {
      throw new Error('Vision result differs from the signed transaction');
    }

    const verified = await verifyPacket(packet, key, seal);
    return { ...verified, outcome, reason, witness, vision: vision ? proof.vision : null,
      links: [
        ['Flight seal', networks.base.explorer + tx.seal],
        ...(tx.observer ? [['Observer report', networks.unichain.explorer + tx.observer]] : []),
        ...(tx.vision ? [['Vision report', networks.unichain.explorer + tx.vision]] : []),
        ['Case opened', networks.base.explorer + tx.case],
        ['Lasna decision', networks.lasna.explorer + tx.lasna],
        ['Base callback', networks.base.explorer + tx.callback],
      ],
    };
  } finally {
    Object.values(providers).forEach(provider => provider.destroy());
  }
}
