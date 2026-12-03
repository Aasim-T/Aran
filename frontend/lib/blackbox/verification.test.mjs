import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateEvidence, outcomes, reasons } from './evidence.mjs';
import {
  TOPOLOGY_NODES,
  classifyError,
  formatFileSize,
  inspectClientFile,
  validateHexKeyFormat,
} from './verification-helpers.mjs';

function makeFileStub(name, content, sizeOverride = null) {
  return {
    name,
    size: sizeOverride ?? Buffer.byteLength(content, 'utf8'),
    async text() {
      return content;
    },
  };
}

test('topology specification defines all four ordered network roles including Reactive Lasna', () => {
  assert.deepEqual(
    TOPOLOGY_NODES.map((n) => n.id),
    ['base-seal', 'unichain', 'lasna', 'base-callback'],
  );
  const lasna = TOPOLOGY_NODES.find((n) => n.id === 'lasna');
  assert.equal(lasna.chainId, '5318007');
  assert.equal(lasna.contract, 'FlightJudge.sol');
});

test('inspectClientFile accepts valid .aran / .aegis envelopes and rejects malformed inputs', async () => {
  const validPacket = JSON.stringify({ version: 1, iv: 'abc=', ciphertext: 'def=' });
  assert.deepEqual(
    await inspectClientFile('packet', makeFileStub('flight.aran', validPacket)),
    { state: 'formatted', message: 'Envelope ok' },
  );
  assert.deepEqual(
    await inspectClientFile('packet', makeFileStub('flight.aegis', validPacket)),
    { state: 'formatted', message: 'Envelope ok' },
  );

  assert.equal((await inspectClientFile('packet', makeFileStub('empty.aran', '', 0))).state, 'invalid');
  assert.equal((await inspectClientFile('packet', makeFileStub('big.aran', validPacket, 5_000_001))).state, 'invalid');
  assert.equal((await inspectClientFile('packet', makeFileStub('wrong.txt', validPacket))).state, 'invalid');
  assert.equal((await inspectClientFile('packet', makeFileStub('bad.aran', '{not json'))).state, 'invalid');
  assert.equal((await inspectClientFile('packet', makeFileStub('v2.aran', '{"version":2}'))).state, 'invalid');
});

test('inspectClientFile validates proof.json and deployment.json schemas', async () => {
  const validProof = JSON.stringify({ flightId: '0x01', transactions: { checkpoints: [] } });
  assert.deepEqual(
    await inspectClientFile('proof', makeFileStub('proof.json', validProof)),
    { state: 'formatted', message: 'Proof schema ok' },
  );
  assert.equal((await inspectClientFile('proof', makeFileStub('proof.json', '{"flightId":"0x01"}'))).state, 'invalid');
  assert.equal((await inspectClientFile('proof', makeFileStub('proof.json', '{broken'))).state, 'invalid');

  const validDeploy = JSON.stringify({ registry: '0x1', source: '0x2', judge: '0x3' });
  assert.deepEqual(
    await inspectClientFile('deployment', makeFileStub('deployment.json', validDeploy)),
    { state: 'formatted', message: 'Manifest ok' },
  );
  assert.equal((await inspectClientFile('deployment', makeFileStub('deployment.json', '{"registry":"0x1"}'))).state, 'invalid');
});

test('validateHexKeyFormat enforces 256-bit hex syntax and classifies verification failures honestly', () => {
  assert.equal(validateHexKeyFormat(''), null);
  assert.equal(validateHexKeyFormat('0xzzzz').state, 'invalid');
  assert.equal(validateHexKeyFormat('0xabcd').state, 'invalid');
  assert.equal(validateHexKeyFormat('0x' + 'ab'.repeat(32)).state, 'formatted');
  assert.equal(validateHexKeyFormat('ab'.repeat(32)).state, 'formatted');

  assert.equal(classifyError('Choose a valid packet file under 5 MB.').label, 'Missing required input');
  assert.equal(classifyError('Enter the decryption key.').label, 'Missing required input');
  assert.equal(classifyError('Malformed JSON in proof artifact').label, 'Invalid file or JSON structure');
  assert.equal(classifyError('RPC provider timeout').label, 'RPC or receipt retrieval failure');
  assert.equal(classifyError('Encrypted bundle digest differs from the seal').label, 'Cryptographic or receipt mismatch');
  assert.equal(formatFileSize(1536), '1.5 KB');
});

test('verified proof status remains distinct from evaluated safety-rule verdict outcomes', () => {
  const [breachOutcome, breachReason] = evaluateEvidence({
    frame: '0x01',
    bundle: '0x02',
    witness: { frame: '0x01', bundle: '0x02', released: true },
    vision: { frame: '0x01', finding: 1 },
  });
  assert.equal(outcomes[breachOutcome], 'Rule breach');
  assert.equal(reasons[breachReason], 'Person in zone during release');

  const [clearOutcome, clearReason] = evaluateEvidence({
    frame: '0x01',
    bundle: '0x02',
    witness: { frame: '0x01', bundle: '0x02', released: true },
    vision: { frame: '0x01', finding: 2 },
  });
  assert.equal(outcomes[clearOutcome], 'No breach found under this rule');
  assert.equal(reasons[clearReason], 'No person detected');

  const [reviewOutcome, reviewReason] = evaluateEvidence({
    frame: '0x01',
    bundle: '0x02',
    witness: null,
    vision: { frame: '0x01', finding: 1 },
  });
  assert.equal(outcomes[reviewOutcome], 'Human review required');
  assert.equal(reasons[reviewReason], 'Evidence missing at deadline');
});
