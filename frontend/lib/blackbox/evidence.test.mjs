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
  await addRecord(records, signer, flightId, 'Flight started', 'fixture', 1);
  await addRecord(records, signer, flightId, 'Drop intended', true, 2);
  const first = await addRecord(records, signer, flightId, 'Camera captured', frameHash, 3);
  await addRecord(records, signer, flightId, 'Actuator observed', true, 4);
  const head = await addRecord(records, signer, flightId, 'Flight closed', true, 5);
  const bundle = flightDocument(flightId, signer.address, frame, records);
  const { packet, key, packetHash } = await encryptFlight(bundle);
  return { bundle, packet, key, anchor: {
    flightId, frame: frameHash, recorder: signer.address, bundle: packetHash, head,
    checkpoints: [{ count: 3, previous: ZeroHash, head: first }, { count: 5, previous: first, head }],
  } };
}

test('a copied encrypted record verifies independently with its anchored digest', async () => {
  const { packet, key, anchor } = await fixture();
  const verified = await verifyPacket(packet.slice(), key, anchor);
  assert.equal(verified.records.length, 5);
  assert.deepEqual(verified.frame, new Uint8Array([0, 1, 2, 3]));
});

test('a changed ciphertext byte and wrong decryption key both fail', async () => {
  const { packet, key, anchor } = await fixture();
  const tampered = packet.slice();
  tampered[10] ^= 1;
  await assert.rejects(verifyPacket(tampered, key, anchor), /bundle digest differs/);
  await assert.rejects(verifyPacket(packet, ZeroHash, anchor), /cannot be decrypted/);
});

test('edited, missing, or reordered flight records fail verification', async () => {
  const { bundle, anchor } = await fixture();
  const edited = structuredClone(bundle);
  edited.records[1].fields[6] = false;
  await assert.rejects(verifyFlight(edited, anchor), /Record 2 hash/);
  await assert.rejects(verifyFlight({ ...bundle, records: bundle.records.slice(1) }, anchor), /incomplete/);
  const shuffled = [bundle.records[1], bundle.records[0], ...bundle.records.slice(2)];
  await assert.rejects(verifyFlight({ ...bundle, records: shuffled }, anchor), /reordered/);
});

test('verdict is determined by vision and keeps missing or conflicting evidence in review', () => {
  const frame = id('frame');
  const bundle = id('packet');
  const witness = { frame, bundle, released: true };
  const judge = (finding, report = witness) => evaluateEvidence({ frame, bundle, witness: report, vision: { frame, finding } });
  assert.deepEqual(judge(1), [1, 1]);
  assert.deepEqual(judge(2), [2, 3]);
  assert.deepEqual(judge(3), [3, 6]);
  assert.deepEqual(judge(1, null), [3, 4]);
  assert.deepEqual(judge(1, { ...witness, frame: id('other frame') }), [3, 5]);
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
    ['Release authorization', {status: 'denied'}],
    ['Actuator observed', {executed: false, reported: true, violation: true}],
    ['Flight closed', true],
  ]) {
    await addRecord(records, recorder, flightId, kind, value, 1234, 'aran-release-v2');
  }
  const {packet, key, packetHash} = await encryptFlight(flightDocument(flightId, recorder.address, frame, records));
  const head = records.at(-1).hash;
  const anchor = {flightId, frame: frameHash, recorder: recorder.address, bundle: packetHash, head,
    checkpoints: [{count: 7, previous: ZeroHash, head}]};
  assert.deepEqual((await verifyPacket(packet, key, anchor)).records, records);
});
