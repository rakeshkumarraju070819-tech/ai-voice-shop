import assert from 'node:assert/strict';
import test from 'node:test';
import { computePaymentBreakdown } from './customerService';

test('Case A: full payment clears ₹70 debt to ₹0 with no excess credit', () => {
  const b = computePaymentBreakdown(7000, 7000);
  assert.equal(b.previousDebt, 7000);
  assert.equal(b.paymentAmount, 7000);
  assert.equal(b.appliedToDebt, 7000);
  assert.equal(b.remainingDebt, 0);
  assert.equal(b.excessCredit, 0);
});

test('Case B: partial payment of ₹30 on ₹70 leaves ₹40 debt', () => {
  const b = computePaymentBreakdown(7000, 3000);
  assert.equal(b.previousDebt, 7000);
  assert.equal(b.paymentAmount, 3000);
  assert.equal(b.appliedToDebt, 3000);
  assert.equal(b.remainingDebt, 4000);
  assert.equal(b.excessCredit, 0);
});

test('Case C: excess payment of ₹100 on ₹70 clears debt and records ₹30 excess credit', () => {
  const b = computePaymentBreakdown(7000, 10000);
  assert.equal(b.previousDebt, 7000);
  assert.equal(b.paymentAmount, 10000);
  assert.equal(b.appliedToDebt, 7000);
  assert.equal(b.remainingDebt, 0);
  assert.equal(b.excessCredit, 3000);
  assert.equal(b.totalExcessCredit, 3000);
});

test('Case D: partial payment of ₹40 on ₹100 leaves ₹60 debt', () => {
  const b = computePaymentBreakdown(10000, 4000);
  assert.equal(b.remainingDebt, 6000);
  assert.equal(b.excessCredit, 0);
});

