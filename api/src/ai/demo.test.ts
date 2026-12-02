import assert from 'node:assert/strict';
import test from 'node:test';
import { DemoAiProvider } from './demo.js';
import { calculateRunway, runwayOptions } from './runway.js';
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
    account: 'BY19BPSB30124455667788990011', bank: 'Банк', bic: 'BPSBBY2X',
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
  for (const phrase of ['Найди операции с 1 по 31 ноября 2026', 'Покажи расходы за 2026-02-31', 'Найди операции за 31 февраля 2026']) {
    const invalid = await new DemoAiProvider({ ...bank, getDocuments: async () => { assert.fail('Invalid date reached bank'); } }).respond(ctx, phrase);
    assert.match(invalid.text, /уточните даты/i);
  }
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
    account: 'BY19BPSB30124455667788990011', bank: 'Банк', bic: 'BPSBBY2X',
  };
  const alternative = { ...recipient, rowId: 2, account: 'BY89BPSB30124455667788990012' };
  const anotherCompany = { ...recipient, rowId: 3, name: 'ООО Вектор', account: 'BY35BPSB30124455667788990014' };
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

  const spokenInc = await provider.respond(ctx, 'Повтори последний платёж, но увеличь сумму на 10%');
  assert.equal(spokenInc.intent, 'repeat_payment');
  assert.equal(savedAmount, '110.00');
  assert.ok(spokenInc.blocks.some((block) => block.type === 'payment_diff'));
});

test('cashflow rehearsal works without "если" for spoken payment + runway question', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-02T10:00:00Z') });
  const provider = new DemoAiProvider({
    ...bank,
    getAccounts: async () => [{
      iban: 'BY02BPSB30121962750139330010',
      clientId: 1,
      currencyCode: '933',
      currencyAlpha: 'BYN',
      balance: '10000.00',
    }],
    getScheduledPayments: async () => [],
    getScheduledInflows: async () => [],
  });
  const res = await provider.respond(ctx, 'Я сегодня заплачу 2000 рублей Астрия. Хватит ли денег до конца месяца.');
  assert.equal(res.intent, 'cashflow');
  assert.equal(res.rehearsal?.amount, '2000.00');
  assert.match(res.text, /^Да, денег хватит/u);
  assert.ok(res.blocks.some((b) => b.type === 'calendar_cashflow' && b.collapsed === true));
  assert.ok(res.blocks.some((b) => b.type === 'rehearsal_controls' && b.amount === '2000.00' && b.collapsed === true));

  const explicit = await provider.respond(ctx, 'Покажи календарь кэша');
  assert.ok(explicit.blocks.some((b) => b.type === 'calendar_cashflow' && !b.collapsed));
});

test('answers the runway question with a date and a separate card, and includes receipts only on request', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-01T10:00:00Z') });
  const account = 'BY02BPSB30121962750139330010';
  function document(date: string, amount: string, currency: string) {
    return { attributes: [
      { enumName: 'COMMON_COLUMNS_DATE_EXECUTION', value: date + ' 10:00:00' },
      { enumName: 'COMMON_COLUMNS_AMOUNT', value: amount },
      { enumName: 'COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE', value: currency },
      { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО Альфа' },
    ] } as BankDocumentRecord;
  }
  const scheduled = { id: '1', clientId: 1, date: '2026-12-03', amount: '900', account, counterpartyName: 'ООО Бета', purpose: '' };
  let receiptsRead = false;
  const provider = new DemoAiProvider({
    ...bank,
    getAccounts: async () => [
      { iban: account, clientId: 1, currencyCode: '933', currencyAlpha: 'BYN', balance: '1000.00' },
      { iban: 'foreign', clientId: 1, currencyCode: '840', currencyAlpha: 'USD', balance: '10000.00' },
    ],
    getDocuments: async () => [
      document('11.11.2026', '3000', '933'),
      document('15.11.2026', '5000', '840'),
      document('15.10.2026', '7000', '933'),
      document('01.12.2026', '8000', '933'),
    ],
    getScheduledPayments: async () => [scheduled, { ...scheduled, id: 'old', date: '2026-11-30' }],
    getScheduledInflows: async () => {
      receiptsRead = true;
      return [{ ...scheduled, amount: '1000' }];
    },
  });
  const response = await provider.respond(ctx, 'На сколько мне ватит моих денег с учётом налогов?');
  assert.equal(response.intent, 'runway');
  assert.deepEqual(response.blocks.map(({ type }) => type), ['runway']);
  assert.match(response.text, /Примерно 2 дня.*3 декабря/su);
  const card = response.blocks.find(block => block.type === 'runway');
  assert.match(card?.detail ?? '', /100,00 BYN/u);
  assert.equal(receiptsRead, false);

  const withReceipts = await provider.respond(ctx, 'Хватит ли денег на три дня с учётом поступлений?');
  assert.equal(receiptsRead, true);
  assert.match(withReceipts.text, /хватит на 3 дня/u);
});

