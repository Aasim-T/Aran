import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { readOperatorWallet, verifyLaunchProof, confirmedLogReceipt } from './takeoff.mjs';

const account = '0x' + 'a'.repeat(40);
const requestId = '0x' + 'b'.repeat(64);
const frame = '0x' + 'c'.repeat(64);
const hash = n => '0x' + n.toString(16).padStart(64, '0');
const roles = ['request', 'attestation', 'evaluation', 'callback'];
const proof = {
  requestId, status: 'allowed', expiresAt: 200, vision: {frame},
  receipts: roles.map((role,i)=>({role, chainId:role==='evaluation'?5318007:84532, hash:hash(i+1)})),
};
test('requires a connected wallet on Base Sepolia', async () => {
  const p = (accounts, chainId) => ({request: async ({method}) => method === 'eth_chainId' ? chainId : accounts});
  assert.equal(await readOperatorWallet(p([account], '0x14a34')), account);
  await assert.rejects(() => readOperatorWallet(p([], '0x14a34')), /connect/i);
  await assert.rejects(() => readOperatorWallet(p([account], '0x1')), /Base Sepolia/);
});
test('rejects fake, missing, duplicate, wrong-chain, expired, and mismatched proof', () => {
  assert.equal(verifyLaunchProof(proof, requestId, frame, 100).length, 4);
  assert.throws(() => verifyLaunchProof({...proof, links: [['fake', 'https://example.test']], receipts: []}, requestId, frame, 100));
  assert.throws(() => verifyLaunchProof({...proof, receipts: proof.receipts.map((r,i)=>i? r : {...r, hash:'mock'})}, requestId, frame, 100));
  assert.throws(() => verifyLaunchProof({...proof, receipts: proof.receipts.map((r,i)=>i? r : {...r, hash:hash(2)})}, requestId, frame, 100));
  assert.throws(() => verifyLaunchProof({...proof, receipts: proof.receipts.map((r,i)=>i? r : {...r, chainId:1})}, requestId, frame, 100));
  assert.throws(() => verifyLaunchProof(proof, requestId, hash(9), 100));
  assert.throws(() => verifyLaunchProof(proof, requestId, frame, 200));
  assert.throws(() => verifyLaunchProof({...proof, status:'denied'}, requestId, frame, 100));
});
test('requires successful chain receipts that contain the exact matching event', async () => {
  const event = {transactionHash:hash(1), blockHash:hash(2), index:3, address:account};
  const receipt = {hash:event.transactionHash, blockHash:event.blockHash, status:1, logs:[event]};
  assert.equal(await confirmedLogReceipt({getTransactionReceipt:async()=>receipt},event),receipt);
  await assert.rejects(() => confirmedLogReceipt({getTransactionReceipt:async()=>null},event));
  await assert.rejects(() => confirmedLogReceipt({getTransactionReceipt:async()=>({...receipt,status:0})},event));
  await assert.rejects(() => confirmedLogReceipt({getTransactionReceipt:async()=>({...receipt,logs:[]})},event));
});
test('the only animation launch happens after receipt and wallet revalidation', () => {
  const source = readFileSync(new URL('../../app/drone/DroneConsole.jsx',import.meta.url),'utf8');
  const run=source.slice(source.indexOf('async function run()'),source.indexOf('async function checkTamper'));
  assert.equal(run.match(/setFlightRun\(previous => previous \+ 1\)/g)?.length, 1);
  assert.match(run, /verifyLaunchProof\([\s\S]+await readOperatorWallet\([\s\S]+setFlightRun\(previous => previous \+ 1\)/);
});
