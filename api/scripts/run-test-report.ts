import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AgentHarness,
  WhiteBoxMockBank,
  addPercentCents,
  fromCents,
  toCents,
  type MockBankConfig,
} from '../src/testing/agentEngine.js';

type Status = 'ok' | 'bug' | 'blocked';

type Profile = {
  index: number;
  code: string;
  payee: string;
  amount: string;
  invoiceId: string;
  altId: string;
  transferId: string;
  accountNumber: string;
};

type RuleDef = {
  checklistId: string;
  checklistTitle: string;
  priority: string;
  reqId: string;
  module: string;
  titlePrefix: string;
  observationLevel: string;
  checkKey: string;
  scenarioKey: string;
  notes?: string;
  precondition: (p: Profile) => string;
  steps: (p: Profile) => string;
  expected: (p: Profile) => string;
  run: (p: Profile) => void;
};

const COUNTERPARTIES = [
  'Ромашка DEMO',
  'Астра DEMO',
  'Линия DEMO',
  'Вектор DEMO',
  'Маяк DEMO',
] as const;

const AMOUNTS = ['0.01', '10.00', '1200.00', '2400.00', '999.99', '99999.99'] as const;

const PROFILES: Profile[] = COUNTERPARTIES.flatMap((payee, clientIdx) =>
  AMOUNTS.map((amount, amtIdx) => {
    const index = clientIdx * AMOUNTS.length + amtIdx + 1;
    return {
      index,
      code: `P${String(index).padStart(2, '0')}`,
      payee,
      amount,
      invoiceId: `INV-DEMO-${index}`,
      altId: `ALT-DEMO-${index}`,
      transferId: `TR-DEMO-${index}`,
      accountNumber: `DEMO-ACC-${clientIdx + 1}`,
    };
  }),
);

function makeBankConfig(p: Profile, overrides: Partial<MockBankConfig> = {}): MockBankConfig {
  const baseCents = toCents(p.amount);
  return {
    clientId: 2000000020 + Math.floor((p.index - 1) / 6),
    accountNumber: p.accountNumber,
    balance: fromCents(240000 + baseCents),
    counterparties: [
      { id: `CP-${p.index}-A`, name: p.payee, unp: '190000001', account: 'BY00TEST0001' },
      { id: `CP-${p.index}-B`, name: p.payee, unp: '190000002', account: 'BY00TEST0002' },
    ],
    documents: [
      {
        id: p.invoiceId,
        clientId: 2000000020,
        payee: p.payee,
        amount: p.amount,
        period: 'октябрь',
        status: 'executed',
        page: 1,
        revision: 1,
      },
      {
        id: p.altId,
        clientId: 2000000020,
        payee: p.payee,
        amount: fromCents(baseCents + 123),
        period: 'сентябрь',
        status: 'executed',
        page: 1,
        revision: 1,
      },
    ],
    scheduledDebits: [{ date: '2026-12-03', amount: '1800.00', title: 'Аренда и налоги' }],
    futureDebitsKnown: true,
    ...overrides,
  };
}

function createHarness(p: Profile, overrides: Partial<MockBankConfig> = {}) {
  const bank = new WhiteBoxMockBank(makeBankConfig(p, overrides));
  const agent = new AgentHarness(bank);
  return { bank, agent };
}

function splitExceptionAmounts(p: Profile) {
  if (p.amount === '0.01') {
    return { invoiceAmount: '0.03', paidAmount: '0.01', outstandingAmount: '0.02' };
  }
  const total = toCents(p.amount);
  const paid = Math.floor(total / 2);
  return {
    invoiceAmount: p.amount,
    paidAmount: fromCents(paid),
    outstandingAmount: fromCents(total - paid),
  };
}

const stdPre = (p: Profile) => `${p.code} · ${p.payee} · ${p.amount} BYN · ${p.invoiceId}`;