test('excludes scheduled overlap from typical spend, caps the horizon, and avoids a precise estimate without history', async (t) => {
  const today = '2026-12-01';
  assert.equal(runwayOptions('Хватит до конца месяца?', today).horizonDays, 31);
  assert.equal(runwayOptions('Хватит на 999 дней?', today).horizonDays, 365);
  assert.equal(runwayOptions('Хватит на 3 дня, не учитывая ожидаемые поступления?', today).includeInflows, false);
  const { shortfall, endingBalance } = calculateRunway({
    today, openingKop: 100_000, horizonDays: 3,
    history: [{ date: '2026-11-15', amountKop: 300_000, counterparty: 'ООО Альфа' }],
    outflows: [{ date: '2026-12-03', amountKop: 90_000, counterparty: 'Альфа' }],
    inflows: [],
  });
  assert.equal(shortfall, undefined);
  assert.equal(endingBalance, '100.00');

  t.mock.timers.enable({ apis: ['Date'], now: new Date(today + 'T09:00:00Z') });
  const provider = new DemoAiProvider({
    ...bank,
    getAccounts: async () => [{ iban: 'BYN', clientId: 1, currencyCode: '933', currencyAlpha: 'BYN', balance: '100' }],
    getDocuments: async () => [],
    getScheduledPayments: async () => [],
  });
  const result = await provider.respond(ctx, 'Хватит ли денег на неделю?');
  assert.match(result.text, /для полной оценки нужна история расходов/u);
  assert.ok(result.blocks.some(block => block.type === 'runway' && block.headline === 'Мало данных о расходах'));
});

