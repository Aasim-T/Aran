import test from 'node:test';
import assert from 'node:assert/strict';
import { validateNetwork, requireBudget, validateRoles } from './deploy-policy.mjs';

test('deployment rejects mainnet and a wrong testnet', () => {
  assert.throws(() => validateNetwork('base', 8453n));
  assert.throws(() => validateNetwork('base', 1301n));
  assert.doesNotThrow(() => validateNetwork('base', 84532n));
});
test('insufficient funds block deployment', () => {
  assert.throws(() => requireBudget('lasna', 0n, 1n));
  assert.doesNotThrow(() => requireBudget('lasna', 1n, 1n));
});
test('duplicate and zero signer addresses are rejected', () => {
  const addresses = [1, 2, 3, 4, 5].map(n => `0x${n.toString().padStart(40, '0')}`);
  assert.doesNotThrow(() => validateRoles(addresses));
  assert.throws(() => validateRoles([...addresses.slice(0, 4), addresses[0]]));
  assert.throws(() => validateRoles([...addresses.slice(0, 4), `0x${'0'.repeat(40)}`]));
});
