import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Contract, FetchRequest, JsonRpcProvider, Wallet, getAddress } from 'ethers';
import { bytesOf, sha256 } from './evidence.mjs';
import { infer } from './infer.mjs';
import { logsFor, networks } from './chain.mjs';
import { confirmedLogReceipt } from './takeoff.mjs';
import { releaseGateAbi, releasePolicyAbi } from './release.mjs';

export async function releaseSigner(role, provider) {
  const { LOCALAPPDATA, ARAN_WALLET_DIR } = process.env;
  const store = ARAN_WALLET_DIR || (LOCALAPPDATA && join(LOCALAPPDATA, 'AEGIS-testnet-wallets'));
  const keyPath = process.env['ARAN_' + role + '_KEYSTORE'] || (store && join(store, role + '.json'));
  const passwordPath = process.env['ARAN_' + role + '_PASSWORD_FILE'] || (store && join(store, role + '.password'));
  if (!keyPath || !passwordPath) throw new Error('Wallet paths are not configured for ' + role);
  const [key, password] = await Promise.all([readFile(keyPath, 'utf8'), readFile(passwordPath, 'utf8')]);
  return (await Wallet.fromEncryptedJson(key, password.trimEnd())).connect(provider);
}

export async function releaseProviders(operation) {
  const provider = (url) => {
    const request = new FetchRequest(url);
    request.timeout = 10000;
    request.setThrottleParams({maxAttempts: 2});
    return new JsonRpcProvider(request, undefined, {batchMaxCount: 1});
  };
  const base = provider(process.env.BASE_RPC_URL || networks.base.rpc);
  const lasna = provider(process.env.LASNA_RPC_URL || networks.lasna.rpc);
  try {
    const [b, l] = await Promise.all([base.getNetwork(), lasna.getNetwork()]);
    if (b.chainId !== 84532n || l.chainId !== 5318007n) throw new Error('Release requires Base Sepolia and Reactive Lasna');
    return await operation(base, lasna);
  } finally {
    base.destroy();
    lasna.destroy();
  }
}

export const releaseManifestPath = () => resolve(process.env.ARAN_RELEASE_DEPLOYMENT || 'release-deployment.json');

export async function runRelease(requestId, scene, expectedFrame) {
  if (!['clear', 'occupied'].includes(scene) || !/^0x[0-9a-f]{64}$/.test(requestId)) throw new Error('Invalid release request');
  const image = await readFile(resolve('public/blackbox', scene + '.png'));
  const frame = await sha256(image);
  if (frame !== expectedFrame) throw new Error('The requested frame does not match the scenario');
  const {gate: gateAddress, policy: policyAddress} = JSON.parse(await readFile(releaseManifestPath(), 'utf8'));
  return releaseProviders(async (base, lasna) => {
    const gate = new Contract(gateAddress, releaseGateAbi, base);
    const policy = new Contract(policyAddress, releasePolicyAbi, lasna);
    const [recorder, model, configuredRecorder, configuredModel, source, callbackSender, callbackProxy] = await Promise.all([
      releaseSigner('RECORDER', base), releaseSigner('MODEL', base), gate.recorder(), gate.modelSigner(),
      policy.gate(), gate._CALLBACK_SENDER(), gate._SERVICE_PROVIDER(),
    ]);
    if (recorder.address !== configuredRecorder || model.address !== configuredModel
        || source !== getAddress(gateAddress) || callbackSender !== getAddress(policyAddress)
        || callbackProxy !== getAddress(networks.base.proxy)) throw new Error('Release deployment or wallet configuration mismatch');

    const lasnaStart = await lasna.getBlockNumber();
    const confirmation = async (tx) => {
      const receipt = await (await tx).wait(1, 20000);
      if (receipt?.status !== 1) throw new Error('Transaction was not confirmed');
      return receipt;
    };
    const request = await confirmation(gate.connect(recorder).requestRelease(requestId, frame));
    const expiresAt = Number((await gate.requests(requestId)).expiresAt);
    const links = [['Release request', networks.base.explorer + request.hash]];
    let vision;
    try { vision = await infer(image); }
    catch { return {requestId, status: 'unavailable', expiresAt, links}; }
    if (vision.frame !== frame || ![1, 2, 3].includes(vision.finding)) {
      return {requestId, status: 'unavailable', expiresAt, links};
    }
    const result = await sha256(bytesOf(vision));
    if (Number(await gate.status(requestId)) === 4) return {requestId, status: 'expired', expiresAt, links, vision};
    const attestation = await confirmation(gate.connect(model).attest(requestId, frame, vision.model, result, vision.finding));
    links.push(['Vision attestation', networks.base.explorer + attestation.hash]);
    const deadline = expiresAt * 1000 + 5000;
    while (Date.now() < deadline) {
      const state = Number(await gate.status(requestId));
      if (state === 4) return {requestId, status: 'expired', expiresAt, links, vision};
      if (state === 2 || state === 3) {
        const allowed = state === 2;
        const [evaluations, callbacks] = await Promise.all([
          logsFor(policy, 'ReleaseEvaluated', requestId, lasnaStart),
          logsFor(gate, 'ReleaseResolved', requestId, request.blockNumber),
        ]);
        const matching = event => event.args.frame === frame && event.args.result === result && event.args.allowed === allowed;
        const evaluated = evaluations.find(matching);
        const callback = callbacks.find(matching);
        if (evaluated && callback) {
          const [evaluation, resolution] = await Promise.all([
            confirmedLogReceipt(lasna, evaluated),
            confirmedLogReceipt(base, callback),
          ]);
          links.push(['Lasna evaluation', networks.lasna.explorer + evaluation.hash],
            ['Base authorization', networks.base.explorer + resolution.hash]);
          const receipts = [
            {role: 'request', chainId: Number(networks.base.id), hash: request.hash},
            {role: 'attestation', chainId: Number(networks.base.id), hash: attestation.hash},
            {role: 'evaluation', chainId: Number(networks.lasna.id), hash: evaluation.hash},
            {role: 'callback', chainId: Number(networks.base.id), hash: resolution.hash},
          ];
          return {requestId, status: allowed ? 'allowed' : 'denied', expiresAt, links, vision, receipts};
        }
      }
      await sleep(1500);
    }
    return {requestId, status: 'unavailable', expiresAt, links, vision};
  });
}