test('forecast respects horizon, currency, receipts and conversational refinements', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-01T10:00:00Z') });
  const plan = { id: '1', account: 'BYN', clientId: 1, date: '2026-12-14', amount: '300', counterpartyName: 'А', purpose: '' };
  const provider = new DemoAiProvider({
    ...bank,
    getAccounts: async () => [
      { iban: 'BYN', currencyAlpha: 'BYN', currencyCode: '933', balance: '1000', clientId: 1 },
      { iban: 'USD', currencyAlpha: 'USD', currencyCode: '840', balance: '1000', clientId: 1 },
    ],
    getScheduledPayments: async () => [plan, { ...plan, account: 'USD' }, { ...plan, date: '2026-12-15' }, { ...plan, date: '2026-11-30' }],
    getScheduledInflows: async () => [{ ...plan, amount: '200', date: '2026-12-02' }],
  });
  const lastResult = { intent: 'forecast', horizonDays: 14, includeInflows: false };
  const monthly = await provider.respond({ ...ctx, lastResult: { ...lastResult, horizonDays: 90 } }, 'А если я каждый месяц плачу по 4000 по альфа?');
  const projection = monthly.blocks.find(b => b.type === 'forecast');
  assert.equal(projection?.horizonDays, 90);
  assert.equal(projection?.projectedBalance, '-11600.00');
  assert.match(monthly.text, /3 × 4000,00 BYN/);
  const revised = await provider.respond({ ...ctx, lastResult: { ...lastResult, horizonDays: 90, monthlyExpense: monthly.monthlyExpense } }, 'Нет, по 3000');
  assert.equal(revised.blocks.find(b => b.type === 'forecast')?.projectedBalance, '-8600.00');
  const withHorizonFirst = await provider.respond(ctx, 'Прогноз на 90 дней, если каждый месяц плачу 4000');
  assert.match(withHorizonFirst.text, /3 × 4000,00 BYN/);
  const spokenHorizon = await provider.respond(ctx, 'Прогноз на девяносто дней, если каждый месяц плачу 4000');
  assert.equal(spokenHorizon.blocks.find(b => b.type === 'forecast')?.horizonDays, 90);
  assert.equal(spokenHorizon.monthlyExpense, 4000);
  const noExpense = await provider.respond({ ...ctx, lastResult: { ...lastResult, horizonDays: 90 } }, 'А если я не плачу 4000 каждый месяц?');
  assert.equal(noExpense.blocks.find(b => b.type === 'forecast')?.projectedBalance, '400.00');
  const recurringContext = { ...ctx, lastResult: { ...lastResult, horizonDays: 90, monthlyExpense: 4000 } };
  const shorter = await provider.respond(recurringContext, 'А на 60 дней?');
  assert.match(shorter.text, /За 60 дней: 2 × 4000,00 BYN/);
  const revisedBun = await provider.respond(
    { ...ctx, lastResult: { ...recurringContext.lastResult, horizonDays: 60 } },
    'а если платить по 3000 бун',
  );
  assert.equal(revisedBun.blocks.find(b => b.type === 'forecast')?.horizonDays, 60);
  assert.equal(revisedBun.monthlyExpense, 3000);
  assert.match(revisedBun.text, /За 60 дней: 2 × 3000,00 BYN/);
  const receipts = await provider.respond(recurringContext, 'А с учётом поступлений?');
  assert.match(receipts.text, /За 90 дней: 3 × 4000,00 BYN/);
  assert.equal(receipts.includeInflows, true);
  const stopped = await provider.respond(recurringContext, 'Я больше не плачу каждый месяц');
  assert.equal(stopped.monthlyExpense, 0);
  const delayed = await provider.respond(recurringContext, 'Каждый месяц плачу 4000, но только с января');
  assert.match(delayed.text, /За 90 дней: 2 × 4000,00 BYN/);
  const dateFirst = await provider.respond(recurringContext, 'С 15 января ежемесячно плачу 4000');
  assert.equal(dateFirst.monthlyExpense, 4000);
  assert.equal(dateFirst.monthlyStart, '2027-01-15');
  const impossibleDate = await provider.respond(recurringContext, 'С 31 февраля ежемесячно плачу 4000');
  assert.match(impossibleDate.text, /дату/u);
  assert.equal(impossibleDate.blocks.length, 0);
  assert.equal(impossibleDate.preserveLastResult, true);
  const correctedDate = await provider.respond(recurringContext, 'Тогда с 28 февраля');
  assert.equal(correctedDate.monthlyStart, '2027-02-28');
  assert.equal(correctedDate.monthlyExpense, 4000);
  assert.equal(correctedDate.blocks.find(block => block.type === 'forecast')?.horizonDays, 90);
  for (const [query, days, balance] of [
    ['Прогноз на 14 дней', 14, '700.00'], ['а на неделю?', 7, '1000.00'], ['а с учётом поступлений?', 14, '900.00'],
  ] as const) {
    const reply = await provider.respond({ ...ctx, lastResult }, query);
    const card = reply.blocks.find(b => b.type === 'forecast');
    assert.equal(card?.horizonDays, days, query);
    assert.equal(card?.projectedBalance, balance, query);
  }
  const reply = await provider.respond({ ...ctx, lastResult: { ...lastResult, steps: ['Проверен план'], facts: ['Осталось 700 BYN'] } }, 'почему?');
  assert.deepEqual(reply.blocks, [{ type: 'explain', steps: ['Проверен план'], facts: ['Осталось 700 BYN'], assumptions: [] }]);
});

