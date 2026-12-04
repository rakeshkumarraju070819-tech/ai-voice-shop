import test from 'node:test';
import assert from 'node:assert/strict';
import { itemTotalPaise, sumPaise, toPaise, formatRupees } from './money';

test('rice 2 kg @ Rs 50 = Rs 100', () => {
  assert.equal(itemTotalPaise(2, toPaise(50)), 10000);
});
test('oil 1 litre @ Rs 150 = Rs 150; bill total Rs 250', () => {
  const total = sumPaise([itemTotalPaise(2, toPaise(50)), itemTotalPaise(1, toPaise(150))]);
  assert.equal(total, 25000);
  assert.equal(formatRupees(total), '250');
});
test('fractional quantities and prices have no float drift', () => {
  assert.equal(itemTotalPaise(0.1, toPaise(0.3)), 3);
  assert.equal(itemTotalPaise(1.5, toPaise(33.33)), 5000);
  assert.equal(toPaise(19.99), 1999);
});
