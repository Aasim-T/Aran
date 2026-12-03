import { networks } from './chain.mjs';

const roles = [
  ['request', 'base', 'Release request'],
  ['attestation', 'base', 'Vision attestation'],
  ['evaluation', 'lasna', 'Lasna evaluation'],
  ['callback', 'base', 'Base authorization'],
];
const hashPattern = /^0x[0-9a-f]{64}$/i;

export async function readOperatorWallet(provider) {
  if (!provider?.request) throw new Error('Open Aran in a browser with an Ethereum wallet.');
  const [accounts, chain] = await Promise.all([
    provider.request({method: 'eth_accounts'}),
    provider.request({method: 'eth_chainId'}),
  ]);
  const account = accounts?.[0];
  if (!/^0x[0-9a-f]{40}$/i.test(account ?? '')) throw new Error('Connect a wallet before starting a mission.');
  if (chain?.toLowerCase() !== '0x14a34') throw new Error('Switch your wallet to Base Sepolia.');
  return account.toLowerCase();
}

export function releaseProofLinks(proof, requestId, frame) {
  if (!hashPattern.test(requestId) || !hashPattern.test(frame)
      || proof?.requestId !== requestId || proof?.vision?.frame !== frame
      || proof?.receipts?.length !== roles.length) throw new Error('Incomplete or mismatched testnet proof.');
  const seen = new Set();
  return roles.map(([role, chain, label]) => {
    const receipt = proof.receipts.find(r => r?.role === role);
    const hash = receipt?.hash?.toLowerCase?.();
    if (receipt?.chainId !== Number(networks[chain].id) || !hashPattern.test(hash ?? '')
        || /^0x0+$/i.test(hash) || seen.has(hash)) throw new Error('Invalid or duplicate testnet receipt.');
    seen.add(hash);
    return [label, networks[chain].explorer + hash];
  });
}

export function verifyLaunchProof(proof, requestId, frame, now) {
  if (proof?.status !== 'allowed') throw new Error('Testnet authorization did not allow takeoff.');
  if (!Number.isSafeInteger(proof.expiresAt) || now >= proof.expiresAt) throw new Error('Testnet authorization expired.');
  return releaseProofLinks(proof, requestId, frame);
}

export async function confirmedLogReceipt(provider, event) {
  const receipt = await provider.getTransactionReceipt(event.transactionHash);
  if (receipt?.status !== 1 || receipt.hash !== event.transactionHash || receipt.blockHash !== event.blockHash
      || !receipt.logs.some(log => log.index === event.index && log.address === event.address)) {
    throw new Error('The testnet receipt does not confirm the matching event.');
  }
  return receipt;
}
