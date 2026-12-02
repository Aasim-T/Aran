import assert from 'node:assert/strict';
import test from 'node:test';
import { logsFor } from '../lib/blackbox/chain.mjs';

test('proof discovery finds each log once when the provider rejects a wide range', async () => {
  const expected = [{blockNumber: 2}, {blockNumber: 101}, {blockNumber: 401}];
  const contract = {
    runner: {getBlockNumber: async () => 450},
    filters: {VerdictPublished: () => ({})},
    async queryFilter(_filter, start, end) {
      if (end - start + 1 > 100) {
        throw Object.assign(new Error('Payload Too Large'), {response: {statusCode: 413}});
      }
      return expected.filter(log => start <= log.blockNumber && log.blockNumber <= end);
    },
  };
  assert.deepEqual(await logsFor(contract, 'VerdictPublished', 'flight', 2), expected);
});
