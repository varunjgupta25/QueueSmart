import assert from 'node:assert/strict';
import test from 'node:test';
import { formatTokenNumber, maskEmail } from './formatters.js';

test('formatTokenNumber pads number and ignores token.id', () => {
  assert.equal(formatTokenNumber({ id: 'uuid-999', number: 14 }), 'T-014');
  assert.equal(formatTokenNumber({ id: 'abc', number: 1 }), 'T-001');
  assert.equal(formatTokenNumber(42), 'T-042');
});

test('maskEmail masks local part while preserving domain', () => {
  assert.equal(maskEmail('alice@gmail.com'), 'a***@gmail.com');
  assert.equal(maskEmail('priya.staff@hdfcbank.com'), 'p***@hdfcbank.com');
});
