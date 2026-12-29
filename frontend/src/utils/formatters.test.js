import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatEstimatedWait,
  formatTokenNumber,
  getServiceLabel,
  maskEmail,
} from './formatters.js';

test('formatTokenNumber pads number and ignores token.id', () => {
  assert.equal(formatTokenNumber({ id: 'uuid-999', number: 14 }), 'T-014');
  assert.equal(formatTokenNumber({ id: 'abc', number: 1 }), 'T-001');
  assert.equal(formatTokenNumber(42), 'T-042');
});

test('maskEmail masks local part while preserving domain', () => {
  assert.equal(maskEmail('alice@gmail.com'), 'a***@gmail.com');
  assert.equal(maskEmail('priya.staff@hdfcbank.com'), 'p***@hdfcbank.com');
});

test('formatEstimatedWait handles next-in-line (< 1 min) and minute estimates', () => {
  assert.equal(formatEstimatedWait({ position: 1, eta_minutes: 0 }), '< 1 min');
  assert.equal(
    formatEstimatedWait({ position: 2, estimated_wait_seconds: 45, estimated_wait_minutes: 1 }),
    '< 1 min'
  );
  assert.equal(
    formatEstimatedWait({ position: 4, estimated_wait_seconds: 720, estimated_wait_minutes: 12 }),
    '~12 min'
  );
  assert.equal(formatEstimatedWait({ position: 3, eta_minutes: 6 }), '~6 min');
});

test('getServiceLabel resolves custom catalog names and slug fallbacks', () => {
  const catalog = [{ id: 'general-consultation', name: 'General Consultation (OPD)' }];
  assert.equal(getServiceLabel('general-consultation', catalog), 'General Consultation (OPD)');
  assert.equal(getServiceLabel('document-pickup'), 'Document Pickup');
  assert.equal(getServiceLabel('cash'), 'Cash Deposit & Withdrawal');
});
