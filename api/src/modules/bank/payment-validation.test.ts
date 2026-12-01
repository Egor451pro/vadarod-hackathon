import assert from 'node:assert/strict';
import test from 'node:test';
import { validatePaymentAttributes } from './payment-validation.js';

test('rejects invalid amounts and missing recipient when a payment becomes ready', () => {
  const amount = (value: string) => ({ enumName: 'COMMON_COLUMNS_AMOUNT', value });
  const recipient = { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО АСТРА' };
  for (const value of ['0', '-500', 'NaN', '0.001']) {
    assert.throws(() => validatePaymentAttributes([amount(value)], false), { statusCode: 422 });
  }
  assert.throws(() => validatePaymentAttributes([amount('500')], true), /получател/i);
  assert.doesNotThrow(() => validatePaymentAttributes([amount('500')], false));
  assert.doesNotThrow(() => validatePaymentAttributes([amount('500.25'), recipient], true));
});