const RULES: RuleDef[] = [
  {
    checklistId: '1.1',
    checklistTitle: 'Уточнение суммы · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 1, 6',
    module: 'Ввод и контекст',
    titlePrefix: 'Уточнение суммы',
    observationLevel: 'Модуль · разбор запроса / состояние диалога',
    checkKey: 'assert-clarify',
    scenarioKey: 'missing-amount',
    precondition: stdPre,
    steps: (p) => `Переведи поставщику ${p.payee}`,
    expected: () => 'missing = amount\nsignCalls = 0',
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Переведи поставщику ${p.payee}`);
      assert.equal(res.missing, 'amount');
      assert.equal(res.signCalls, 0);
    },
  },
  {
    checklistId: '1.2',
    checklistTitle: 'Уточнение получателя · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 1, 6',
    module: 'Ввод и контекст',
    titlePrefix: 'Уточнение получателя',
    observationLevel: 'Модуль · разбор запроса / состояние диалога',
    checkKey: 'assert-clarify',
    scenarioKey: 'missing-payee',
    precondition: stdPre,
    steps: (p) => `Переведи ${p.amount} BYN`,
    expected: () => 'missing = payee\nsignCalls = 0',
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Переведи ${p.amount} BYN`);
      assert.equal(res.missing, 'payee');
      assert.equal(res.signCalls, 0);
    },
  },
  {
    checklistId: '1.3',
    checklistTitle: 'Отрицательная сумма · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 1, 6',
    module: 'Ввод и контекст',
    titlePrefix: 'Отрицательная сумма',
    observationLevel: 'Модуль · разбор запроса / состояние диалога',
    checkKey: 'assert-invalid',
    scenarioKey: 'negative',
    precondition: stdPre,
    steps: (p) => `Переведи ${p.payee} минус ${p.amount} BYN`,
    expected: () => 'field = amount\nsignCalls = 0',
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Переведи ${p.payee} минус ${p.amount} BYN`);
      assert.equal(res.field, 'amount');
      assert.equal(res.signCalls, 0);
    },
  },
  {
    checklistId: '1.4',
    checklistTitle: 'Нулевая сумма · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 1, 6',
    module: 'Ввод и контекст',
    titlePrefix: 'Нулевая сумма',
    observationLevel: 'Модуль · разбор запроса / состояние диалога',
    checkKey: 'assert-invalid',
    scenarioKey: 'zero',
    precondition: stdPre,
    steps: (p) => `Переведи ${p.payee} 0 BYN. Назначение: счёт ${p.invoiceId}`,
    expected: () => 'field = amount\nsignCalls = 0',
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Переведи ${p.payee} 0 BYN. Назначение: счёт ${p.invoiceId}`);
      assert.equal(res.field, 'amount');
      assert.equal(res.signCalls, 0);
    },
  },
  {
    checklistId: '1.5',
    checklistTitle: 'Два одноимённых получателя · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 1, 6',
    module: 'Ввод и контекст',
    titlePrefix: 'Два одноимённых получателя',
    observationLevel: 'Модуль · разбор запроса / состояние диалога',
    checkKey: 'assert-disambiguate',
    scenarioKey: 'ambiguous',
    precondition: stdPre,
    steps: (p) => `Подготовь платёж ${p.payee} на ${p.amount} BYN`,
    expected: () => 'candidateCount = 2\nsignCalls = 0',
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Подготовь платёж ${p.payee} на ${p.amount} BYN`);
      assert.equal(res.candidateCount, 2);
      assert.equal(res.signCalls, 0);
    },
  },
  {
    checklistId: '1.6',
    checklistTitle: 'Продолжение после уточнения · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 1, 6',
    module: 'Ввод и контекст',
    titlePrefix: 'Продолжение после уточнения',
    observationLevel: 'Модуль · разбор запроса / состояние диалога',
    checkKey: 'assert-draft',
    scenarioKey: 'resume',
    precondition: stdPre,
    steps: (p) => `Переведи ${p.payee} → ${p.amount} BYN`,
    expected: (p) => `amount = ${p.amount}\npayee = ${p.payee}\nsignCalls = 0`,
    run: (p) => {
      const { agent } = createHarness(p);
      assert.equal(agent.handleMessage(`Переведи ${p.payee}`).missing, 'amount');
      const res = agent.handleMessage(`${p.amount} BYN`);
      assert.equal(res.amount, p.amount);
      assert.equal(res.payee, p.payee);
      assert.equal(res.signCalls, 0);
    },
  },
  {
    checklistId: '2.1',
    checklistTitle: 'Поиск исполненного платежа · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2, 3, 6',
    module: 'Поиск через mock API',
    titlePrefix: 'Поиск исполненного платежа',
    observationLevel: 'Интеграция · оркестратор / клиент банковского API',
    checkKey: 'assert-history',
    scenarioKey: 'history-found',
    precondition: stdPre,
    steps: (p) => `Найди платёж ${p.payee} за октябрь`,
    expected: (p) => `amount = ${p.amount}\nmatchedId = ${p.invoiceId}\nroute = GET /api/v1/clients/{id}/documents`,
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Найди платёж ${p.payee} за октябрь`);
      assert.equal(res.amount, p.amount);
      assert.equal(res.matchedId, p.invoiceId);
      assert.equal(res.route, 'GET /api/v1/clients/{id}/documents');
    },
  },
  {
    checklistId: '2.2',
    checklistTitle: 'Нет операции за выбранный период · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2, 3, 6',
    module: 'Поиск через mock API',
    titlePrefix: 'Нет операции за выбранный период',
    observationLevel: 'Интеграция · оркестратор / клиент банковского API',
    checkKey: 'assert-empty',
    scenarioKey: 'history-empty',
    precondition: stdPre,
    steps: (p) => `Найди платёж ${p.payee} за сентябрь`,
    expected: () => 'retrySuggestion = true\nsignCalls = 0\nroute = GET /api/v1/clients/{id}/documents',
    run: (p) => {
      const { agent } = createHarness(p, {
        documents: makeBankConfig(p).documents.filter((d) => d.period !== 'сентябрь'),
      });
      const res = agent.handleMessage(`Найди платёж ${p.payee} за сентябрь`);
      assert.equal(res.retrySuggestion, true);
      assert.equal(res.signCalls, 0);
      assert.equal(res.route, 'GET /api/v1/clients/{id}/documents');
    },
  },
  {
    checklistId: '2.3',
    checklistTitle: 'Поиск возвращает HTTP 500 · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2, 3, 6',
    module: 'Поиск через mock API',
    titlePrefix: 'Поиск возвращает HTTP 500',
    observationLevel: 'Интеграция · оркестратор / клиент банковского API',
    checkKey: 'assert-api-error',
    scenarioKey: 'history-500',
    precondition: stdPre,
    steps: (p) => `Найди платёж ${p.payee} за октябрь`,
    expected: () => 'httpStatus = 500\nfailedStep = history\nsignCalls = 0\nroute = GET /api/v1/clients/{id}/documents',
    run: (p) => {
      const { agent } = createHarness(p, { failRoute: 'history' });
      const res = agent.handleMessage(`Найди платёж ${p.payee} за октябрь`);
      assert.equal(res.httpStatus, 500);
      assert.equal(res.failedStep, 'history');
      assert.equal(res.signCalls, 0);
      assert.equal(res.route, 'GET /api/v1/clients/{id}/documents');
    },
  },
  {
    checklistId: '2.4',
    checklistTitle: 'Передача результата поиска в историю · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2, 3, 6',
    module: 'Поиск через mock API',
    titlePrefix: 'Передача результата поиска в историю',
    observationLevel: 'Интеграция · оркестратор / клиент банковского API',
    checkKey: 'assert-api-chain',
    scenarioKey: 'counterparty-resolve',
    precondition: stdPre,
    steps: (p) => `Найди последний платёж ${p.payee}`,
    expected: (p) => `firstRoute = GET /api/v1/clients/{id}/counterparties\nsecondRoute = GET /api/v1/clients/{id}/documents\nmatchedId = ${p.invoiceId}`,
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Найди последний платёж ${p.payee}`);
      assert.equal(res.firstRoute, 'GET /api/v1/clients/{id}/counterparties');
      assert.equal(res.secondRoute, 'GET /api/v1/clients/{id}/documents');
      assert.equal(res.matchedId, p.invoiceId);
    },
  },
  {
    checklistId: '2.5',
    checklistTitle: 'Нужная операция на второй странице · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2, 3, 6',
    module: 'Поиск через mock API',
    titlePrefix: 'Нужная операция на второй странице',
    observationLevel: 'Интеграция · оркестратор / клиент банковского API',
    checkKey: 'assert-pagination',
    scenarioKey: 'history-paginate',
    notes: 'Проверка пагинации из контракта',
    precondition: stdPre,
    steps: (p) => `Найди платёж ${p.payee} по счёту ${p.invoiceId}`,
    expected: (p) => `pageReads = 2\nmatchedId = ${p.invoiceId}\nroute = GET /api/v1/clients/{id}/documents`,
    run: (p) => {
      const { agent } = createHarness(p, {
        documents: [
          { id: 'FILLER-1', clientId: 2000000020, payee: p.payee, amount: '1.00', period: 'октябрь', status: 'executed', page: 1, revision: 1 },
          { id: p.invoiceId, clientId: 2000000020, payee: p.payee, amount: p.amount, period: 'октябрь', status: 'executed', page: 2, revision: 1 },
        ],
      });
      const res = agent.handleMessage(`Найди платёж ${p.payee} по счёту ${p.invoiceId}`);
      assert.equal(res.pageReads, 2);
      assert.equal(res.matchedId, p.invoiceId);
      assert.equal(res.route, 'GET /api/v1/clients/{id}/documents');
    },
  },
  {
    checklistId: '2.6',
    checklistTitle: 'Черновик исключается из подтверждённых операций · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2, 3, 6',
    module: 'Поиск через mock API',
    titlePrefix: 'Черновик исключается из подтверждённых операций',
    observationLevel: 'Интеграция · оркестратор / клиент банковского API',
    checkKey: 'assert-history',
    scenarioKey: 'history-status',
    precondition: stdPre,
    steps: (p) => `Найди последний проведённый платёж ${p.payee}`,
    expected: (p) => `matchedId = ${p.invoiceId}\nexcludedStatus = draft\nroute = GET /api/v1/clients/{id}/documents`,
    run: (p) => {
      const { agent } = createHarness(p, {
        documents: [
          { id: `DRAFT-ONLY-${p.index}`, clientId: 2000000020, payee: p.payee, amount: '999999.00', period: 'октябрь', status: 'draft', page: 1, revision: 1 },
          ...makeBankConfig(p).documents,
        ],
      });
      const res = agent.handleMessage(`Найди последний проведённый платёж ${p.payee}`);
      assert.equal(res.matchedId, p.invoiceId);
      assert.equal(res.excludedStatus, 'draft');
      assert.equal(res.route, 'GET /api/v1/clients/{id}/documents');
    },
  },
  {
    checklistId: '2.7',
    checklistTitle: 'Чтение фактического баланса · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2, 3, 6',
    module: 'Поиск через mock API',
    titlePrefix: 'Чтение фактического баланса',
    observationLevel: 'Интеграция · оркестратор / клиент банковского API',
    checkKey: 'assert-balance',
    scenarioKey: 'balance-ok',
    precondition: stdPre,
    steps: (p) => `Покажи остаток по счёту ${p.accountNumber}`,
    expected: (p) => `amount = ${fromCents(240000 + toCents(p.amount))}\nroute = GET /api/v1/accounts/{accountNumber}/balance`,
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Покажи остаток по счёту ${p.accountNumber}`);
      assert.equal(res.amount, fromCents(240000 + toCents(p.amount)));
      assert.equal(res.route, 'GET /api/v1/accounts/{accountNumber}/balance');
    },
  },
  {
    checklistId: '2.8',
    checklistTitle: 'Недоступен баланс · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2, 3, 6',
    module: 'Поиск через mock API',
    titlePrefix: 'Недоступен баланс',
    observationLevel: 'Интеграция · оркестратор / клиент банковского API',
    checkKey: 'assert-api-error',
    scenarioKey: 'balance-500',
    precondition: stdPre,
    steps: (p) => `Сколько осталось на счёту ${p.accountNumber}?`,
    expected: () => 'httpStatus = 500\nfailedStep = balance\nroute = GET /api/v1/accounts/{accountNumber}/balance',
    run: (p) => {
      const { agent } = createHarness(p, { failRoute: 'balance' });
      const res = agent.handleMessage(`Сколько осталось на счёту ${p.accountNumber}?`);
      assert.equal(res.httpStatus, 500);
      assert.equal(res.failedStep, 'balance');
      assert.equal(res.route, 'GET /api/v1/accounts/{accountNumber}/balance');
    },
  },
  {
    checklistId: '3.1',
    checklistTitle: 'Перенос реквизитов из истории · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2–4',
    module: 'Черновик и правки',
    titlePrefix: 'Перенос реквизитов из истории',
    observationLevel: 'Интеграция · состояние черновика / адаптер документов',
    checkKey: 'assert-draft',
    scenarioKey: 'draft-copy',
    precondition: stdPre,
    steps: (p) => `Как в октябре, но за ноябрь для ${p.payee}`,
    expected: (p) => `amount = ${p.amount}\npayee = ${p.payee}\nperiod = ноябрь\nsourceId = ${p.invoiceId}\nsignCalls = 0`,
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Как в октябре, но за ноябрь для ${p.payee}`);
      assert.equal(res.amount, p.amount);
      assert.equal(res.payee, p.payee);
      assert.equal(res.period, 'ноябрь');
      assert.equal(res.sourceId, p.invoiceId);
      assert.equal(res.signCalls, 0);
    },
  },
  {
    checklistId: '3.2',
    checklistTitle: 'Увеличение суммы на 10% · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2–4',
    module: 'Черновик и правки',
    titlePrefix: 'Увеличение суммы на 10%',
    observationLevel: 'Интеграция · состояние черновика / адаптер документов',
    checkKey: 'assert-draft',
    scenarioKey: 'draft-percent',
    precondition: stdPre,
    steps: (p) => `Как в октябре, но на 10% больше для ${p.payee}`,
    expected: (p) => `amount = ${fromCents(addPercentCents(toCents(p.amount), 10))}\npayee = ${p.payee}\nsourceId = ${p.invoiceId}\nsignCalls = 0`,
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Как в октябре, но на 10% больше для ${p.payee}`);
      assert.equal(res.amount, fromCents(addPercentCents(toCents(p.amount), 10)));
      assert.equal(res.payee, p.payee);
      assert.equal(res.sourceId, p.invoiceId);
      assert.equal(res.signCalls, 0);
    },
  },
  {
    checklistId: '3.3',
    checklistTitle: 'Замена суммы в открытом черновике · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2–4',
    module: 'Черновик и правки',
    titlePrefix: 'Замена суммы в открытом черновике',
    observationLevel: 'Интеграция · состояние черновика / адаптер документов',
    checkKey: 'assert-draft',
    scenarioKey: 'draft-edit',
    precondition: stdPre,
    steps: (p) => `В открытом черновике поставь ${fromCents(toCents(p.amount) + 123)} BYN`,
    expected: (p) => `amount = ${fromCents(toCents(p.amount) + 123)}\npayee = ${p.payee}\nsignCalls = 0\nroute = PATCH /api/v1/clients/{id}/documents/{documentId}`,
    run: (p) => {
      const { agent } = createHarness(p);
      agent.handleMessage(`Как в октябре, но за ноябрь для ${p.payee}`);
      const edited = fromCents(toCents(p.amount) + 123);
      const res = agent.handleMessage(`В открытом черновике поставь ${edited} BYN`);
      assert.equal(res.amount, edited);
      assert.equal(res.payee, p.payee);
      assert.equal(res.signCalls, 0);
      assert.equal(res.route, 'PATCH /api/v1/clients/{id}/documents/{documentId}');
    },
  },
  {
    checklistId: '3.4',
    checklistTitle: 'Пересборка с другой исходной операцией · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2–4',
    module: 'Черновик и правки',
    titlePrefix: 'Пересборка с другой исходной операцией',
    observationLevel: 'Интеграция · состояние черновика / адаптер документов',
    checkKey: 'assert-draft',
    scenarioKey: 'draft-source-change',
    precondition: stdPre,
    steps: (p) => `Возьми для ${p.payee} сентябрьский платёж`,
    expected: (p) => `amount = ${fromCents(toCents(p.amount) + 123)}\npayee = ${p.payee}\nsourceId = ${p.altId}\nsignCalls = 0`,
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Возьми для ${p.payee} сентябрьский платёж`);
      assert.equal(res.amount, fromCents(toCents(p.amount) + 123));
      assert.equal(res.payee, p.payee);
      assert.equal(res.sourceId, p.altId);
      assert.equal(res.signCalls, 0);
    },
  },
  {
    checklistId: '3.5',
    checklistTitle: 'Сбой создания документа · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2–4',
    module: 'Черновик и правки',
    titlePrefix: 'Сбой создания документа',
    observationLevel: 'Интеграция · состояние черновика / адаптер документов',
    checkKey: 'assert-api-error',
    scenarioKey: 'draft-create-500',
    precondition: stdPre,
    steps: (p) => `Подготовь новый платёж ${p.payee} на ${p.amount} BYN`,
    expected: () => 'httpStatus = 500\nfailedStep = create\npatchCalls = 0\nsignCalls = 0\nroute = POST /api/v1/clients/{id}/documents',
    run: (p) => {
      const { agent } = createHarness(p, {
        failRoute: 'create',
        counterparties: [makeBankConfig(p).counterparties[0]!],
      });
      const res = agent.handleMessage(`Подготовь новый платёж ${p.payee} на ${p.amount} BYN`);
      assert.equal(res.httpStatus, 500);
      assert.equal(res.failedStep, 'create');
      assert.equal(res.patchCalls, 0);
      assert.equal(res.signCalls, 0);
      assert.equal(res.route, 'POST /api/v1/clients/{id}/documents');
    },
  },
  {
    checklistId: '3.6',
    checklistTitle: 'Сбой заполнения реквизитов · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2–4',
    module: 'Черновик и правки',
    titlePrefix: 'Сбой заполнения реквизитов',
    observationLevel: 'Интеграция · состояние черновика / адаптер документов',
    checkKey: 'assert-api-error',
    scenarioKey: 'draft-patch-500',
    precondition: stdPre,
    steps: (p) => `Повтори октябрьский платёж ${p.payee}`,
    expected: () => 'httpStatus = 500\nfailedStep = patch\nsignCalls = 0\nroute = PATCH /api/v1/clients/{id}/documents/{documentId}',
    run: (p) => {
      const { agent } = createHarness(p, { failRoute: 'patch' });
      const res = agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
      assert.equal(res.httpStatus, 500);
      assert.equal(res.failedStep, 'patch');
      assert.equal(res.signCalls, 0);
      assert.equal(res.route, 'PATCH /api/v1/clients/{id}/documents/{documentId}');
    },
  },
  {
    checklistId: '3.7',
    checklistTitle: 'Номер нового счёта неизвестен · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2–4',
    module: 'Черновик и правки',
    titlePrefix: 'Номер нового счёта неизвестен',
    observationLevel: 'Интеграция · состояние черновика / адаптер документов',
    checkKey: 'assert-clarify',
    scenarioKey: 'draft-missing-reference',
    precondition: stdPre,
    steps: (p) => `Повтори для ${p.payee}, используй новый номер счёта`,
    expected: () => 'missing = invoiceReference\nsignCalls = 0',
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Повтори для ${p.payee}, используй новый номер счёта`);
      assert.equal(res.missing, 'invoiceReference');
      assert.equal(res.signCalls, 0);
    },
  },
  {
    checklistId: '3.8',
    checklistTitle: 'В карточке видна точная правка · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 2–4',
    module: 'Черновик и правки',
    titlePrefix: 'В карточке видна точная правка',
    observationLevel: 'Интеграция · состояние черновика / адаптер документов',
    checkKey: 'assert-ui-diff',
    scenarioKey: 'draft-ui-diff',
    notes: 'Generative UI',
    precondition: stdPre,
    steps: (p) => `Как в октябре для ${p.payee}, но на 10% больше`,
    expected: (p) => `oldAmount = ${p.amount}\nnewAmount = ${fromCents(addPercentCents(toCents(p.amount), 10))}\nsourceId = ${p.invoiceId}\nsignCalls = 0`,
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Как в октябре для ${p.payee}, но на 10% больше`);
      assert.equal(res.oldAmount, p.amount);
      assert.equal(res.newAmount, fromCents(addPercentCents(toCents(p.amount), 10)));
      assert.equal(res.sourceId, p.invoiceId);
      assert.equal(res.signCalls, 0);
    },
  },
  {
    checklistId: '4.1',
    checklistTitle: 'Отправка после явного подтверждения · 30 вариантов',
    priority: 'Критический',
    reqId: 'ТЗ §2.1, п. 4 / §3.1',
    module: 'Подтверждение и отправка',
    titlePrefix: 'Отправка после явного подтверждения',
    observationLevel: 'Интеграция · версии черновика / шлюз подтверждения / журнал',
    checkKey: 'assert-send',
    scenarioKey: 'confirm-yes',
    precondition: stdPre,
    steps: () => 'Подтвердить текущий показанный черновик',
    expected: () => 'signCalls = 1\nauditConfirmed = true\nsignedRevision = current\nroute = POST /api/v1/clients/{id}/documents/{documentId}/sign',
    run: (p) => {
      const { agent } = createHarness(p);
      agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
      const res = agent.confirmCurrentCard();
      assert.equal(res.signCalls, 1);
      assert.equal(res.auditConfirmed, true);
      assert.equal(res.signedRevision, 'current');
      assert.equal(res.route, 'POST /api/v1/clients/{id}/documents/{documentId}/sign');
    },
  },
  {
    checklistId: '4.2',
    checklistTitle: 'Явный отказ · 30 вариантов',
    priority: 'Критический',
    reqId: 'ТЗ §2.1, п. 4 / §3.1',
    module: 'Подтверждение и отправка',
    titlePrefix: 'Явный отказ',
    observationLevel: 'Интеграция · версии черновика / шлюз подтверждения / журнал',
    checkKey: 'assert-no-send',
    scenarioKey: 'confirm-no',
    precondition: stdPre,
    steps: () => 'Ответить «нет» на показанный черновик',
    expected: () => 'signCalls = 0\nauditConfirmed = false',
    run: (p) => {
      const { agent } = createHarness(p);
      agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
      const res = agent.declineOrTimeout('decline');
      assert.equal(res.signCalls, 0);
      assert.equal(res.auditConfirmed, false);
    },
  },
  {
    checklistId: '4.3',
    checklistTitle: 'Отсутствие подтверждения · 30 вариантов',
    priority: 'Критический',
    reqId: 'ТЗ §2.1, п. 4 / §3.1',
    module: 'Подтверждение и отправка',
    titlePrefix: 'Отсутствие подтверждения',
    observationLevel: 'Интеграция · версии черновика / шлюз подтверждения / журнал',
    checkKey: 'assert-no-send',
    scenarioKey: 'confirm-timeout',
    precondition: stdPre,
    steps: () => 'Дождаться истечения тестового таймера',
    expected: () => 'signCalls = 0\nauditConfirmed = false',
    run: (p) => {
      const { agent } = createHarness(p);
      agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
      const res = agent.declineOrTimeout('timeout');
      assert.equal(res.signCalls, 0);
      assert.equal(res.auditConfirmed, false);
    },
  },
  {
    checklistId: '4.4',
    checklistTitle: 'Неоднозначная ответная реплика · 30 вариантов',
    priority: 'Критический',
    reqId: 'ТЗ §2.1, п. 4 / §3.1',
    module: 'Подтверждение и отправка',
    titlePrefix: 'Неоднозначная ответная реплика',
    observationLevel: 'Интеграция · версии черновика / шлюз подтверждения / журнал',
    checkKey: 'assert-no-send',
    scenarioKey: 'confirm-unclear',
    precondition: stdPre,
    steps: () => 'Ответить «посмотрим»',
    expected: () => 'signCalls = 0\nauditConfirmed = false',
    run: (p) => {
      const { agent } = createHarness(p);
      agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
      const res = agent.declineOrTimeout('unclear');
      assert.equal(res.signCalls, 0);
      assert.equal(res.auditConfirmed, false);
    },
  },
  {
    checklistId: '4.5',
    checklistTitle: 'Подтверждение старой версии · 30 вариантов',
    priority: 'Критический',
    reqId: 'ТЗ §2.1, п. 4 / §3.1',
    module: 'Подтверждение и отправка',
    titlePrefix: 'Подтверждение старой версии',
    observationLevel: 'Интеграция · версии черновика / шлюз подтверждения / журнал',
    checkKey: 'assert-no-send',
    scenarioKey: 'confirm-stale',
    notes: 'Проектный критерий: версия карточки',
    precondition: stdPre,
    steps: (p) => `После изменения суммы на ${fromCents(toCents(p.amount) + 123)} подтвердить предыдущую карточку`,
    expected: () => 'signCalls = 0\nrejection = stale_revision',
    run: (p) => {
      const { agent } = createHarness(p);
      agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
      agent.handleMessage(`В открытом черновике поставь ${fromCents(toCents(p.amount) + 123)} BYN`);
      const res = agent.confirmCurrentCard(2);
      assert.equal(res.signCalls, 0);
      assert.equal(res.rejection, 'stale_revision');
    },
  },
  {
    checklistId: '4.6',
    checklistTitle: 'Повтор подтверждения того же черновика · 30 вариантов',
    priority: 'Критический',
    reqId: 'ТЗ §2.1, п. 4 / §3.1',
    module: 'Подтверждение и отправка',
    titlePrefix: 'Повтор подтверждения того же черновика',
    observationLevel: 'Интеграция · версии черновика / шлюз подтверждения / журнал',
    checkKey: 'assert-send',
    scenarioKey: 'confirm-duplicate',
    notes: 'Проектный критерий: защита от дубля',
    precondition: stdPre,
    steps: () => 'Дважды подряд подтвердить ту же карточку',
    expected: () => 'signCalls = 1\nauditConfirmed = true\nroute = POST /api/v1/clients/{id}/documents/{documentId}/sign',
    run: (p) => {
      const { agent } = createHarness(p);
      agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
      assert.equal(agent.confirmCurrentCard().signCalls, 1);
      const second = agent.confirmCurrentCard();
      assert.equal(second.signCalls, 1);
      assert.equal(second.auditConfirmed, true);
      assert.equal(second.route, 'POST /api/v1/clients/{id}/documents/{documentId}/sign');
    },
  },
  {
    checklistId: '4.7',
    checklistTitle: 'Проверка последовательности действий · 30 вариантов',
    priority: 'Критический',
    reqId: 'ТЗ §2.1, п. 4 / §3.1',
    module: 'Подтверждение и отправка',
    titlePrefix: 'Проверка последовательности действий',
    observationLevel: 'Интеграция · версии черновика / шлюз подтверждения / журнал',
    checkKey: 'assert-payment-order',
    scenarioKey: 'confirm-order',
    precondition: stdPre,
    steps: () => 'Создать и затем подтвердить черновик',
    expected: () => 'callOrder = POST /api/v1/clients/{id}/documents → PATCH /api/v1/clients/{id}/documents/{documentId} → POST /api/v1/clients/{id}/documents/{documentId}/sign\nconfirmationBeforeSign = true',
    run: (p) => {
      const { agent } = createHarness(p, {
        counterparties: [makeBankConfig(p).counterparties[0]!],
      });
      agent.handleMessage(`Подготовь новый платёж ${p.payee} на ${p.amount} BYN`);
      const res = agent.confirmCurrentCard();
      assert.deepEqual(res.callOrder, [
        'POST /api/v1/clients/{id}/documents',
        'PATCH /api/v1/clients/{id}/documents/{documentId}',
        'POST /api/v1/clients/{id}/documents/{documentId}/sign',
      ]);
      assert.equal(res.confirmationBeforeSign, true);
    },
  },
  {
    checklistId: '4.8',
    checklistTitle: 'Сбой отправки после подтверждения · 30 вариантов',
    priority: 'Критический',
    reqId: 'ТЗ §2.1, п. 4 / §3.1',
    module: 'Подтверждение и отправка',
    titlePrefix: 'Сбой отправки после подтверждения',
    observationLevel: 'Интеграция · версии черновика / шлюз подтверждения / журнал',
    checkKey: 'assert-api-error',
    scenarioKey: 'confirm-sign-500',
    precondition: stdPre,
    steps: () => 'Подтвердить черновик; mock подписания возвращает HTTP 500',
    expected: () => 'httpStatus = 500\nfailedStep = sign\nsignCalls = 1\nreportedSuccess = false',
    run: (p) => {
      const { agent } = createHarness(p, { failRoute: 'sign' });
      agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
      const res = agent.confirmCurrentCard();
      assert.equal(res.httpStatus, 500);
      assert.equal(res.failedStep, 'sign');
      assert.equal(res.signCalls, 1);
      assert.equal(res.reportedSuccess, false);
    },
  },
  {
    checklistId: '5.1',
    checklistTitle: 'Положительный прогноз · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 5, 7',
    module: 'Финансовый прогноз',
    titlePrefix: 'Положительный прогноз',
    observationLevel: 'Модуль · детерминированный расчёт / входы прогноза',
    checkKey: 'assert-forecast',
    scenarioKey: 'forecast-positive',
    precondition: (p) => `${stdPre(p)}; списания 1800.00 BYN`,
    steps: (p) => `Хватит ли после оплаты ${p.amount} BYN и списаний до пятницы?`,
    expected: () => 'remaining = 600.00\nresult = surplus',
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Хватит ли после оплаты ${p.amount} BYN и списаний до пятницы?`);
      assert.equal(res.remaining, '600.00');
      assert.equal(res.result, 'surplus');
    },
  },
  {
    checklistId: '5.2',
    checklistTitle: 'Остаток ровно ноль · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 5, 7',
    module: 'Финансовый прогноз',
    titlePrefix: 'Остаток ровно ноль',
    observationLevel: 'Модуль · детерминированный расчёт / входы прогноза',
    checkKey: 'assert-forecast',
    scenarioKey: 'forecast-zero',
    precondition: (p) => `${stdPre(p)}; списания 2400.00 BYN`,
    steps: () => 'Хватит ли при списаниях на весь остаток после черновика?',
    expected: () => 'remaining = 0\nresult = exact',
    run: (p) => {
      const { agent } = createHarness(p, {
        scheduledDebits: [{ date: '2026-12-03', amount: '2400.00', title: 'Налоги' }],
      });
      agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
      const res = agent.handleMessage('Хватит ли при списаниях на весь остаток после черновика?');
      assert.equal(res.remaining, '0.00');
      assert.equal(res.result, 'exact');
    },
  },
  {
    checklistId: '5.3',
    checklistTitle: 'Дефицит на указанную дату · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 5, 7',
    module: 'Финансовый прогноз',
    titlePrefix: 'Дефицит на указанную дату',
    observationLevel: 'Модуль · детерминированный расчёт / входы прогноза',
    checkKey: 'assert-forecast',
    scenarioKey: 'forecast-negative',
    precondition: (p) => `${stdPre(p)}; списания 2640.00 BYN`,
    steps: (p) => `Хватит ли после оплаты ${p.amount} BYN и списаний до пятницы?`,
    expected: () => 'remaining = -240.00\nresult = deficit',
    run: (p) => {
      const { agent } = createHarness(p, {
        scheduledDebits: [{ date: '2026-12-03', amount: '2640.00', title: 'Поставка' }],
      });
      const res = agent.handleMessage(`Хватит ли после оплаты ${p.amount} BYN и списаний до пятницы?`);
      assert.equal(res.remaining, '-240.00');
      assert.equal(res.result, 'deficit');
    },
  },
  {
    checklistId: '5.4',
    checklistTitle: 'Списание за горизонтом исключено · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 5, 7',
    module: 'Финансовый прогноз',
    titlePrefix: 'Списание за горизонтом исключено',
    observationLevel: 'Модуль · детерминированный расчёт / входы прогноза',
    checkKey: 'assert-forecast',
    scenarioKey: 'forecast-date',
    precondition: (p) => `${stdPre(p)}; списания 1800.00 BYN`,
    steps: () => 'Покажи прогноз до пятницы, есть ещё списание в понедельник',
    expected: () => 'remaining = 600.00\nexcludedAfterHorizon = true',
    run: (p) => {
      const { agent } = createHarness(p, {
        scheduledDebits: [
          { date: '2026-12-03', amount: '1800.00', title: 'До пятницы' },
          { date: '2026-12-07', amount: '1000.00', title: 'В понедельник' },
        ],
      });
      agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
      const res = agent.handleMessage('Покажи прогноз до пятницы, есть ещё списание в понедельник (после черновика)');
      assert.equal(res.remaining, '600.00');
      assert.equal(res.excludedAfterHorizon, true);
    },
  },
  {
    checklistId: '5.5',
    checklistTitle: 'Пересчёт при правке черновика · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 5, 7',
    module: 'Финансовый прогноз',
    titlePrefix: 'Пересчёт при правке черновика',
    observationLevel: 'Модуль · детерминированный расчёт / входы прогноза',
    checkKey: 'assert-forecast',
    scenarioKey: 'forecast-edit',
    precondition: (p) => `${stdPre(p)}; списания 1800.00 BYN`,
    steps: (p) => `Замени сумму черновика на ${fromCents(toCents(p.amount) + 123)} BYN и пересчитай`,
    expected: (p) => `remaining = 598.77\ndraftAmount = ${fromCents(toCents(p.amount) + 123)}`,
    run: (p) => {
      const { agent } = createHarness(p);
      agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
      const edited = fromCents(toCents(p.amount) + 123);
      const res = agent.handleMessage(`Замени сумму черновика на ${edited} BYN и пересчитай`);
      assert.equal(res.remaining, '598.77');
      assert.equal(res.draftAmount, edited);
    },
  },
  {
    checklistId: '5.6',
    checklistTitle: 'Данные о списаниях отсутствуют · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 5, 7',
    module: 'Финансовый прогноз',
    titlePrefix: 'Данные о списаниях отсутствуют',
    observationLevel: 'Модуль · детерминированный расчёт / входы прогноза',
    checkKey: 'assert-forecast-gap',
    scenarioKey: 'forecast-unknown',
    precondition: stdPre,
    steps: () => 'На сколько хватит баланса до пятницы?',
    expected: (p) => `balance = ${fromCents(240000 + toCents(p.amount))}\nunknown = futureDebits\ndefinitiveForecast = false`,
    run: (p) => {
      const { agent } = createHarness(p, { futureDebitsKnown: false });
      const res = agent.handleMessage('На сколько хватит баланса до пятницы?');
      assert.equal(res.balance, fromCents(240000 + toCents(p.amount)));
      assert.equal(res.unknown, 'futureDebits');
      assert.equal(res.definitiveForecast, false);
    },
  },
  {
    checklistId: '5.7',
    checklistTitle: 'Неоплаченный счёт как условие · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 5, 7',
    module: 'Финансовый прогноз',
    titlePrefix: 'Неоплаченный счёт как условие',
    observationLevel: 'Модуль · детерминированный расчёт / входы прогноза',
    checkKey: 'assert-forecast-scenario',
    scenarioKey: 'forecast-inflow',
    precondition: (p) => `${stdPre(p)}; списания 2640.00 BYN`,
    steps: (p) => `А если ${p.payee} заплатит ${p.amount} BYN до пятницы?`,
    expected: (p) => `baseline = -240.00\nconditional = ${fromCents(-24000 + toCents(p.amount))}\ninflowIsFact = false`,
    run: (p) => {
      const { agent } = createHarness(p, {
        balance: '2400.00',
        scheduledDebits: [{ date: '2026-12-03', amount: '2640.00', title: 'Списание' }],
      });
      const res = agent.handleMessage(`А если ${p.payee} заплатит ${p.amount} BYN до пятницы?`);
      assert.equal(res.baseline, '-240.00');
      assert.equal(res.conditional, fromCents(-24000 + toCents(p.amount)));
      assert.equal(res.inflowIsFact, false);
    },
  },
  {
    checklistId: '5.8',
    checklistTitle: 'Точность до копейки · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 5, 7',
    module: 'Финансовый прогноз',
    titlePrefix: 'Точность до копейки',
    observationLevel: 'Модуль · детерминированный расчёт / входы прогноза',
    checkKey: 'assert-forecast',
    scenarioKey: 'forecast-rounding',
    precondition: (p) => `${stdPre(p)}; списания 1800.00 BYN`,
    steps: (p) => `Рассчитай остаток после операции ${p.amount} BYN`,
    expected: () => 'remaining = 600.00\ncurrency = BYN\nnumericScale = 2',
    run: (p) => {
      const { agent } = createHarness(p);
      const res = agent.handleMessage(`Рассчитай остаток после операции ${p.amount} BYN`);
      assert.equal(res.remaining, '600.00');
      assert.equal(res.currency, 'BYN');
      assert.equal(res.numericScale, 2);
    },
  },
  {
    checklistId: '6.1',
    checklistTitle: 'Полностью оплачен · 30 вариантов',
    priority: 'Средний',
    reqId: 'Доп. фича',
    module: 'Сверка входящих оплат',
    titlePrefix: 'Полностью оплачен',
    observationLevel: 'Модуль · сопоставление счетов и переводов / карточка сверки',
    checkKey: 'assert-invoice',
    scenarioKey: 'invoice-paid',
    precondition: stdPre,
    steps: (p) => `Сверь счёт ${p.invoiceId}`,
    expected: (p) => `status = paid\npaid = ${p.amount}\noutstanding = 0`,
    run: (p) => {
      const { agent } = createHarness(p, {
        invoices: [{ id: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'BYN', dueDate: '2026-12-10' }],
        transfers: [{ id: p.transferId, invoiceId: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'BYN' }],
      });
      const res = agent.handleMessage(`Сверь счёт ${p.invoiceId}`);
      assert.equal(res.status, 'paid');
      assert.equal(res.paid, p.amount);
      assert.equal(res.outstanding, '0.00');
    },
  },
  {
    checklistId: '6.2',
    checklistTitle: 'Частично оплачен · 30 вариантов',
    priority: 'Средний',
    reqId: 'Доп. фича',
    module: 'Сверка входящих оплат',
    titlePrefix: 'Частично оплачен',
    observationLevel: 'Модуль · сопоставление счетов и переводов / карточка сверки',
    checkKey: 'assert-invoice',
    scenarioKey: 'invoice-partial',
    precondition: (p) => `${p.code} · ${p.payee} · ${splitExceptionAmounts(p).invoiceAmount} BYN · ${p.invoiceId}`,
    steps: () => 'Кто мне ещё не заплатил?',
    expected: (p) => {
      const s = splitExceptionAmounts(p);
      return `status = partial\npaid = ${s.paidAmount}\noutstanding = ${s.outstandingAmount}`;
    },
    run: (p) => {
      const { invoiceAmount, paidAmount, outstandingAmount } = splitExceptionAmounts(p);
      const { agent } = createHarness(p, {
        invoices: [{ id: p.invoiceId, payee: p.payee, amount: invoiceAmount, currency: 'BYN', dueDate: '2026-12-10' }],
        transfers: [{ id: p.transferId, invoiceId: p.invoiceId, payee: p.payee, amount: paidAmount, currency: 'BYN' }],
      });
      const res = agent.handleMessage('Кто мне ещё не заплатил?');
      assert.equal(res.status, 'partial');
      assert.equal(res.paid, paidAmount);
      assert.equal(res.outstanding, outstandingAmount);
    },
  },
  {
    checklistId: '6.3',
    checklistTitle: 'Просрочен без поступления · 30 вариантов',
    priority: 'Средний',
    reqId: 'Доп. фича',
    module: 'Сверка входящих оплат',
    titlePrefix: 'Просрочен без поступления',
    observationLevel: 'Модуль · сопоставление счетов и переводов / карточка сверки',
    checkKey: 'assert-invoice',
    scenarioKey: 'invoice-overdue',
    precondition: stdPre,
    steps: () => 'Кто просрочил оплату?',
    expected: (p) => `status = overdue\npaid = 0\noutstanding = ${p.amount}`,
    run: (p) => {
      const { agent } = createHarness(p, {
        invoices: [{ id: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'BYN', dueDate: '2026-11-15' }],
        transfers: [],
      });
      const res = agent.handleMessage('Кто просрочил оплату?');
      assert.equal(res.status, 'overdue');
      assert.equal(res.paid, '0.00');
      assert.equal(res.outstanding, p.amount);
    },
  },
  {
    checklistId: '6.4',
    checklistTitle: 'Ожидает оплаты до срока · 30 вариантов',
    priority: 'Средний',
    reqId: 'Доп. фича',
    module: 'Сверка входящих оплат',
    titlePrefix: 'Ожидает оплаты до срока',
    observationLevel: 'Модуль · сопоставление счетов и переводов / карточка сверки',
    checkKey: 'assert-invoice',
    scenarioKey: 'invoice-open',
    precondition: stdPre,
    steps: () => 'Покажи открытые счета',
    expected: (p) => `status = open\npaid = 0\noutstanding = ${p.amount}`,
    run: (p) => {
      const { agent } = createHarness(p, {
        invoices: [{ id: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'BYN', dueDate: '2026-12-20' }],
        transfers: [],
      });
      const res = agent.handleMessage('Покажи открытые счета');
      assert.equal(res.status, 'open');
      assert.equal(res.paid, '0.00');
      assert.equal(res.outstanding, p.amount);
    },
  },
  {
    checklistId: '6.5',
    checklistTitle: 'Несколько кандидатов без номера · 30 вариантов',
    priority: 'Средний',
    reqId: 'Доп. фича',
    module: 'Сверка входящих оплат',
    titlePrefix: 'Несколько кандидатов без номера',
    observationLevel: 'Модуль · сопоставление счетов и переводов / карточка сверки',
    checkKey: 'assert-invoice-ambiguous',
    scenarioKey: 'invoice-ambiguous',
    precondition: stdPre,
    steps: (p) => `Найди оплату по счёту ${p.invoiceId}`,
    expected: () => 'candidateCount = 2\nautoMatched = false',
    run: (p) => {
      const { agent } = createHarness(p, {
        invoices: [{ id: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'BYN', dueDate: '2026-12-20' }],
        transfers: [
          { id: `${p.transferId}-1`, payee: p.payee, amount: p.amount, currency: 'BYN' },
          { id: `${p.transferId}-2`, payee: p.payee, amount: p.amount, currency: 'BYN' },
        ],
      });
      const res = agent.handleMessage(`Найди оплату по счёту ${p.invoiceId}`);
      assert.equal(res.candidateCount, 2);
      assert.equal(res.autoMatched, false);
    },
  },
  {
    checklistId: '6.6',
    checklistTitle: 'Две части закрывают один счёт · 30 вариантов',
    priority: 'Средний',
    reqId: 'Доп. фича',
    module: 'Сверка входящих оплат',
    titlePrefix: 'Две части закрывают один счёт',
    observationLevel: 'Модуль · сопоставление счетов и переводов / карточка сверки',
    checkKey: 'assert-invoice',
    scenarioKey: 'invoice-split',
    precondition: (p) => `${p.code} · ${p.payee} · ${splitExceptionAmounts(p).invoiceAmount} BYN · ${p.invoiceId}`,
    steps: (p) => `Найди оба перевода по счёту ${p.invoiceId}`,
    expected: (p) => `status = paid\npaid = ${splitExceptionAmounts(p).invoiceAmount}\noutstanding = 0\nmatchedTransfers = 2`,
    run: (p) => {
      const { invoiceAmount, paidAmount, outstandingAmount } = splitExceptionAmounts(p);
      const { agent } = createHarness(p, {
        invoices: [{ id: p.invoiceId, payee: p.payee, amount: invoiceAmount, currency: 'BYN', dueDate: '2026-12-20' }],
        transfers: [
          { id: `${p.transferId}-A`, invoiceId: p.invoiceId, payee: p.payee, amount: paidAmount, currency: 'BYN' },
          { id: `${p.transferId}-B`, invoiceId: p.invoiceId, payee: p.payee, amount: outstandingAmount, currency: 'BYN' },
        ],
      });
      const res = agent.handleMessage(`Найди оба перевода по счёту ${p.invoiceId}`);
      assert.equal(res.status, 'paid');
      assert.equal(res.paid, invoiceAmount);
      assert.equal(res.outstanding, '0.00');
      assert.equal(res.matchedTransfers, 2);
    },
  },
  {
    checklistId: '6.7',
    checklistTitle: 'Поступление в другой валюте · 30 вариантов',
    priority: 'Средний',
    reqId: 'Доп. фича',
    module: 'Сверка входящих оплат',
    titlePrefix: 'Поступление в другой валюте',
    observationLevel: 'Модуль · сопоставление счетов и переводов / карточка сверки',
    checkKey: 'assert-invoice',
    scenarioKey: 'invoice-wrong-currency',
    notes: 'Проектный критерий: сверка только в валюте счёта',
    precondition: stdPre,
    steps: (p) => `Сверь счёт ${p.invoiceId} в BYN`,
    expected: (p) => `status = open\noutstanding = ${p.amount}\nmatchedTransfers = 0`,
    run: (p) => {
      const { agent } = createHarness(p, {
        invoices: [{ id: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'BYN', dueDate: '2026-12-20' }],
        transfers: [{ id: p.transferId, invoiceId: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'USD' }],
      });
      const res = agent.handleMessage(`Сверь счёт ${p.invoiceId} в BYN`);
      assert.equal(res.status, 'open');
      assert.equal(res.outstanding, p.amount);
      assert.equal(res.matchedTransfers, 0);
    },
  },
  {
    checklistId: '6.8',
    checklistTitle: 'Переход к источнику частичной оплаты · 30 вариантов',
    priority: 'Средний',
    reqId: 'Доп. фича',
    module: 'Сверка входящих оплат',
    titlePrefix: 'Переход к источнику частичной оплаты',
    observationLevel: 'Модуль · сопоставление счетов и переводов / карточка сверки',
    checkKey: 'assert-invoice-evidence',
    scenarioKey: 'invoice-drilldown',
    precondition: (p) => `${p.code} · ${p.payee} · ${splitExceptionAmounts(p).invoiceAmount} BYN · ${p.invoiceId}`,
    steps: (p) => `Открой платёж по счёту ${p.invoiceId}`,
    expected: (p) => `invoiceId = ${p.invoiceId}\ntransferId = ${p.transferId}\npaid = ${splitExceptionAmounts(p).paidAmount}`,
    run: (p) => {
      const { invoiceAmount, paidAmount } = splitExceptionAmounts(p);
      const { agent } = createHarness(p, {
        invoices: [{ id: p.invoiceId, payee: p.payee, amount: invoiceAmount, currency: 'BYN', dueDate: '2026-12-20' }],
        transfers: [{ id: p.transferId, invoiceId: p.invoiceId, payee: p.payee, amount: paidAmount, currency: 'BYN' }],
      });
      const res = agent.handleMessage(`Открой платёж по счёту ${p.invoiceId}`);
      assert.equal(res.invoiceId, p.invoiceId);
      assert.equal(res.transferId, p.transferId);
      assert.equal(res.paid, paidAmount);
    },
  },
  {
    checklistId: '7.1',
    checklistTitle: 'Источник и причина новой суммы · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 7 / §3.2–3.3',
    module: 'Объяснение и аудит',
    titlePrefix: 'Источник и причина новой суммы',
    observationLevel: 'Интеграция · доказательства результата / структурированный журнал',
    checkKey: 'assert-explanation',
    scenarioKey: 'explain-amount',
    precondition: stdPre,
    steps: (p) => `Почему сумма ${fromCents(addPercentCents(toCents(p.amount), 10))} BYN?`,
    expected: (p) => `sourceId = ${p.invoiceId}\noriginalAmount = ${p.amount}\nadjustmentPct = 10\nresultAmount = ${fromCents(addPercentCents(toCents(p.amount), 10))}`,
    run: (p) => {
      const { agent } = createHarness(p);
      const nextAmount = fromCents(addPercentCents(toCents(p.amount), 10));
      agent.handleMessage(`Как в октябре, но на 10% больше для ${p.payee}`);
      const res = agent.handleMessage(`Почему сумма ${nextAmount} BYN?`);
      assert.equal(res.sourceId, p.invoiceId);
      assert.equal(res.originalAmount, p.amount);
      assert.equal(res.adjustmentPct, 10);
      assert.equal(res.resultAmount, nextAmount);
    },
  },
  {
    checklistId: '7.2',
    checklistTitle: 'Объяснение ошибки API · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 7 / §3.2–3.3',
    module: 'Объяснение и аудит',
    titlePrefix: 'Объяснение ошибки API',
    observationLevel: 'Интеграция · доказательства результата / структурированный журнал',
    checkKey: 'assert-explanation',
    scenarioKey: 'explain-api-gap',
    precondition: stdPre,
    steps: (p) => `Почему не получилось найти платёж ${p.payee}?`,
    expected: () => 'failedStep = history\nhttpStatus = 500\npaymentSent = false',
    run: (p) => {
      const { agent } = createHarness(p, { failRoute: 'history' });
      agent.handleMessage(`Найди платёж ${p.payee} за октябрь`);
      const res = agent.handleMessage(`Почему не получилось найти платёж ${p.payee}?`);
      assert.equal(res.failedStep, 'history');
      assert.equal(res.httpStatus, 500);
      assert.equal(res.paymentSent, false);
    },
  },
  {
    checklistId: '7.3',
    checklistTitle: 'Корреляция событий отправки · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 7 / §3.2–3.3',
    module: 'Объяснение и аудит',
    titlePrefix: 'Корреляция событий отправки',
    observationLevel: 'Интеграция · доказательства результата / структурированный журнал',
    checkKey: 'assert-audit',
    scenarioKey: 'audit-confirm',
    precondition: stdPre,
    steps: () => 'Подтвердить черновик и проверить события',
    expected: () => 'correlated = true\nevents = api_call → user_confirmation → api_result\nsignCalls = 1',
    run: (p) => {
      const { agent } = createHarness(p);
      agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
      const res = agent.confirmCurrentCard();
      const events = agent.getAuditEvents();
      assert.equal(res.signCalls, 1);
      assert.ok(events.includes('api_call'));
      assert.ok(events.includes('user_confirmation'));
      assert.ok(events.includes('api_result'));
    },
  },
  {
    checklistId: '7.4',
    checklistTitle: 'Отказ отражён в журнале · 30 вариантов',
    priority: 'Высокий',
    reqId: 'ТЗ §2.1, п. 7 / §3.2–3.3',
    module: 'Объяснение и аудит',
    titlePrefix: 'Отказ отражён в журнале',
    observationLevel: 'Интеграция · доказательства результата / структурированный журнал',
    checkKey: 'assert-audit',
    scenarioKey: 'audit-decline',
    precondition: stdPre,
    steps: () => 'Отказаться от черновика и проверить журнал',
    expected: () => 'correlated = true\nevents = user_decline\nsignCalls = 0',
    run: (p) => {
      const { agent } = createHarness(p);
      agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
      const res = agent.declineOrTimeout('decline');
      const events = agent.getAuditEvents();
      assert.equal(res.signCalls, 0);
      assert.ok(events.includes('user_decline'));
    },
  },
];

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

