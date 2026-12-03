import { readFile, access, mkdir, open, unlink } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { Contract, ContractFactory, JsonRpcProvider, getAddress, getCreateAddress, formatEther, Wallet } from 'ethers';
import { networks } from '../lib/blackbox/chain.mjs';
import { runTests, sourceFingerprint } from './test-bot.mjs';
import { validateNetwork, requireBudget, validateRoles } from './deploy-policy.mjs';

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const roles = ['DEPLOYER', 'RECORDER', 'REVIEWER', 'OBSERVER', 'MODEL'];
const env = { ...process.env };
env.ARAN_LASNA_FUND_WEI ||= '1000000000000000000';
env.ARAN_BASE_FUND_WEI ||= '10000000000000000';
const manifest = resolve(frontend, env.ARAN_DEPLOYMENT || 'blackbox-deployment.json');
env.ARAN_DEPLOYMENT = manifest;

async function exists(path) {
  try { await access(path); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function loadWallets() {
  const directory = env.ARAN_WALLET_DIR || (env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'AEGIS-testnet-wallets'));
  const wallets = {};
  for (const role of roles) {
    const prefix = `ARAN_${role}`;
    env[`${prefix}_KEYSTORE`] ||= directory && join(directory, `${role}.json`);
    env[`${prefix}_PASSWORD_FILE`] ||= directory && join(directory, `${role}.password`);
    if (!env[`${prefix}_KEYSTORE`] || !env[`${prefix}_PASSWORD_FILE`]) throw new Error(`Configure wallet paths for ${role}`);
    const data = JSON.parse(await readFile(env[`${prefix}_KEYSTORE`], 'utf8'));
    wallets[role] = getAddress(`0x${data.address.replace(/^0x/, '')}`);
    if (env[`${prefix}_ADDRESS`] && getAddress(env[`${prefix}_ADDRESS`]) !== wallets[role]) {
      throw new Error(`Configured ${role} address differs from its keystore`);
    }
    env[`${prefix}_ADDRESS`] = wallets[role];
    await access(env[`${prefix}_PASSWORD_FILE`]);
  }
  validateRoles(roles.map(role => wallets[role]));
  return wallets;
}

async function checkDeployment(providers, wallets) {
  const saved = JSON.parse(await readFile(manifest, 'utf8'));
  for (const [chain, key] of [['base', 'registry'], ['unichain', 'source'], ['lasna', 'judge']]) {
    if (!saved[key] || await providers[chain].getCode(saved[key]) === '0x') throw new Error(`Missing deployed ${key} bytecode`);
  }
  const registry = new Contract(saved.registry, [
    'function recorder() view returns(address)', 'function reviewer() view returns(address)',
    'function _CALLBACK_SENDER() view returns(address)', 'function _SERVICE_PROVIDER() view returns(address)',
  ], providers.base);
  const source = new Contract(saved.source, ['function observer() view returns(address)', 'function modelSigner() view returns(address)'], providers.unichain);
  const judge = new Contract(saved.judge, ['function registry() view returns(address)', 'function source() view returns(address)', 'function owner() view returns(address)'], providers.lasna);
  const checks = [
    [await registry.recorder(), wallets.RECORDER], [await registry.reviewer(), wallets.REVIEWER],
    [await registry._CALLBACK_SENDER(), saved.judge], [await registry._SERVICE_PROVIDER(), networks.base.proxy],
    [await source.observer(), wallets.OBSERVER], [await source.modelSigner(), wallets.MODEL],
    [await judge.registry(), saved.registry], [await judge.source(), saved.source], [await judge.owner(), wallets.DEPLOYER],
  ];
  if (checks.some(([actual, expected]) => getAddress(actual) !== getAddress(expected))) throw new Error('Deployed configuration does not match expected wallets/contracts');
  console.log('Deployment configuration verified:', saved.registry, saved.source, saved.judge);
  console.log('Live event ingestion and callback proof still require an end-to-end flight.');
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => !['--check', '--broadcast'].includes(arg)) || args.length > 1) {
    throw new Error('Usage: node scripts/deploy-bot.mjs [--check|--broadcast]');
  }
  const broadcast = args.includes('--broadcast');
  await mkdir(join(frontend, '.bots'), { recursive: true });
  const lockPath = join(frontend, '.bots', 'deploy.lock');
  const lock = await open(lockPath, 'wx').catch(error => {
    if (error.code === 'EEXIST') throw new Error('Deployment lock exists. Check for an active deployment before removing .bots/deploy.lock.');
    throw error;
  });
  const providers = {};
  try {
    await lock.writeFile(String(process.pid));
    const testedSource = await sourceFingerprint();
    if (!await runTests()) throw new Error('Deployment blocked by failing tests');
    const wallets = await loadWallets();
    for (const [name, network] of Object.entries(networks)) {
      providers[name] = new JsonRpcProvider(env[`${name.toUpperCase()}_RPC_URL`] || network.rpc, undefined, { batchMaxCount: 1 });
      validateNetwork(name, (await providers[name].getNetwork()).chainId);
    }
    if (await exists(manifest)) return await checkDeployment(providers, wallets);
    const broadcastMarker = join(frontend, '.bots', 'broadcast.started');
    if (await exists(broadcastMarker)) throw new Error('Previous broadcast did not finish. Reconcile deployer transactions before retrying.');
    if (await exists(manifest + '.pending')) throw new Error('Partial deployment found. Reconcile its addresses and transaction receipts before retrying.');
    if (await providers.base.getCode(networks.base.proxy) === '0x' || await providers.lasna.getCode(networks.lasna.system) === '0x') {
      throw new Error('Required testnet infrastructure bytecode is missing');
    }
    const nonce = await providers.lasna.getTransactionCount(wallets.DEPLOYER, 'pending');
    const judgeAddress = getCreateAddress({ from: wallets.DEPLOYER, nonce });
    let ready = true;
    for (const [name, contract, params, value] of [
      ['lasna', 'FlightJudge', [], BigInt(env.ARAN_LASNA_FUND_WEI)],
      ['base', 'FlightRegistry', [networks.base.proxy, judgeAddress, wallets.RECORDER, wallets.REVIEWER], BigInt(env.ARAN_BASE_FUND_WEI)],
      ['unichain', 'FlightEvidence', [wallets.OBSERVER, wallets.MODEL], 0n],
    ]) {
      if (value < 0n || (name !== 'unichain' && value === 0n)) throw new Error(`Set positive contract funding for ${name}`);
      const artifact = JSON.parse(await readFile(resolve(frontend, `../out/${contract}.sol/${contract}.json`), 'utf8'));
      const transaction = await new ContractFactory(artifact.abi, artifact.bytecode.object).getDeployTransaction(...params, { value });
      const balance = await providers[name].getBalance(wallets.DEPLOYER);
      console.log(`${name}: deployer has ${formatEther(balance)} test tokens; contract funding ${formatEther(value)}`);
      if (balance <= value) { ready = false; continue; }
      const gas = await providers[name].estimateGas({ ...transaction, from: wallets.DEPLOYER });
      const fees = await providers[name].getFeeData();
      const price = fees.maxFeePerGas ?? fees.gasPrice;
      if (price === null) throw new Error(`No gas fee data for ${name}`);
      // Reserve additional gas for configuration and estimation variance.
      requireBudget(name, balance, value + (gas * 2n + (name === 'lasna' ? 1_000_000n : 0n)) * price);
    }
    if (!ready) throw new Error(`Fund deployer ${wallets.DEPLOYER} before broadcasting`);
    if (!broadcast) { console.log('Preflight passed. Run with --broadcast to deploy.'); return; }
    const keystore = await readFile(env.ARAN_DEPLOYER_KEYSTORE, 'utf8');
    const password = (await readFile(env.ARAN_DEPLOYER_PASSWORD_FILE, 'utf8')).trimEnd();
    const signer = await Wallet.fromEncryptedJson(keystore, password);
    if (signer.address !== wallets.DEPLOYER) throw new Error('Deployer keystore identity mismatch');
    if (await sourceFingerprint() !== testedSource) throw new Error('Source changed after tests. Rerun preflight.');
    const marker = await open(broadcastMarker, 'wx');
    await marker.writeFile(JSON.stringify({ deployer: wallets.DEPLOYER, started: new Date().toISOString() }));
    await marker.close();
    await new Promise((accept, reject) => {
      const child = spawn(process.execPath, ['scripts/blackbox.mjs', 'deploy'], { cwd: frontend, env, stdio: 'inherit', windowsHide: true });
      child.once('error', reject);
      child.once('exit', code => code === 0 ? accept() : reject(new Error('Deployment stopped. Inspect receipts before retrying.')));
    });
    await checkDeployment(providers, wallets);
    await unlink(broadcastMarker);
  } finally {
    Object.values(providers).forEach(provider => provider.destroy());
    await lock.close();
    await unlink(lockPath);
  }
}

main().catch(error => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
