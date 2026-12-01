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

test('creates only a draft from a spoken amount and leaves a clipped amount unresolved', async () => {
  const payer = { iban: 'BY02BPSB30121962750139330010', clientId: 1, currencyCode: '933', currencyAlpha: 'BYN', balance: '5000' };
  const recipient = {
    rowId: 1, id: 'romashka', clientId: 1, name: 'ООО Ромашка', unp: '191234567',
    account: 'BY18BPSB30124455667788990011', bank: 'Банк', bic: 'BPSBBY2X',
  };
  let draftCount = 0;
  const provider = new DemoAiProvider({
    ...bank,
    getClient: async () => ({ id: 1, name: 'Плательщик', unp: '191234568' }),
    getAccounts: async () => [payer],
    getCounterparties: async () => [recipient],
    createPaymentDraft: async ({ attributes }) => {
      assert.equal(attributes.find(({ enumName }) => enumName === 'COMMON_COLUMNS_AMOUNT')?.value, '1200.00');
      assert.equal(attributes.find(({ enumName }) => enumName === 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT')?.value, recipient.account);
      draftCount += 1;
      return { id: 21 };
    },
  });

  const incomplete = await provider.respond(ctx, 'Переведи тысяч рублей ООО Ромашка.');
  assert.match(incomplete.text, /не удалось определить сумму/i);
  assert.equal(draftCount, 0);

  const response = await provider.respond(ctx, 'Переведи тысячу двести рублей ООО Ромашка.');
  assert.equal(draftCount, 1);
  assert.equal(response.pendingDocumentId, 21);
  assert.ok(response.blocks.some((block) => block.type === 'payment_draft' && block.needsConfirmation));
  assert.ok(!response.blocks.some((block) => block.type === 'otp_prompt'));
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
  const query = extractDemoBankFault('/bank-500 Найди платежи')!;
  const result = await new DemoAiProvider(bank).respond({ ...ctx, simulateBankError: 500 }, query);
  assert.match(result.text, /не удалось загрузить историю платежей/i);
  assert.ok(result.blocks.some((block) => block.type === 'actions'));
  assert.ok(result.blocks.some((block) =>
    block.type === 'actions' && block.buttons.some((button) => button.label === 'Повторить'),
  ));
  assert.equal(result.pendingDocumentId, undefined);
  assert.equal(result.bankFailure?.statusCode, 500);
});

test('session api500 fault returns empty-history recovery copy', async () => {
  const result = await new DemoAiProvider(bank).respond(
    { ...ctx, demoFaults: { api500: true, searchEmpty: false, slow: false } },
    'Найди платежи Ромашке за ноябрь',
  );
  assert.match(result.text, /не удалось загрузить историю платежей/i);
  assert.ok(result.explainSteps?.some((step) => /историю платежей/u.test(step)));
});

test('api500 search preserves an already pending draft id', async () => {
  const result = await new DemoAiProvider(bank).respond(
    {
      ...ctx,
      pendingDocumentId: 9102,
      pendingAction: 'repeat:42',
      demoFaults: { api500: true, searchEmpty: false, slow: false },
    },
    'Найди платежи Ромашке за ноябрь',
  );
  assert.equal(result.pendingDocumentId, 9102);
  assert.equal(result.pendingAction, 'repeat:42');
});

test('searchEmpty fault yields empty search without calling documents', async () => {
  let called = false;
  const provider = new DemoAiProvider({
    ...bank,
    getDocuments: async () => {
      called = true;
      return [];
    },
  });
  const result = await provider.respond(
    { ...ctx, demoFaults: { api500: false, searchEmpty: true, slow: false } },
    'Найди платежи для ООО АСТРА',
  );
  assert.equal(called, false);
  assert.match(result.text, /не найден/i);
});

test('repeat mid-chain api500 finds source then fails on draft create', async () => {
  let created = false;
  const doc = {
    id: 42,
    clientId: 1,
    docType: 'PAYDOCBY',
    statusId: 17041,
    statusName: 'Исполнен',
    statusColor: '#21A19A',
    statusIcon: 'Success',
    isFavorite: false,
    serviceType: null,
    customerCreatorId: null,
    postClientCreatorId: 1,
    acceptedAt: null,
    attributes: [
      { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО АСТРА' },
      { enumName: 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT', value: 'BY02BPSB30121962750139330000' },
      { enumName: 'COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER', value: '200000101' },
      { enumName: 'COMMON_COLUMNS_CONTRAGENT_BANK_BIC', value: 'BPSBBY2X' },
      { enumName: 'CONTRAGENT_BANK_NAME', value: 'Банк' },
      { enumName: 'COMMON_COLUMNS_CUSTOMER_ACCOUNT', value: 'BY02BPSB30121962750139330010' },
      { enumName: 'COMMON_COLUMNS_AMOUNT', value: '100.00' },
      { enumName: 'PAYMENT_PURPOSE', value: 'Товары' },
      { enumName: 'COMMON_COLUMNS_DOC_DATE', value: '12.11.2026' },
    ],
  } as BankDocumentRecord;
  let releaseRead!: () => void;
  let enteredRead!: () => void;
  const readStarted = new Promise<void>((resolve) => { enteredRead = resolve; });
  const readBlocked = new Promise<void>((resolve) => { releaseRead = resolve; });
  const provider = new DemoAiProvider({
    ...bank,
    getAccounts: async () => [],
    getDocuments: async () => {
      enteredRead();
      await readBlocked;
      return [doc];
    },
    getDocumentById: async () => doc,
    getCounterparties: async () => [{
      rowId: 1, id: 'CP-1', clientId: 1, name: 'ООО АСТРА', unp: '200000101',
      account: 'BY02BPSB30121962750139330000', bank: 'Банк', bic: 'BPSBBY2X',
    }],
    createPaymentDraft: async () => {
      created = true;
      return { id: 99 };
    },
  });
  const faultRun = provider.respond(
    { ...ctx, demoFaults: { api500: true, searchEmpty: false, slow: false } },
    'Повтори последний платёж',
  );
  await readStarted;
  await provider.respond({ ...ctx, clientId: 2, sessionId: 'other' }, 'Покажи баланс');
  releaseRead();
  const result = await faultRun;
  assert.equal(created, false);
  assert.match(result.text, /черновик не создан/i);
  assert.doesNotMatch(JSON.stringify({ text: result.text, blocks: result.blocks, steps: result.explainSteps }), /UPSTREAM_ERROR|HTTP|\/api\/|\b500\b/u);
  assert.ok(result.explainSteps?.some((step) => /при сохранении черновика/u.test(step)));
  assert.ok(result.blocks.some((block) =>
    block.type === 'actions' && block.buttons.some((button) => button.label === 'Повторить'),
  ));
});

test('keeps the payment details through short answers and disambiguates by account suffix', async () => {
  const payer = { iban: 'BY02BPSB30121962750139330010', clientId: 1, currencyCode: '933', currencyAlpha: 'BYN', balance: '5000' };
  const recipient = {
    rowId: 1, id: 'romashka', clientId: 1, name: 'ООО Ромашка', unp: '191234567',
    account: 'BY18BPSB30124455667788990011', bank: 'Банк', bic: 'BPSBBY2X',
  };
  const alternative = { ...recipient, rowId: 2, account: 'BY18BPSB30124455667788990012' };
  const anotherCompany = { ...recipient, rowId: 3, name: 'ООО Вектор', account: 'BY18BPSB30124455667788990014' };
  const provider = new DemoAiProvider({
    ...bank,
    getClient: async () => ({ id: 1, name: 'Плательщик', unp: '191234568' }),
    getAccounts: async () => [payer],
    getCounterparties: async () => [recipient, alternative, anotherCompany],
    createPaymentDraft: async ({ attributes }) => {
      assert.equal(attributes.find(({ enumName }) => enumName === 'COMMON_COLUMNS_AMOUNT')?.value, '1200.00');
      assert.equal(attributes.find(({ enumName }) => enumName === 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT')?.value, alternative.account);
      assert.equal(attributes.find(({ enumName }) => enumName === 'PAYMENT_PURPOSE')?.value, 'аренду');
      return { id: 21 };
    },
  });
  const first = await provider.respond(ctx, 'Переведи 1200 BYN за аренду');
  assert.match(first.text, /укажите получателя/i);
  const second = await provider.respond({ ...ctx, pendingAction: first.pendingAction }, 'Ромашке.');
  assert.match(second.text, /уточните счёт/i);
  const selectedContext = { ...ctx, pendingAction: second.pendingAction };
  assert.equal((await provider.respond(selectedContext, '0014')).pendingDocumentId, undefined);
  const result = await provider.respond(selectedContext, 'счёт 0012');
  assert.equal(result.pendingDocumentId, 21);
  assert.ok(result.blocks.some((block) => block.type === 'payment_draft' && block.needsConfirmation));

  const missingAmount = await provider.respond(ctx, 'Переведи ООО Ромашка за аренду');
  const amountReply = await provider.respond({ ...ctx, pendingAction: missingAmount.pendingAction }, 'тысячу двести');
  assert.match(amountReply.text, /уточните счёт/i);
});

test('repeat with +10% scales amount and emits payment_diff', async () => {
  const doc = {
    id: 42,
    clientId: 1,
    docType: 'PAYDOCBY',
    statusId: 17041,
    statusName: 'Исполнен',
    statusColor: '#21A19A',
    statusIcon: 'Success',
    isFavorite: false,
    serviceType: null,
    customerCreatorId: null,
    postClientCreatorId: 1,
    acceptedAt: null,
    attributes: [
      { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО АСТРА' },
      { enumName: 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT', value: 'BY02BPSB30121962750139330000' },
      { enumName: 'COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER', value: '200000101' },
      { enumName: 'COMMON_COLUMNS_CONTRAGENT_BANK_BIC', value: 'BPSBBY2X' },
      { enumName: 'CONTRAGENT_BANK_NAME', value: 'Банк' },
      { enumName: 'COMMON_COLUMNS_CUSTOMER_ACCOUNT', value: 'BY02BPSB30121962750139330010' },
      { enumName: 'COMMON_COLUMNS_AMOUNT', value: '100.00' },
      { enumName: 'PAYMENT_PURPOSE', value: 'Товары' },
      { enumName: 'COMMON_COLUMNS_DOC_DATE', value: '12.11.2026' },
    ],
  } as BankDocumentRecord;
  let savedAmount = '';
  const provider = new DemoAiProvider({
    ...bank,
    getDocuments: async () => [doc],
    getDocumentById: async () => doc,
    getCounterparties: async () => [{
      rowId: 1, id: 'CP-1', clientId: 1, name: 'ООО АСТРА', unp: '200000101',
      account: 'BY02BPSB30121962750139330000', bank: 'Банк', bic: 'BPSBBY2X',
    }],
    createPaymentDraft: async ({ attributes }) => {
      savedAmount = attributes.find((attr) => attr.enumName === 'COMMON_COLUMNS_AMOUNT')?.value ?? '';
      return { id: 99 };
    },
  });
  const result = await provider.respond(ctx, 'Как в прошлый раз, но +10%');
  assert.equal(savedAmount, '110.00');
  assert.equal(result.pendingDocumentId, 99);
  const diff = result.blocks.find((block) => block.type === 'payment_diff');
  assert.ok(diff);
  assert.equal(diff?.type, 'payment_diff');
  if (diff?.type === 'payment_diff') {
    const amountField = diff.fields.find((field) => field.key === 'amount');
    assert.equal(amountField?.status, 'changed');
    assert.match(amountField?.after ?? '', /110/);
  }
});
