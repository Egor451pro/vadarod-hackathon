import assert from 'node:assert/strict';
import test from 'node:test';
import { detectIntent, extractAmount, extractCounterpartyHint, extractDateRange, extractPaymentParams, matchesCounterparty } from './nlu.js';

test('asks for missing payment fields and preserves spoken negative amounts', () => {
  assert.equal(detectIntent('Переведи денег'), 'create_payment');
  assert.deepEqual(extractPaymentParams('Переведи денег'), {
    amount: null, amountRaw: undefined, recipientHint: undefined, purpose: undefined,
  });
  assert.equal(extractAmount('Переведи ООО АСТРА минус 500 BYN').amount, -500);
  assert.equal(extractPaymentParams('Переведи 0 BYN').amount, 0);
  assert.equal(extractPaymentParams('Переведи 1 200,50 BYN').amount, 1200.5);
  assert.equal(extractPaymentParams('Переведи ООО АСТРА за договор № 500').amount, null);
});

test('search combines dates and counterparty without making a payment', () => {
  const query = 'Найди платежи для ООО АСТРА с 1.11.2026 по 14.11.2026';
  assert.equal(detectIntent(query), 'search_ops');
  assert.equal(extractCounterpartyHint(query), 'ООО АСТРА');
  assert.deepEqual(extractDateRange(query), { from: '2026-11-01', to: '2026-11-14', label: '2026-11-01 — 2026-11-14' });
  assert.equal(matchesCounterparty('ООО «АСТРА»', 'Астре'), true);
  assert.equal(matchesCounterparty('ООО «АСТРА»', 'Астроном'), false);
  assert.equal(extractDateRange('за февраль 2024')?.to, '2024-02-29');
});
