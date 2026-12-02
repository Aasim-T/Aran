import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Contract, ContractFactory, JsonRpcProvider, Wallet, getAddress, hexlify, randomBytes, ZeroHash } from 'ethers';
import { actionId, addRecord, bytesOf, encryptFlight, flightDocument, sha256, verifyPacket } from '../lib/blackbox/evidence.mjs';
import { connect, judgeAbi, logsFor, networks, readFlightAnchor, verdictDigest, verifyPublishedFlight } from '../lib/blackbox/chain.mjs';
import { infer } from '../lib/blackbox/infer.mjs';

const manifestPath = resolve(process.env.ARAN_DEPLOYMENT || 'blackbox-deployment.json');
const stagedPath = manifestPath + '.pending';
const urls = { base: process.env.BASE_RPC_URL, unichain: process.env.UNICHAIN_RPC_URL, lasna: process.env.LASNA_RPC_URL };
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const save = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n');
const confirmed = async transaction => (await (await transaction).wait()).hash;

function required(name) {
  if (!process.env[name]) throw new Error(`Set ${name} before running this command`);
  return process.env[name];
}

async function signer(role, provider) {
  const prefix = `ARAN_${role.toUpperCase()}`;
  const [keystore, password] = await Promise.all([
    readFile(required(prefix + '_KEYSTORE'), 'utf8'),
    readFile(required(prefix + '_PASSWORD_FILE'), 'utf8'),
  ]);
  return (await Wallet.fromEncryptedJson(keystore, password.trimEnd())).connect(provider);
}

