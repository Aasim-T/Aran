import {readFile, writeFile, rename, access, open} from 'node:fs/promises';
import {resolve} from 'node:path';
import {Contract, ContractFactory, getAddress, getCreateAddress, parseEther, formatEther} from 'ethers';
import {releaseManifestPath, releaseProviders, releaseSigner} from '../lib/blackbox/release-server.mjs';
import {releaseGateAbi, releasePolicyAbi} from '../lib/blackbox/release.mjs';
import {networks} from '../lib/blackbox/chain.mjs';

const json = async path => JSON.parse(await readFile(path, 'utf8'));
const manifest = releaseManifestPath();
const pending = manifest + '.pending';
async function exists(path) {
  try { await access(path); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function deploy(broadcast) {
  if (await exists(manifest)) throw new Error('Release deployment already exists');
  if (await exists(pending)) throw new Error('Inspect the previous release deployment receipts before retrying');
  const incident = await json(resolve(process.env.ARAN_DEPLOYMENT || 'blackbox-deployment.json'));
  const plan = {};
  await releaseProviders(async (base, lasna) => {
    const [baseWallet, lasnaWallet] = await Promise.all([releaseSigner('DEPLOYER', base), releaseSigner('DEPLOYER', lasna)]);
    const recorder = getAddress(incident.roles[0]);
    const model = getAddress(incident.roles[3]);
    if (baseWallet.address !== lasnaWallet.address || baseWallet.address === recorder || baseWallet.address === model) {
      throw new Error('Release deployment requires the same dedicated deployer on both testnets');
    }
    const prepare = async (name, wallet) => {
      const artifact = await json(resolve('../out', name + '.sol', name + '.json'));
      return new ContractFactory(artifact.abi, artifact.bytecode.object, wallet);
    };
    const policyFactory = await prepare('ReleasePolicy', lasnaWallet);
    const gateFactory = await prepare('ReleaseGate', baseWallet);
    const policyNonce = await lasnaWallet.getNonce('pending');
    const policy = getCreateAddress({from: lasnaWallet.address, nonce: policyNonce});
    const gateNonce = await baseWallet.getNonce('pending');
    const gate = getCreateAddress({from: baseWallet.address, nonce: gateNonce});
    const policyValue = parseEther('0.5');
    const gateValue = parseEther('0.002');
    const gateArgs = [networks.base.proxy, policy, recorder, model];
    const [baseCode, lasnaCode] = await Promise.all([base.getCode(networks.base.proxy), lasna.getCode(networks.lasna.system)]);
    if (baseCode === '0x' || lasnaCode === '0x') throw new Error('Missing testnet infrastructure code');
    for (const [name, wallet, tx, reserve] of [
      ['Lasna', lasnaWallet, await policyFactory.getDeployTransaction({value: policyValue}), 500000n],
      ['Base Sepolia', baseWallet, await gateFactory.getDeployTransaction(...gateArgs, {value: gateValue}), 0n],
    ]) {
      const [balance, gas, fee] = await Promise.all([wallet.provider.getBalance(wallet.address),
        wallet.estimateGas(tx), wallet.provider.getFeeData()]);
      const price = fee.maxFeePerGas ?? fee.gasPrice;
      if (price === null || balance < tx.value + (gas * 2n + reserve) * price) {
        throw new Error('Insufficient ' + name + ' test tokens');
      }
      console.log(name, 'deployer balance', formatEther(balance), 'contract funding', formatEther(tx.value));
    }
    if (!broadcast) return;
    const initial = await open(pending, 'wx');
    try { await initial.writeFile(JSON.stringify({gate, policy, gateNonce, policyNonce})); }
    finally { await initial.close(); }
    const confirmed = async (tx, key) => {
      plan[key] = tx.hash;
      await writeFile(pending, JSON.stringify({gate, policy, gateNonce, policyNonce, transactions: plan}, null, 2));
      if ((await tx.wait(1, 60000))?.status !== 1) throw new Error('Transaction not confirmed: ' + key);
      console.log(key, tx.hash);
    };
    const policyContract = await policyFactory.deploy({value: policyValue, nonce: policyNonce});
    if (await policyContract.getAddress() !== policy) throw new Error('Unexpected policy address');
    await confirmed(policyContract.deploymentTransaction(), 'policy');
    const gateContract = await gateFactory.deploy(...gateArgs, {value: gateValue, nonce: gateNonce});
    if (await gateContract.getAddress() !== gate) throw new Error('Unexpected gate address');
    await confirmed(gateContract.deploymentTransaction(), 'gate');
    const policyAdmin = new Contract(policy, releasePolicyAbi, lasnaWallet);
    await confirmed(await policyAdmin.configure(gate), 'configure');
    const gateReader = new Contract(gate, releaseGateAbi, base);
    if (await policyAdmin.gate() !== gate || await gateReader._CALLBACK_SENDER() !== policy
        || await gateReader._SERVICE_PROVIDER() !== getAddress(networks.base.proxy)
        || await gateReader.recorder() !== recorder || await gateReader.modelSigner() !== model) {
      throw new Error('On-chain release deployment differs from configuration');
    }
    await writeFile(pending, JSON.stringify({gate, policy, transactions: plan}, null, 2) + '\n');
    await rename(pending, manifest);
    console.log('Verified release deployment', gate, policy);
  });
}

const mode = process.argv.slice(2);
if (mode.length !== 1 || !['--check', '--broadcast'].includes(mode[0])) {
  console.error('Usage: node scripts/deploy-release.mjs --check|--broadcast');
  process.exitCode = 1;
} else {
  await deploy(mode[0] === '--broadcast').catch(error => {
    console.error(error.shortMessage || error.message);
    process.exitCode = 1;
  });
}
