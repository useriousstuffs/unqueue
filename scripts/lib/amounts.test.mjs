import test from 'node:test';
import assert from 'node:assert/strict';
import { formatUnits, parseUnits, quoteUnits } from './amounts.mjs';

test('parseUnits and formatUnits preserve exact integer amounts', () => {
  assert.equal(parseUnits('1.23', 7), 12_300_000n);
  assert.equal(parseUnits('1', 7), 10_000_000n);
  assert.equal(formatUnits(12_300_000n, 7), '1.23');
  assert.equal(formatUnits(10_000_000n, 7), '1');
  assert.throws(() => parseUnits('1.23456789', 7), RangeError);
  assert.throws(() => parseUnits('1e2', 7), TypeError);
});

test('quoteUnits matches the contract decimal-scaling formula', () => {
  assert.equal(quoteUnits(100n * 10n ** 7n, 9_000, 7, 7), 90n * 10n ** 7n);
  assert.equal(quoteUnits(100n * 10n ** 7n, 9_000, 7, 6), 90n * 10n ** 6n);
  assert.equal(quoteUnits(1n, 9_000, 7, 7), 0n);
  assert.equal(quoteUnits(1n, 0, 7, 7), null);
});
