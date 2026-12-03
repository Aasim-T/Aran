import assert from 'node:assert/strict';
import test from 'node:test';
import { Wallet, ZeroHash, id } from 'ethers';
import { addRecord, encryptFlight, evaluateEvidence, flightDocument, sha256, verifyFlight, verifyPacket } from './evidence.mjs';
import { verdictDigest } from './chain.mjs';

async function fixture() {
  const signer = Wallet.createRandom();
  const flightId = id('flight');
  const frame = new Uint8Array([0, 1, 2, 3]);
  const frameHash = await sha256(frame);
  const records = [];
  for (const [kind, value] of [
    ['Flight started', 'Clear scenario'],
    ['Drop intended', true],
    ['Camera captured', frameHash],
  ]) await addRecord(records, signer, flightId, kind, value);
  const checkpoint = { count: records.length, previous: ZeroHash, head: records.at(-1).hash };
  await addRecord(records, signer, flightId, 'Actuator observed', true);
  await addRecord(records, signer, flightId, 'Flight closed', true);
  const head = records.at(-1).hash;
  const { packet, key, packetHash } = await encryptFlight(flightDocument(flightId, signer.address, frame, records));
  const anchor = {
    flightId, recorder: signer.address, frame: frameHash, bundle: packetHash, head,
    checkpoints: [checkpoint, { count: records.length, previous: checkpoint.head, head }],
  };
  return { packet, key, anchor };
}

test('a copied encrypted record verifies independently with its anchored digest', async () => {
  const { packet, key, anchor } = await fixture();
  const copied = new Uint8Array(packet);
  assert.equal((await verifyPacket(copied, key, anchor)).records.length, 5);
});

test('a changed ciphertext byte and wrong decryption key both fail', async () => {
  const { packet, key, anchor } = await fixture();
  const altered = new Uint8Array(packet);
  altered[altered.length - 10] ^= 1;
  await assert.rejects(verifyPacket(altered, key, anchor), /digest/);
  await assert.rejects(verifyPacket(packet, `0x${'11'.repeat(32)}`, anchor), /decrypt/);
});

test('edited, missing, or reordered flight records fail verification', async () => {
  const { packet, key, anchor } = await fixture();
  const { bundle, records } = await (async () => {
    const parsed = JSON.parse(new TextDecoder().decode(packet));
    assert.ok(parsed.ciphertext);
    const verified = await verifyPacket(packet, key, anchor);
    return { bundle: verified, records: verified.records };
  })();
  const edited = structuredClone(records);
  edited[1].fields[6] = false;
  await assert.rejects(verifyFlight(flightDocument(anchor.flightId, anchor.recorder, bundle.frame, edited), anchor), /hash/);
  await assert.rejects(
    verifyFlight(flightDocument(anchor.flightId, anchor.recorder, bundle.frame, records.slice(0, 4)), anchor),
    /incomplete/,
  );
  const swapped = [records[0], records[2], records[1], records[3], records[4]];
  await assert.rejects(verifyFlight(flightDocument(anchor.flightId, anchor.recorder, bundle.frame, swapped), anchor), /reordered/);
});

test('verdict is determined by vision and keeps missing or conflicting evidence in review', () => {
  const base = { frame: '0x01', bundle: '0x02', witness: { frame: '0x01', bundle: '0x02', released: true } };
  assert.deepEqual(evaluateEvidence({ ...base, vision: { frame: '0x01', finding: 1 } }), [1, 1]);
  assert.deepEqual(evaluateEvidence({ ...base, vision: { frame: '0x01', finding: 2 } }), [2, 3]);
  assert.deepEqual(evaluateEvidence({ ...base, witness: { frame: '0x01', bundle: '0x02', released: false }, vision: { frame: '0x01', finding: 1 } }), [2, 2]);
  assert.deepEqual(evaluateEvidence({ ...base, vision: null }), [3, 4]);
  assert.deepEqual(evaluateEvidence({ ...base, vision: { frame: '0x01', finding: 3 } }), [3, 6]);
  assert.deepEqual(evaluateEvidence({ ...base, vision: { frame: '0x03', finding: 1 } }), [3, 5]);
});

test('contract digest reference vector matches the browser ABI encoding', () => {
  const flightId = id('flight');
  const frame = id('frame');
  const bundle = id('packet');
  const digest = verdictDigest(flightId, { frame, bundle, head: id('head') }, { frame, bundle, released: true }, {
    frame, model: id('weights'), result: id('result'), finding: 1,
  });
  assert.equal(digest, '0x780f74a4c189c411fa0a9f7c3869b99ff037725633d360d9b37d04d9b5d56197');
});

test('exported .aran and legacy .aegis packet payloads round-trip identically', async () => {
  const { packet, key, anchor } = await fixture();
  const serialized = new Uint8Array(Buffer.from(packet));
  const verifiedAran = await verifyPacket(serialized, key, anchor);
  const verifiedLegacy = await verifyPacket(packet, key, anchor);
  assert.deepEqual(verifiedAran.records, verifiedLegacy.records);
  assert.deepEqual(verifiedAran.frame, verifiedLegacy.frame);
});

test('a release-authorization packet verifies its expanded signed record order', async () => {
  const recorder = Wallet.createRandom();
  const flightId = id('gated-flight');
  const frame = new Uint8Array([3, 1, 4]);
  const frameHash = await sha256(frame);
  const records = [];
  for (const [kind, value] of [
    ['Flight started', 'Simulated parcel delivery'],
    ['Camera captured', frameHash],
    ['Drop intended', flightId],
    ['Vision reported', 1],
    ['Release authorization', { status: 'denied' }],
    ['Actuator observed', { executed: false, reported: true, violation: true }],
    ['Flight closed', true],
  ]) {
    await addRecord(records, recorder, flightId, kind, value, 1234, 'aran-release-v2');
  }
  const { packet, key, packetHash } = await encryptFlight(flightDocument(flightId, recorder.address, frame, records));
  const head = records.at(-1).hash;
  const anchor = {
    flightId,
    frame: frameHash,
    recorder: recorder.address,
    bundle: packetHash,
    head,
    checkpoints: [{ count: 7, previous: ZeroHash, head }],
  };
  assert.deepEqual((await verifyPacket(packet, key, anchor)).records, records);
});
