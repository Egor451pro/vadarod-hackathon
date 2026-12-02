import assert from 'node:assert/strict';
import test from 'node:test';
import { availableBalance } from './reserve.js';
import { fromKop, toKop } from '@vadarod/shared';

test('availableBalance = ledger - reserved (kop-safe)', () => {
  assert.equal(availableBalance('1000.00', '250.50'), '749.50');
  assert.equal(toKop(availableBalance('0.03', '0.01')), 2);
});

test('reserve then settle math round-trips', () => {
  const ledger = toKop('500.00');
  const pay = toKop('120.25');
  const reserved = pay;
  const available = ledger - reserved;
  assert.equal(fromKop(available), '379.75');
  const afterSettleLedger = ledger - pay;
  const afterSettleReserved = 0;
  assert.equal(fromKop(afterSettleLedger), '379.75');
  assert.equal(afterSettleReserved, 0);
});
