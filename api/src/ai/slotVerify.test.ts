import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyModelSlots } from './slotVerify.js';

test('verifyModelSlots drops hallucinated amount not in user text', () => {
  const out = verifyModelSlots('Переведи ООО Альфа', { amount: '999.00', recipient: 'ООО Альфа' });
  assert.equal(out.amount, null);
  assert.equal(out.recipientHint, 'ООО Альфа');
});

test('verifyModelSlots keeps amount that appears in text', () => {
  const out = verifyModelSlots('Переведи ООО Альфа 480 BYN', { amount: '480', recipient: 'ООО Альфа' });
  assert.ok(out.amount !== null);
  assert.equal(out.amount, 480);
});

test('verifyModelSlots drops IBAN not in message', () => {
  const out = verifyModelSlots('Покажи баланс', { iban: 'BY02BPSB30121962750139330000' });
  assert.equal(out.iban, undefined);
});