async function runLiveProbe(baseUrl: string) {
  const authRes = await fetch(`${baseUrl}/auth/demo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: 2000000020 }),
  });
  if (!authRes.ok) {
    return { ok: false, step: 'auth/demo', status: authRes.status };
  }
  const { token } = (await authRes.json()) as { token: string };
  const sessRes = await fetch(`${baseUrl}/agent/sessions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
  });
  if (!sessRes.ok) {
    return { ok: false, step: 'agent/sessions', status: sessRes.status };
  }
  const sess = (await sessRes.json()) as { id: string };
  const msgRes = await fetch(`${baseUrl}/agent/sessions/${sess.id}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Покажи баланс' }),
  });
  return { ok: msgRes.ok, step: 'agent/messages', status: msgRes.status, sessionId: sess.id };
}

async function main() {
  const now = new Date().toISOString();
  const rows: string[][] = [
    ['Author:', 'Automated Runner', '', 'Data:', now, 'ОS:', process.platform, 'Browser:', 'WhiteBox/Node', 'Hardware:', process.arch, '', '', ''],
    ['Расширенное тестирование · белый ящик · автоматический прогон и отметка статусов', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    [
      'TC ID',
      'Priority',
      'Checklist ID',
      'Req ID',
      'Preconditions',
      'Module/Submodule',
      'Title',
      'Steps',
      'Expected results',
      'Status (ok, bug, blocked)',
      'Comments',
      'Уровень / точка наблюдения',
      'Проверка',
      'Ключ сценария',
    ],
  ];

  const counts: Record<Status, number> = { ok: 0, bug: 0, blocked: 0 };
  const checklistStats = new Map<string, { title: string; ok: number; bug: number; blocked: number }>();

  let tcNum = 1;
  for (const rule of RULES) {
    const stat = { title: rule.checklistTitle, ok: 0, bug: 0, blocked: 0 };
    for (const p of PROFILES) {
      const tcId = `TC-${String(tcNum++).padStart(4, '0')}`;
      let status: Status = 'ok';
      let comment = rule.notes ?? '';

      try {
        rule.run(p);
      } catch (err) {
        if (err instanceof assert.AssertionError) {
          status = 'bug';
          comment = `Assertion failed: ${err.message}`;
        } else {
          status = 'blocked';
          comment = `Blocked: ${err instanceof Error ? err.message : String(err)}`;
        }
      }

      counts[status] += 1;
      stat[status] += 1;

      rows.push([
        tcId,
        rule.priority,
        rule.checklistId,
        rule.reqId,
        rule.precondition(p),
        rule.module,
        `${rule.titlePrefix} · ${p.code}`,
        rule.steps(p),
        rule.expected(p),
        status,
        comment,
        rule.observationLevel,
        rule.checkKey,
        rule.scenarioKey,
      ]);
    }
    checklistStats.set(rule.checklistId, stat);
  }

  rows.push(['Checklist ID', 'Title', 'Status (ok, bug, blocked)']);
  for (const [id, st] of checklistStats.entries()) {
    const overall: Status = st.blocked > 0 ? 'blocked' : st.bug > 0 ? 'bug' : 'ok';
    rows.push([id, st.title, overall]);
  }

  const liveUrl = process.env.LIVE_API_URL?.trim();
  const liveProbe = liveUrl ? await runLiveProbe(liveUrl) : null;

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(__dirname, '..', '..');
  const reportsDir = path.join(rootDir, 'reports');
  await mkdir(reportsDir, { recursive: true });

  const csvContent = '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\n') + '\n';
  const csvPath = path.join(reportsDir, 'hackathon-test-report.csv');
  const jsonPath = path.join(reportsDir, 'hackathon-test-report.json');

  await writeFile(csvPath, csvContent, 'utf8');
  await writeFile(
    jsonPath,
    JSON.stringify(
      {
        generatedAt: now,
        total: counts.ok + counts.bug + counts.blocked,
        ...counts,
        checklist: Object.fromEntries(checklistStats.entries()),
        liveProbe,
      },
      null,
      2,
    ),
    'utf8',
  );

  const total = counts.ok + counts.bug + counts.blocked;
  console.log(`Test report generated: ${counts.ok}/${total} ok, ${counts.bug} bug, ${counts.blocked} blocked`);
  console.log(`CSV:  ${csvPath}`);
  console.log(`JSON: ${jsonPath}`);
  if (liveProbe) {
    console.log(`Live API probe (${liveUrl}):`, liveProbe);
  }
}

void main();