test('keeps session memory for short follow-ups after balance', async () => {
  const payer = {
    iban: 'BY02BPSB30121962750139330010',
    clientId: 1,
    currencyCode: '933',
    currencyAlpha: 'BYN',
    balance: '24950.00',
  };
  const provider = new DemoAiProvider({
    ...bank,
    getAccounts: async () => [payer],
    getDocuments: async () => [],
  });
  const balance = await provider.respond(ctx, 'сколько у меня денег');
  assert.equal(balance.intent, 'balance');

  const history = [
    { role: 'user' as const, text: 'сколько у меня денег' },
    { role: 'assistant' as const, text: balance.text },
  ];
  const followup = await provider.respond({ ...ctx, history }, 'а теперь');
  assert.equal(followup.intent, 'clarify');
  assert.match(followup.text, /После баланса/u);
  assert.doesNotMatch(followup.text, /юрисдикц/iu);

  let expensesRead = false;
  const expenseProvider = new DemoAiProvider({
    ...bank,
    getAccounts: async () => [payer],
    getDocuments: async () => {
      expensesRead = true;
      return [];
    },
  });
  const expenses = await expenseProvider.respond({ ...ctx, history }, 'а теперь расходы');
  assert.equal(expenses.intent, 'expenses');
  assert.equal(expensesRead, true);
});

test('emits counterparty_profile, period_compare and obligations_checklist GenUI blocks', async () => {
  const docs = [
    {
      id: 101,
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
        { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО «Альфа-Трейд»' },
        { enumName: 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT', value: 'BY18BPSB30124455667788990011' },
        { enumName: 'COMMON_COLUMNS_AMOUNT', value: '1200.00' },
        { enumName: 'COMMON_COLUMNS_DOC_DATE', value: '25.11.2026' },
        { enumName: 'PAYMENT_PURPOSE', value: 'Оплата за товары' },
      ],
    },
    {
      id: 102,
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
        { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО «Альфа-Трейд»' },
        { enumName: 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT', value: 'BY18BPSB30124455667788990011' },
        { enumName: 'COMMON_COLUMNS_AMOUNT', value: '800.00' },
        { enumName: 'COMMON_COLUMNS_DOC_DATE', value: '15.10.2026' },
        { enumName: 'PAYMENT_PURPOSE', value: 'Доставка' },
      ],
    },
  ] as BankDocumentRecord[];

  const provider = new DemoAiProvider({
    ...bank,
    getAccounts: async () => [{
      iban: 'BY02BPSB30121962750139330010',
      clientId: 1,
      currencyCode: '933',
      currencyAlpha: 'BYN',
      balance: '15000.00',
    }],
    getCounterparties: async () => [{
      rowId: 1,
      id: 'CP-1',
      clientId: 1,
      name: 'ООО «Альфа-Трейд»',
      unp: '191234567',
      account: 'BY18BPSB30124455667788990011',
      bank: 'ОАО «Сбер Банк»',
      bic: 'BPSBBY2X',
    }],
    getDocuments: async () => docs,
    getScheduledPayments: async () => [],
  });

  const cpRes = await provider.respond(ctx, 'Покажи досье по Альфа');
  assert.equal(cpRes.intent, 'counterparty_profile');
  const cpBlock = cpRes.blocks.find((b) => b.type === 'counterparty_profile');
  assert.ok(cpBlock);
  if (cpBlock?.type === 'counterparty_profile') {
    assert.equal(cpBlock.paymentsCount, 2);
    assert.match(cpBlock.totalPaidByn, /2\s*000/);
    assert.equal(cpBlock.ibanCheck?.status, 'verified');
    assert.equal(cpBlock.ibanCheck?.matchedPayments, 2);
  }

  const cmpRes = await provider.respond(ctx, 'Сравни периоды расходов');
  assert.equal(cmpRes.intent, 'period_compare');
  const cmpBlock = cmpRes.blocks.find((b) => b.type === 'period_compare');
  assert.ok(cmpBlock);
  if (cmpBlock?.type === 'period_compare') {
    assert.equal(cmpBlock.direction, 'up');
    assert.equal(cmpBlock.deltaPercent, 50);
  }

  const oblRes = await provider.respond(ctx, 'Отложи 20% на налоги');
  assert.equal(oblRes.intent, 'obligations_checklist');
  const oblBlock = oblRes.blocks.find((b) => b.type === 'obligations_checklist');
  assert.ok(oblBlock);
  if (oblBlock?.type === 'obligations_checklist') {
    assert.ok(oblBlock.items.length >= 2);
    assert.equal(oblBlock.coveragePercent, 100);
    assert.match(oblBlock.items[0]?.title ?? '', /20%/);
  }
});
