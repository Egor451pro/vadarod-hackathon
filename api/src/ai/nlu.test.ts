import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectIntent,
  extractAmount,
  extractCounterpartyHint,
  extractDateRange,
  extractPaymentParams,
  extractPercentAdjustment,
  isVagueContinuation,
  lastBankingUserIntent,
  matchesCounterparty,
  resolveFollowupIntent,
} from './nlu.js';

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
  assert.deepEqual(extractDateRange('Операции с 15 ноября 2026'), { from: '2026-11-15', label: 'с 2026-11-15' });
  assert.deepEqual(extractDateRange('Расходы по 20.11.2026'), { to: '2026-11-20', label: 'по 2026-11-20' });
  assert.deepEqual(extractDateRange('Операции до 2026-11-20'), { to: '2026-11-20', label: 'по 2026-11-20' });
  assert.deepEqual(extractDateRange('Найди операции с 1 по 14 ноября 2026 года'), {
    from: '2026-11-01', to: '2026-11-14', label: '2026-11-01 — 2026-11-14',
  });
  assert.deepEqual(extractDateRange('Расходы с 28 октября по 3 ноября 2026'), {
    from: '2026-10-28', to: '2026-11-03', label: '2026-10-28 — 2026-11-03',
  });
  assert.deepEqual(extractDateRange('Покажи все операции с первого по 14 ноября 2021 года.'), {
    from: '2021-11-01', to: '2021-11-14', label: '2021-11-01 — 2021-11-14',
  });
  assert.deepEqual(extractDateRange('Покажи все операции с 1-го по 14 ноября 2026 года'), {
    from: '2026-11-01', to: '2026-11-14', label: '2026-11-01 — 2026-11-14',
  });
  assert.equal(extractCounterpartyHint('Покажи все операции с первого по 14 ноября 2021 года.'), undefined);
  assert.equal(extractCounterpartyHint('Покажи все операции с 1-го по 14 ноября 2026 года'), undefined);
});

test('reads common spoken amounts as complete BYN values', () => {
  const cases = [
    ['Переведи тысячу рублей ООО Ромашка.', 1000],
    ['Переведи тысячу двести ООО Ромашка.', 1200],
    ['Переведи две тысячи триста сорок пять рублей ООО Ромашка.', 2345],
    ['Переведи ООО Ромашка 5 тысяч BYN.', 5000],
    ['Переведи пятьдесят рублей ООО Ромашка.', 50],
    ['Переведи минус тысячу рублей ООО Ромашка.', -1000],
    ['Переведи тысяч рублей ООО Ромашка.', null],
    ['Переведи два миллиона три тысячи рублей ООО Ромашка.', null],
    ['Переведи две тысячи долларов ООО Ромашка.', null],
    ['Переведи косарь ООО Альфа', 1000],
    ['Переведи два косаря ООО Астра', 2000],
    ['Переведи пятихатку ООО Бета', 500],
    ['Переведи 1к ООО Гамма', 1000],
  ] as const;
  for (const [command, amount] of cases) {
    const parsed = extractPaymentParams(command);
    assert.equal(parsed.amount, amount, command);
    assert.ok(parsed.recipientHint, command);
  }
});

test('jury quick prompts map to forecast, repeat, and cashflow', () => {
  assert.equal(detectIntent('Прогноз баланса на 14 дней'), 'forecast');
  assert.equal(detectIntent('Как в прошлый раз, но +10%'), 'repeat_payment');
  assert.equal(detectIntent('Где мои деньги?'), 'where_money');
  assert.equal(detectIntent('Куда ушли деньги по платежам'), 'where_money');
  assert.equal(detectIntent('а если 500'), 'cashflow');
  assert.equal(detectIntent('а если 500?'), 'cashflow');
  assert.equal(detectIntent('Покажи календарь кэша'), 'cashflow');
  assert.equal(detectIntent('Сколько денег на счёте'), 'balance');
  assert.equal(extractPercentAdjustment('Как в прошлый раз, но +10%'), 10);
  assert.equal(extractPercentAdjustment('на 15% меньше'), -15);
  assert.equal(extractPercentAdjustment('Повтори последний платёж'), null);
  assert.equal(extractCounterpartyHint('Как в прошлый раз, но +10%'), undefined);
});

test('routes questions about how long money lasts to runway before balance and expenses', () => {
  for (const question of [
    'На сколько мне ватит моих денег?',
    'Объясни, на сколько хватит текущего остатка',
    'На сколько дней хватит денег при таких расходах?',
    'Через сколько закончатся деньги?',
    'Хватит ли денег на две недели?',
    'Хватит ли средств до конца месяца?',
  ]) assert.equal(detectIntent(question), 'runway', question);
  assert.equal(detectIntent('Сколько денег сейчас на счетах?'), 'balance');
  assert.equal(detectIntent('Покажи прогноз баланса на 14 дней'), 'forecast');
});

test('separates spending, hypothetical payments, general questions and instructions', () => {
  for (const [query, intent] of [
    ['Сколько денег я потратил за неделю?', 'expenses'],
    ['А если я переведу 500?', 'cashflow'],
    ['Почему снова?', 'explain'],
    ['Повтори объяснение', 'explain'],
    ['Не переводи 500 ООО Альфа', 'clarify'],
    ['Можно ли оплатить услуги?', 'clarify'],
    ['Покажи погоду', 'clarify'],
    ['Покажи мои переводы', 'search_ops'],
    ['Повтори последний платёж', 'repeat_payment'],
  ]) assert.equal(detectIntent(query!), intent, query);
});

test('remembers last banking intent and resolves short follow-ups', () => {
  const history = [
    { role: 'user' as const, text: 'сколько у меня денег' },
    { role: 'assistant' as const, text: 'Остаток 44780 BYN' },
  ];
  assert.equal(lastBankingUserIntent(history), 'balance');
  assert.equal(detectIntent('а теперь'), 'clarify');
  assert.equal(resolveFollowupIntent('а теперь', history), null);
  assert.equal(isVagueContinuation('а теперь'), true);
  assert.equal(detectIntent('а теперь расходы'), 'expenses');
  assert.equal(resolveFollowupIntent('а теперь расходы', history), null);
  assert.equal(detectIntent('а календарь'), 'cashflow');
  assert.equal(isVagueContinuation('Покажи баланс'), false);
  assert.equal(isVagueContinuation('дальше'), true);
});
