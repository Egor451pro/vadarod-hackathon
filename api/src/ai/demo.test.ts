import assert from 'node:assert/strict';
import test from 'node:test';
import { DemoAiProvider } from './demo.js';
import type { BankDataSource, BankDocumentRecord } from './bankData.js';
import { extractDemoBankFault } from './nlu.js';

const ctx = { clientId: 1, sessionId: 'demo', history: [] };
function unexpected(): never { throw new Error('Unexpected bank operation'); }

const bank: BankDataSource = {
  getClient: unexpected,
  getAccounts: unexpected,
  getCounterparties: async () => [],
  getDocuments: unexpected,
  getDocumentById: unexpected,
  createPaymentDraft: unexpected,
  getScheduledPayments: unexpected,
  getScheduledInflows: unexpected,
};

test('clarifies missing payment fields and rejects non-positive amounts before any bank write', async () => {
  const provider = new DemoAiProvider(bank);
  const missing = await provider.respond(ctx, 'Переведи денег');
  assert.match(missing.text, /сумм/i);
  assert.match(missing.text, /получател/i);
  assert.match((await provider.respond(ctx, 'Переведи 500 BYN')).text, /получател/i);
  for (const amount of ['0', 'минус 500', '-500']) {
    const invalid = await provider.respond(ctx, `Переведи ООО АСТРА ${amount} BYN`);
    assert.match(invalid.text, /больше нуля/);
    assert.equal(invalid.pendingDocumentId, undefined);
  }
});

test('search filters by counterparty and date and offers a retry after an empty result', async () => {
  const getDocuments = async () => [
    { id: 1, attributes: [{ enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО АСТРА' }, { enumName: 'COMMON_COLUMNS_DOC_DATE', value: '12.11.2026' }] },
    { id: 2, attributes: [{ enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО АСТРА' }, { enumName: 'COMMON_COLUMNS_DOC_DATE', value: '18.11.2026' }] },
  ] as BankDocumentRecord[];
  const provider = new DemoAiProvider({ ...bank, getDocuments });
  const found = await provider.respond(ctx, 'Найди платежи для ООО АСТРА с 1.11.2026 по 14.11.2026');
  assert.match(found.text, /1/);
  assert.doesNotMatch(found.text, /не найден/i);
  const empty = await provider.respond(ctx, 'Найди платежи для ООО АСТРА за декабрь 2026');
  assert.match(empty.text, /операции не найдены/);
  assert.ok(empty.blocks.some((block) => block.type === 'actions'));
});

test('a demo fault stops the selected bank call and gives a recovery action', async () => {
  assert.equal(extractDemoBankFault('Покажи платежи на 500 BYN'), undefined);
  const query = extractDemoBankFault('/bank-500 Покажи баланс')!;
  const result = await new DemoAiProvider(bank).respond({ ...ctx, simulateBankError: 500 }, query);
  assert.match(result.text, /500/);
  assert.ok(result.blocks.some((block) => block.type === 'actions'));
  assert.equal(result.pendingDocumentId, undefined);
});
