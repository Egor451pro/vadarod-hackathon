import assert from 'node:assert/strict';
import test from 'node:test';
import { addPercentKop, formatByn, fromKop, sumKop, toKop } from './money.js';

test('toKop/fromKop round-trip kopeck edges', () => {
  assert.equal(toKop('0.01'), 1);
  assert.equal(fromKop(1), '0.01');
  assert.equal(toKop('99999.99'), 9_999_999);
  assert.equal(fromKop(9_999_999), '99999.99');
  assert.equal(toKop('100,50'), 10050);
  assert.equal(fromKop(toKop('840.50')), '840.50');
});

test('addPercentKop is kopeck-exact for +10%', () => {
  assert.equal(fromKop(addPercentKop(toKop('100.00'), 10)), '110.00');
  assert.equal(fromKop(addPercentKop(toKop('0.01'), 10)), '0.01');
  assert.equal(fromKop(addPercentKop(toKop('33.33'), 10)), '36.66');
});

test('sumKop aggregates list without float drift', () => {
  assert.equal(fromKop(sumKop(['0.01', '0.02', '0.10'])), '0.13');
  assert.equal(formatByn('24950.00'), '24950,00 BYN');
});

test('toKop rejects number inputs', () => {
  assert.throws(() => (toKop as (v: unknown) => number)(100.5));
});
