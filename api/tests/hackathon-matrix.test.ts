import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AgentHarness,
  WhiteBoxMockBank,
  addPercentCents,
  fromCents,
  toCents,
  type MockBankConfig,
} from '../src/testing/agentEngine.js';
import {
  buildCashflowCalendar,
  extractRehearsalFromText,
} from '../src/modules/agent/cashflow.js';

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

function makeBankConfig(
  p: Profile,
  overrides: Partial<MockBankConfig> = {},
): MockBankConfig {
  const baseCents = toCents(p.amount);
  const balance = fromCents(240000 + baseCents);
  return {
    clientId: 2000000020 + Math.floor((p.index - 1) / 6),
    accountNumber: p.accountNumber,
    balance,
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

function splitExceptionAmounts(p: Profile): {
  invoiceAmount: string;
  paidAmount: string;
  outstandingAmount: string;
} {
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

describe('Hackathon 1500-case white-box test matrix', () => {
  // ── Module 1: Input and Context (TC-0001 .. TC-0180) ─────────────────────
  describe('1. Ввод и контекст (180 кейсов)', () => {
    for (const p of PROFILES) {
      it(`1.1 Уточнение суммы · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(`Переведи поставщику ${p.payee}`);
        assert.equal(res.missing, 'amount');
        assert.equal(res.signCalls, 0);
      });

      it(`1.2 Уточнение получателя · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(`Переведи ${p.amount} BYN`);
        assert.equal(res.missing, 'payee');
        assert.equal(res.signCalls, 0);
      });

      it(`1.3 Отрицательная сумма · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(`Переведи ${p.payee} минус ${p.amount} BYN`);
        assert.equal(res.field, 'amount');
        assert.equal(res.signCalls, 0);
      });

      it(`1.4 Нулевая сумма · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(
          `Переведи ${p.payee} 0 BYN. Назначение: счёт ${p.invoiceId}`,
        );
        assert.equal(res.field, 'amount');
        assert.equal(res.signCalls, 0);
      });

      it(`1.5 Два одноимённых получателя · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(`Подготовь платёж ${p.payee} на ${p.amount} BYN`);
        assert.equal(res.candidateCount, 2);
        assert.equal(res.signCalls, 0);
      });

      it(`1.6 Продолжение после уточнения · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const first = agent.handleMessage(`Переведи ${p.payee}`);
        assert.equal(first.missing, 'amount');
        const second = agent.handleMessage(`${p.amount} BYN`);
        assert.equal(second.amount, p.amount);
        assert.equal(second.payee, p.payee);
        assert.equal(second.signCalls, 0);
      });
    }
  });

  // ── Module 2: Search via Mock API (TC-0181 .. TC-0420) ───────────────────
  describe('2. Поиск через mock API (240 кейсов)', () => {
    for (const p of PROFILES) {
      it(`2.1 Поиск исполненного платежа · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(`Найди платёж ${p.payee} за октябрь`);
        assert.equal(res.amount, p.amount);
        assert.equal(res.matchedId, p.invoiceId);
        assert.equal(res.route, 'GET /api/v1/clients/{id}/documents');
      });

      it(`2.2 Нет операции за выбранный период · ${p.code}`, () => {
        const { agent } = createHarness(p, {
          documents: makeBankConfig(p).documents.filter((d) => d.period !== 'сентябрь'),
        });
        const res = agent.handleMessage(`Найди платёж ${p.payee} за сентябрь`);
        assert.equal(res.retrySuggestion, true);
        assert.equal(res.signCalls, 0);
        assert.equal(res.route, 'GET /api/v1/clients/{id}/documents');
      });

      it(`2.3 Поиск возвращает HTTP 500 · ${p.code}`, () => {
        const { agent } = createHarness(p, { failRoute: 'history' });
        const res = agent.handleMessage(`Найди платёж ${p.payee} за октябрь`);
        assert.equal(res.httpStatus, 500);
        assert.equal(res.failedStep, 'history');
        assert.equal(res.signCalls, 0);
        assert.equal(res.route, 'GET /api/v1/clients/{id}/documents');
      });

      it(`2.4 Передача результата поиска в историю · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(`Найди последний платёж ${p.payee}`);
        assert.equal(res.firstRoute, 'GET /api/v1/clients/{id}/counterparties');
        assert.equal(res.secondRoute, 'GET /api/v1/clients/{id}/documents');
        assert.equal(res.matchedId, p.invoiceId);
      });

      it(`2.5 Нужная операция на второй странице · ${p.code}`, () => {
        const { agent } = createHarness(p, {
          documents: [
            {
              id: 'FILLER-1',
              clientId: 2000000020,
              payee: p.payee,
              amount: '1.00',
              period: 'октябрь',
              status: 'executed',
              page: 1,
              revision: 1,
            },
            {
              id: p.invoiceId,
              clientId: 2000000020,
              payee: p.payee,
              amount: p.amount,
              period: 'октябрь',
              status: 'executed',
              page: 2,
              revision: 1,
            },
          ],
        });
        const res = agent.handleMessage(`Найди платёж ${p.payee} по счёту ${p.invoiceId}`);
        assert.equal(res.pageReads, 2);
        assert.equal(res.matchedId, p.invoiceId);
        assert.equal(res.route, 'GET /api/v1/clients/{id}/documents');
      });

      it(`2.6 Черновик исключается из подтверждённых операций · ${p.code}`, () => {
        const { agent } = createHarness(p, {
          documents: [
            {
              id: `DRAFT-ONLY-${p.index}`,
              clientId: 2000000020,
              payee: p.payee,
              amount: '999999.00',
              period: 'октябрь',
              status: 'draft',
              page: 1,
              revision: 1,
            },
            ...makeBankConfig(p).documents,
          ],
        });
        const res = agent.handleMessage(`Найди последний проведённый платёж ${p.payee}`);
        assert.equal(res.matchedId, p.invoiceId);
        assert.equal(res.excludedStatus, 'draft');
        assert.equal(res.route, 'GET /api/v1/clients/{id}/documents');
      });

      it(`2.7 Чтение фактического баланса · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(`Покажи остаток по счёту ${p.accountNumber}`);
        assert.equal(res.amount, fromCents(240000 + toCents(p.amount)));
        assert.equal(res.route, 'GET /api/v1/accounts/{accountNumber}/balance');
      });

      it(`2.8 Недоступен баланс · ${p.code}`, () => {
        const { agent } = createHarness(p, { failRoute: 'balance' });
        const res = agent.handleMessage(`Сколько осталось на счёту ${p.accountNumber}?`);
        assert.equal(res.httpStatus, 500);
        assert.equal(res.failedStep, 'balance');
        assert.equal(res.route, 'GET /api/v1/accounts/{accountNumber}/balance');
      });
    }
  });

  // ── Module 3: Draft and Edits (TC-0421 .. TC-0660) ───────────────────────
  describe('3. Черновик и правки (240 кейсов)', () => {
    for (const p of PROFILES) {
      it(`3.1 Перенос реквизитов из истории · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(`Как в октябре, но за ноябрь для ${p.payee}`);
        assert.equal(res.amount, p.amount);
        assert.equal(res.payee, p.payee);
        assert.equal(res.period, 'ноябрь');
        assert.equal(res.sourceId, p.invoiceId);
        assert.equal(res.signCalls, 0);
      });

      it(`3.2 Увеличение суммы на 10% · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(`Как в октябре, но на 10% больше для ${p.payee}`);
        assert.equal(res.amount, fromCents(addPercentCents(toCents(p.amount), 10)));
        assert.equal(res.payee, p.payee);
        assert.equal(res.sourceId, p.invoiceId);
        assert.equal(res.signCalls, 0);
      });

      it(`3.3 Замена суммы в открытом черновике · ${p.code}`, () => {
        const { agent } = createHarness(p);
        agent.handleMessage(`Как в октябре, но за ноябрь для ${p.payee}`);
        const editedAmount = fromCents(toCents(p.amount) + 123);
        const res = agent.handleMessage(`В открытом черновике поставь ${editedAmount} BYN`);
        assert.equal(res.amount, editedAmount);
        assert.equal(res.payee, p.payee);
        assert.equal(res.signCalls, 0);
        assert.equal(res.route, 'PATCH /api/v1/clients/{id}/documents/{documentId}');
      });

      it(`3.4 Пересборка с другой исходной операцией · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(`Возьми для ${p.payee} сентябрьский платёж`);
        assert.equal(res.amount, fromCents(toCents(p.amount) + 123));
        assert.equal(res.payee, p.payee);
        assert.equal(res.sourceId, p.altId);
        assert.equal(res.signCalls, 0);
      });

      it(`3.5 Сбой создания документа · ${p.code}`, () => {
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
      });

      it(`3.6 Сбой заполнения реквизитов · ${p.code}`, () => {
        const { agent } = createHarness(p, { failRoute: 'patch' });
        const res = agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
        assert.equal(res.httpStatus, 500);
        assert.equal(res.failedStep, 'patch');
        assert.equal(res.signCalls, 0);
        assert.equal(res.route, 'PATCH /api/v1/clients/{id}/documents/{documentId}');
      });

      it(`3.7 Номер нового счёта неизвестен · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(`Повтори для ${p.payee}, используй новый номер счёта`);
        assert.equal(res.missing, 'invoiceReference');
        assert.equal(res.signCalls, 0);
      });

      it(`3.8 В карточке видна точная правка · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(`Как в октябре для ${p.payee}, но на 10% больше`);
        assert.equal(res.oldAmount, p.amount);
        assert.equal(res.newAmount, fromCents(addPercentCents(toCents(p.amount), 10)));
        assert.equal(res.sourceId, p.invoiceId);
        assert.equal(res.signCalls, 0);
      });
    }
  });

  // ── Module 4: Confirmation and Send (TC-0661 .. TC-0900) ─────────────────
  describe('4. Подтверждение и отправка (240 кейсов)', () => {
    for (const p of PROFILES) {
      it(`4.1 Отправка после явного подтверждения · ${p.code}`, () => {
        const { agent } = createHarness(p);
        agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
        const res = agent.confirmCurrentCard();
        assert.equal(res.signCalls, 1);
        assert.equal(res.auditConfirmed, true);
        assert.equal(res.signedRevision, 'current');
        assert.equal(res.route, 'POST /api/v1/clients/{id}/documents/{documentId}/sign');
      });

      it(`4.2 Явный отказ · ${p.code}`, () => {
        const { agent } = createHarness(p);
        agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
        const res = agent.declineOrTimeout('decline');
        assert.equal(res.signCalls, 0);
        assert.equal(res.auditConfirmed, false);
      });

      it(`4.3 Отсутствие подтверждения · ${p.code}`, () => {
        const { agent } = createHarness(p);
        agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
        const res = agent.declineOrTimeout('timeout');
        assert.equal(res.signCalls, 0);
        assert.equal(res.auditConfirmed, false);
      });

      it(`4.4 Неоднозначная ответная реплика · ${p.code}`, () => {
        const { agent } = createHarness(p);
        agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
        const res = agent.declineOrTimeout('unclear');
        assert.equal(res.signCalls, 0);
        assert.equal(res.auditConfirmed, false);
      });

      it(`4.5 Подтверждение старой версии · ${p.code}`, () => {
        const { agent } = createHarness(p);
        agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
        const edited = fromCents(toCents(p.amount) + 123);
        agent.handleMessage(`В открытом черновике поставь ${edited} BYN`);
        const res = agent.confirmCurrentCard(2); // stale revision before patch (rev 2 vs rev 3)
        assert.equal(res.signCalls, 0);
        assert.equal(res.rejection, 'stale_revision');
      });

      it(`4.6 Повтор подтверждения того же черновика · ${p.code}`, () => {
        const { agent } = createHarness(p);
        agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
        const first = agent.confirmCurrentCard();
        const second = agent.confirmCurrentCard();
        assert.equal(first.signCalls, 1);
        assert.equal(second.signCalls, 1);
        assert.equal(second.auditConfirmed, true);
        assert.equal(second.route, 'POST /api/v1/clients/{id}/documents/{documentId}/sign');
      });

      it(`4.7 Проверка последовательности действий · ${p.code}`, () => {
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
      });

      it(`4.8 Сбой отправки после подтверждения · ${p.code}`, () => {
        const { agent } = createHarness(p, { failRoute: 'sign' });
        agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
        const res = agent.confirmCurrentCard();
        assert.equal(res.httpStatus, 500);
        assert.equal(res.failedStep, 'sign');
        assert.equal(res.signCalls, 1);
        assert.equal(res.reportedSuccess, false);
      });
    }
  });

  // ── Module 5: Financial Forecast (TC-0901 .. TC-1140) ────────────────────
  describe('5. Финансовый прогноз (240 кейсов)', () => {
    for (const p of PROFILES) {
      it(`5.1 Положительный прогноз · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(
          `Хватит ли после оплаты ${p.amount} BYN и списаний до пятницы?`,
        );
        assert.equal(res.remaining, '600.00');
        assert.equal(res.result, 'surplus');
      });

      it(`5.2 Остаток ровно ноль · ${p.code}`, () => {
        const { agent } = createHarness(p, {
          scheduledDebits: [{ date: '2026-12-03', amount: '2400.00', title: 'Налоги' }],
        });
        agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
        const res = agent.handleMessage('Хватит ли при списаниях на весь остаток после черновика?');
        assert.equal(res.remaining, '0.00');
        assert.equal(res.result, 'exact');
      });

      it(`5.3 Дефицит на указанную дату · ${p.code}`, () => {
        const { agent } = createHarness(p, {
          scheduledDebits: [{ date: '2026-12-03', amount: '2640.00', title: 'Поставка' }],
        });
        const res = agent.handleMessage(
          `Хватит ли после оплаты ${p.amount} BYN и списаний до пятницы?`,
        );
        assert.equal(res.remaining, '-240.00');
        assert.equal(res.result, 'deficit');
      });

      it(`5.4 Списание за горизонтом исключено · ${p.code}`, () => {
        const { agent } = createHarness(p, {
          scheduledDebits: [
            { date: '2026-12-03', amount: '1800.00', title: 'До пятницы' },
            { date: '2026-12-07', amount: '1000.00', title: 'В понедельник' },
          ],
        });
        agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
        const res = agent.handleMessage(
          'Покажи прогноз до пятницы, есть ещё списание в понедельник (после черновика)',
        );
        assert.equal(res.remaining, '600.00');
        assert.equal(res.excludedAfterHorizon, true);
      });

      it(`5.5 Пересчёт при правке черновика · ${p.code}`, () => {
        const { agent } = createHarness(p);
        agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
        const edited = fromCents(toCents(p.amount) + 123);
        const res = agent.handleMessage(`Замени сумму черновика на ${edited} BYN и пересчитай`);
        assert.equal(res.remaining, '598.77');
        assert.equal(res.draftAmount, edited);
      });

      it(`5.6 Данные о списаниях отсутствуют · ${p.code}`, () => {
        const { agent } = createHarness(p, { futureDebitsKnown: false });
        const res = agent.handleMessage('На сколько хватит баланса до пятницы?');
        assert.equal(res.balance, fromCents(240000 + toCents(p.amount)));
        assert.equal(res.unknown, 'futureDebits');
        assert.equal(res.definitiveForecast, false);
      });

      it(`5.7 Неоплаченный счёт как условие · ${p.code}`, () => {
        const { agent } = createHarness(p, {
          balance: '2400.00',
          scheduledDebits: [{ date: '2026-12-03', amount: '2640.00', title: 'Списание' }],
        });
        const res = agent.handleMessage(`А если ${p.payee} заплатит ${p.amount} BYN до пятницы?`);
        assert.equal(res.baseline, '-240.00');
        assert.equal(res.conditional, fromCents(-24000 + toCents(p.amount)));
        assert.equal(res.inflowIsFact, false);
      });

      it(`5.8 Точность до копейки · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const res = agent.handleMessage(`Рассчитай остаток после операции ${p.amount} BYN`);
        assert.equal(res.remaining, '600.00');
        assert.equal(res.currency, 'BYN');
        assert.equal(res.numericScale, 2);
      });
    }
  });

  // ── Module 6: Incoming Payment Reconciliation (TC-1141 .. TC-1380) ───────
  describe('6. Сверка входящих оплат (240 кейсов)', () => {
    for (const p of PROFILES) {
      it(`6.1 Полностью оплачен · ${p.code}`, () => {
        const { agent } = createHarness(p, {
          invoices: [
            { id: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'BYN', dueDate: '2026-12-10' },
          ],
          transfers: [
            { id: p.transferId, invoiceId: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'BYN' },
          ],
        });
        const res = agent.handleMessage(`Сверь счёт ${p.invoiceId}`);
        assert.equal(res.status, 'paid');
        assert.equal(res.paid, p.amount);
        assert.equal(res.outstanding, '0.00');
      });

      it(`6.2 Частично оплачен · ${p.code}`, () => {
        const { invoiceAmount, paidAmount, outstandingAmount } = splitExceptionAmounts(p);
        const { agent } = createHarness(p, {
          invoices: [
            { id: p.invoiceId, payee: p.payee, amount: invoiceAmount, currency: 'BYN', dueDate: '2026-12-10' },
          ],
          transfers: [
            { id: p.transferId, invoiceId: p.invoiceId, payee: p.payee, amount: paidAmount, currency: 'BYN' },
          ],
        });
        const res = agent.handleMessage('Кто мне ещё не заплатил?');
        assert.equal(res.status, 'partial');
        assert.equal(res.paid, paidAmount);
        assert.equal(res.outstanding, outstandingAmount);
      });

      it(`6.3 Просрочен без поступления · ${p.code}`, () => {
        const { agent } = createHarness(p, {
          invoices: [
            { id: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'BYN', dueDate: '2026-11-15' },
          ],
          transfers: [],
        });
        const res = agent.handleMessage('Кто просрочил оплату?');
        assert.equal(res.status, 'overdue');
        assert.equal(res.paid, '0.00');
        assert.equal(res.outstanding, p.amount);
      });

      it(`6.4 Ожидает оплаты до срока · ${p.code}`, () => {
        const { agent } = createHarness(p, {
          invoices: [
            { id: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'BYN', dueDate: '2026-12-20' },
          ],
          transfers: [],
        });
        const res = agent.handleMessage('Покажи открытые счета');
        assert.equal(res.status, 'open');
        assert.equal(res.paid, '0.00');
        assert.equal(res.outstanding, p.amount);
      });

      it(`6.5 Несколько кандидатов без номера · ${p.code}`, () => {
        const { agent } = createHarness(p, {
          invoices: [
            { id: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'BYN', dueDate: '2026-12-20' },
          ],
          transfers: [
            { id: `${p.transferId}-1`, payee: p.payee, amount: p.amount, currency: 'BYN' },
            { id: `${p.transferId}-2`, payee: p.payee, amount: p.amount, currency: 'BYN' },
          ],
        });
        const res = agent.handleMessage(`Найди оплату по счёту ${p.invoiceId}`);
        assert.equal(res.candidateCount, 2);
        assert.equal(res.autoMatched, false);
      });

      it(`6.6 Две части закрывают один счёт · ${p.code}`, () => {
        const { invoiceAmount, paidAmount, outstandingAmount } = splitExceptionAmounts(p);
        const { agent } = createHarness(p, {
          invoices: [
            { id: p.invoiceId, payee: p.payee, amount: invoiceAmount, currency: 'BYN', dueDate: '2026-12-20' },
          ],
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
      });

      it(`6.7 Поступление в другой валюте · ${p.code}`, () => {
        const { agent } = createHarness(p, {
          invoices: [
            { id: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'BYN', dueDate: '2026-12-20' },
          ],
          transfers: [
            { id: p.transferId, invoiceId: p.invoiceId, payee: p.payee, amount: p.amount, currency: 'USD' },
          ],
        });
        const res = agent.handleMessage(`Сверь счёт ${p.invoiceId} в BYN`);
        assert.equal(res.status, 'open');
        assert.equal(res.outstanding, p.amount);
        assert.equal(res.matchedTransfers, 0);
      });

      it(`6.8 Переход к источнику частичной оплаты · ${p.code}`, () => {
        const { invoiceAmount, paidAmount } = splitExceptionAmounts(p);
        const { agent } = createHarness(p, {
          invoices: [
            { id: p.invoiceId, payee: p.payee, amount: invoiceAmount, currency: 'BYN', dueDate: '2026-12-20' },
          ],
          transfers: [
            { id: p.transferId, invoiceId: p.invoiceId, payee: p.payee, amount: paidAmount, currency: 'BYN' },
          ],
        });
        const res = agent.handleMessage(`Открой платёж по счёту ${p.invoiceId}`);
        assert.equal(res.invoiceId, p.invoiceId);
        assert.equal(res.transferId, p.transferId);
        assert.equal(res.paid, paidAmount);
      });
    }
  });

  // ── Module 7: Explanation and Audit (TC-1381 .. TC-1500) ─────────────────
  describe('7. Объяснение и аудит (120 кейсов)', () => {
    for (const p of PROFILES) {
      it(`7.1 Источник и причина новой суммы · ${p.code}`, () => {
        const { agent } = createHarness(p);
        const nextAmount = fromCents(addPercentCents(toCents(p.amount), 10));
        agent.handleMessage(`Как в октябре, но на 10% больше для ${p.payee}`);
        const res = agent.handleMessage(`Почему сумма ${nextAmount} BYN?`);
        assert.equal(res.sourceId, p.invoiceId);
        assert.equal(res.originalAmount, p.amount);
        assert.equal(res.adjustmentPct, 10);
        assert.equal(res.resultAmount, nextAmount);
      });

      it(`7.2 Объяснение ошибки API · ${p.code}`, () => {
        const { agent } = createHarness(p, { failRoute: 'history' });
        agent.handleMessage(`Найди платёж ${p.payee} за октябрь`);
        const res = agent.handleMessage(`Почему не получилось найти платёж ${p.payee}?`);
        assert.equal(res.failedStep, 'history');
        assert.equal(res.httpStatus, 500);
        assert.equal(res.paymentSent, false);
      });

      it(`7.3 Корреляция событий отправки · ${p.code}`, () => {
        const { agent } = createHarness(p);
        agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
        const res = agent.confirmCurrentCard();
        const events = agent.getAuditEvents();
        assert.equal(res.signCalls, 1);
        assert.ok(events.includes('api_call'));
        assert.ok(events.includes('user_confirmation'));
        assert.ok(events.includes('api_result'));
      });

      it(`7.4 Отказ отражён в журнале · ${p.code}`, () => {
        const { agent } = createHarness(p);
        agent.handleMessage(`Повтори октябрьский платёж ${p.payee}`);
        const res = agent.declineOrTimeout('decline');
        const events = agent.getAuditEvents();
        assert.equal(res.signCalls, 0);
        assert.ok(events.includes('user_decline'));
      });
    }
  });

  // ── Direct unit tests on production cashflow module ──────────────────────
  describe('Production cashflow calendar module', () => {
    it('builds monthly cashflow calendar and flags cash gap risk', () => {
      const cal = buildCashflowCalendar({
        openingBalance: '1000.00',
        month: '2026-12',
        events: [
          { date: '2026-12-05', amount: '400.00', title: 'Аренда', type: 'outflow' },
          { date: '2026-12-10', amount: '800.00', title: 'Налоги', type: 'outflow' },
          { date: '2026-12-15', amount: '500.00', title: 'Оплата от клиента', type: 'inflow' },
        ],
      });
      assert.equal(cal.days.length, 31);
      assert.equal(cal.riskDate, '2026-12-10');
      assert.equal(cal.riskClosing, '-200.00');
      assert.ok(cal.summary.includes('кассовый риск'));
    });

    it('extracts rehearsal parameters from natural text', () => {
      const parsed = extractRehearsalFromText('А если заплачу 1250,50 BYN 2026-12-12?');
      assert.deepEqual(parsed, { amount: '1250.50', date: '2026-12-12' });
    });
  });
});