async function deploy() {
  const roles = ['RECORDER', 'REVIEWER', 'OBSERVER', 'MODEL'].map(role => getAddress(required(`ARAN_${role}_ADDRESS`)));
  if (new Set(roles.map(value => value.toLowerCase())).size !== roles.length) throw new Error('Use four distinct role wallets');
  try { await readFile(manifestPath); throw new Error('Deployment manifest already exists'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }

  const providers = Object.fromEntries(Object.entries(networks).map(([name, net]) => [
    name, new JsonRpcProvider(urls[name] || net.rpc, undefined, { batchMaxCount: 1 }),
  ]));
  try {
    for (const [name, provider] of Object.entries(providers)) {
      if ((await provider.getNetwork()).chainId !== networks[name].id) throw new Error(`Wrong network: ${name}`);
    }
    const code = await providers.base.getCode(networks.base.proxy);
    if (code === '0x') throw new Error('Base callback proxy bytecode is missing');
    const blocks = Object.fromEntries(await Promise.all(Object.entries(providers).map(async ([name, provider]) =>
      [name, await provider.getBlockNumber()])));
    let staged;
    try { staged = await json(stagedPath); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      staged = { roles, blocks, addresses: {} };
    }
    if (JSON.stringify(staged.roles) !== JSON.stringify(roles)) throw new Error('Pending deployment used different role wallets');
    const { addresses } = staged;
    for (const [name, contract, chain, args, value] of [
      ['judge', 'FlightJudge', 'lasna', () => [], process.env.ARAN_LASNA_FUND_WEI || '0'],
      ['registry', 'FlightRegistry', 'base', () => [networks.base.proxy, addresses.judge, ...roles.slice(0, 2)],
        process.env.ARAN_BASE_FUND_WEI || '0'],
      ['source', 'FlightEvidence', 'unichain', () => roles.slice(2), '0'],
    ]) {
      if (addresses[name]) {
        if (await providers[chain].getCode(addresses[name]) === '0x') throw new Error(`Saved ${name} deployment is missing`);
        continue;
      }
      const artifact = await json(resolve(`../out/${contract}.sol/${contract}.json`));
      const factory = new ContractFactory(artifact.abi, artifact.bytecode.object, await signer('deployer', providers[chain]));
      const created = await factory.deploy(...args(), { value });
      await created.waitForDeployment();
      addresses[name] = await created.getAddress();
      await save(stagedPath, staged);
      console.log(`${name}: ${addresses[name]} — ${created.deploymentTransaction().hash}`);
    }
    const judge = new Contract(addresses.judge, [
      ...judgeAbi, 'function registry() view returns (address)', 'function source() view returns (address)',
    ], await signer('deployer', providers.lasna));
    const registered = await judge.registry();
    if (registered === '0x0000000000000000000000000000000000000000') {
      console.log('Configure:', await confirmed(judge.configure(addresses.registry, addresses.source)));
    } else if (registered !== addresses.registry || await judge.source() !== addresses.source) {
      throw new Error('Resumed judge uses different registry or evidence contracts');
    }
    await save(stagedPath, { ...staged, ...addresses });
    await rename(stagedPath, manifestPath);
  } finally {
    Object.values(providers).forEach(provider => provider.destroy());
  }
}

async function record(scene, directory, registry, provider) {
  const frame = await readFile(resolve(`public/blackbox/${scene}.png`));
  const recorder = await signer('recorder', provider);
  const flightId = hexlify(randomBytes(32));
  await mkdir(directory);
  await confirmed(registry.connect(recorder).openFlight(flightId));
  const records = [];
  const frameHash = await sha256(frame);
  await addRecord(records, recorder, flightId, 'Flight started', scene);
  await addRecord(records, recorder, flightId, 'Drop intended', true);
  await addRecord(records, recorder, flightId, 'Camera captured', frameHash);
  await addRecord(records, recorder, flightId, 'Actuator observed', true);
  // The demo simulates a flight just over one recorder interval.
  await delay(15_000);
  const head = records.at(-1).hash;
  const checkpoint = await confirmed(registry.connect(recorder).checkpoint(flightId, records.length, ZeroHash, head));
  await addRecord(records, recorder, flightId, 'Flight closed', true);
  const { packet, key, packetHash } = await encryptFlight(flightDocument(flightId, recorder.address, frame, records));
  await writeFile(join(directory, 'flight.aran'), packet);
  await writeFile(join(directory, 'key.txt'), key, { mode: 0o600 });
  const seal = await confirmed(registry.connect(recorder).sealFlight(
    flightId, actionId, records.length, head, records.at(-1).hash, frameHash, packetHash,
  ));
  await save(join(directory, 'proof.json'), { flightId, transactions: { seal, checkpoints: [checkpoint, seal] } });
  console.log('Flight sealed:', flightId, seal);
}

async function fromSeal(directory, proof, registry) {
  const [packet, key, anchor] = await Promise.all([
    readFile(join(directory, 'flight.aran')).catch(async error => {
      if (error.code !== 'ENOENT') throw error;
      try { return await readFile(join(directory, 'flight.rotorwitness')); }
      catch (legacyError) {
        if (legacyError.code !== 'ENOENT') throw legacyError;
        return readFile(join(directory, 'flight.aegis'));
      }
    }), readFile(join(directory, 'key.txt'), 'utf8'),
    readFlightAnchor(registry, proof),
  ]);
  const verified = await verifyPacket(packet, key.trim(), anchor);
  return { ...verified, anchor, key: key.trim(), packet, frameHash: anchor.frame, packetHash: anchor.bundle };
}

async function main() {
  const [command, target, detail] = process.argv.slice(2);
  if (command === 'deploy') return deploy();
  if (!['record', 'observe', 'vision', 'case', 'proof'].includes(command) || !target
    || (command === 'record' && !['clear', 'occupied'].includes(detail))
    || (command === 'observe' && !['released', 'held'].includes(detail))) {
    throw new Error('Usage: deploy | record <directory> <clear|occupied> | observe <directory> <released|held> | vision <directory> | case <directory> | proof <directory>');
  }
  const directory = resolve(target);
  const deployment = await json(manifestPath);
  const { providers, registry, source, judge } = await connect(deployment, urls);
  try {
    if (command === 'record') return await record(detail, directory, registry, providers.base);
    const proofPath = join(directory, 'proof.json');
    const result = await json(proofPath);
    const { flightId, transactions } = result;
    if (command === 'observe' || command === 'vision') {
      const evidence = await fromSeal(directory, result, registry);
      if (command === 'observe') {
        const observer = await signer('observer', providers.unichain);
        transactions.observer = await confirmed(source.connect(observer).observe(
          flightId, actionId, evidence.frameHash, evidence.packetHash, detail === 'released',
        ));
      } else {
        const vision = await infer(evidence.frame);
        if (vision.frame !== evidence.frameHash) throw new Error('The worker returned a different frame digest');
        result.vision = vision;
        const model = await signer('model', providers.unichain);
        transactions.vision = await confirmed(source.connect(model).attestVision(
          flightId, actionId, evidence.frameHash, vision.model, await sha256(bytesOf(vision)), vision.finding,
        ));
        await save(join(directory, 'vision.json'), vision);
      }
    } else if (command === 'case') {
      const reviewer = await signer('reviewer', providers.base);
      transactions.case = await confirmed(registry.connect(reviewer).openCase(flightId, actionId));
    } else {
      for (let attempt = 0; attempt < 70; attempt++) {
        if ((await registry.verdicts(flightId)).outcome !== 0n) break;
        if (attempt === 69) throw new Error('Verdict delivery pending. Inspect Lasna and callback debt, then rerun proof.');
        await delay(2_000);
      }
      const [reactions, callbacks, cases, observations, visions] = await Promise.all([
        logsFor(judge, 'CaseEvaluated', flightId, deployment.blocks.lasna),
        logsFor(registry, 'VerdictPublished', flightId, deployment.blocks.base),
        logsFor(registry, 'CaseOpened', flightId, deployment.blocks.base),
        logsFor(source, 'Observation', flightId, deployment.blocks.unichain),
        logsFor(source, 'Vision', flightId, deployment.blocks.unichain),
      ]);
      const reaction = reactions.at(-1);
      transactions.lasna = reaction?.transactionHash;
      transactions.callback = callbacks.at(-1)?.transactionHash;
      transactions.case = cases.at(-1)?.transactionHash;
      const evidence = await fromSeal(directory, result, registry);
      const observerLog = observations.find(log => Number(log.args[1]) === actionId);
      const visionLog = visions.find(log => Number(log.args[1]) === actionId);
      const witness = observerLog && {
        frame: observerLog.args.frame, bundle: observerLog.args.bundle, released: observerLog.args.released,
      };
      const vision = visionLog && {
        frame: visionLog.args.frame, model: visionLog.args.model, result: visionLog.args.result,
        finding: Number(visionLog.args.finding),
      };
      // Late receipts are discoverable independently. Only include inputs Lasna actually used.
      const accepted = [[witness, vision], [witness, null], [null, vision], [null, null]]
        .find(([w, v]) => verdictDigest(flightId, evidence.anchor, w, v) === reaction?.args.evidenceDigest);
      if (!accepted) throw new Error('Could not reconstruct the evidence accepted by Lasna');
      transactions.observer = accepted[0] ? observerLog.transactionHash : null;
      transactions.vision = accepted[1] ? visionLog.transactionHash : null;
      result.vision = accepted[1] ? await json(join(directory, 'vision.json')) : null;
      const verified = await verifyPublishedFlight(evidence.packet, evidence.key, result, deployment, urls);
      const debtAbi = ['function debt(address) view returns (uint256)'];
      const [started, finished, baseDebt, lasnaDebt] = await Promise.all([
        providers.base.getBlock(cases.at(-1).blockNumber),
        providers.base.getBlock(callbacks.at(-1).blockNumber),
        new Contract(networks.base.proxy, debtAbi, providers.base).debt(deployment.registry),
        new Contract(networks.lasna.system, debtAbi, providers.lasna).debt(deployment.judge),
      ]);
      result.measurement = {
        caseToCallbackBlockSeconds: finished.timestamp - started.timestamp,
        baseCallbackDebtWei: baseDebt.toString(),
        lasnaJudgeDebtWei: lasnaDebt.toString(),
      };
      console.log('Verified outcome:', verified.outcome, 'reason:', verified.reason);
      console.log(result.measurement);
    }
    await save(proofPath, result);
    console.log(transactions);
  } finally {
    Object.values(providers).forEach(provider => provider.destroy());
  }
}

main().catch(error => { console.error(error.shortMessage || error.message); process.exitCode = 1; });
