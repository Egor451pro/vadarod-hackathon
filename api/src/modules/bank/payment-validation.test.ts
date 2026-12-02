import assert from 'node:assert/strict';
import test from 'node:test';

process.env.DATABASE_URL ??= 'postgres://localhost/test';
process.env.JWT_SECRET ??= 'payment-validation-test';
process.env.DEMO_MODE ??= 'true';

test('rejects invalid amounts and missing recipient when a payment becomes ready', async () => {
  const { validatePaymentAttributes } = await import('./payment-validation.js');
  const amount = (value: string) => ({ enumName: 'COMMON_COLUMNS_AMOUNT', value });
  const recipient = { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО АСТРА' };
  const iban = { enumName: 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT', value: 'BY02BPSB30121962750139330000' };
  for (const value of ['0', '-500', 'NaN', '0.001']) {
    assert.throws(() => validatePaymentAttributes([amount(value)], false), { statusCode: 422 });
  }
  assert.throws(() => validatePaymentAttributes([amount('500')], true), /получател/i);
  assert.doesNotThrow(() => validatePaymentAttributes([amount('500')], false));
  assert.doesNotThrow(() => validatePaymentAttributes([amount('500.25'), recipient, iban], true));
  assert.throws(
    () => validatePaymentAttributes([
      amount('500.25'),
      recipient,
      { enumName: 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT', value: 'BY02BPSB30121962750118273645' },
    ], true),
    /IBAN/i,
  );
});
