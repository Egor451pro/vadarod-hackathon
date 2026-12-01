/**
 * Demo AI provider — fully rule-based, no external API calls.
 * Implements all intents required for the hackathon MVP.
 */
import { randomUUID } from 'node:crypto';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { accounts, counterparties, documents, scheduledInflows, scheduledPayments } from '../db/schema.js';
import type { AiContext, AiProvider, AiResponse } from './interface.js';
import type { AgentUiBlock } from '@vadarod/shared';
import { buildCashflowCalendar, extractRehearsalFromText } from '../modules/agent/cashflow.js';
import { withNextDocumentId } from '../modules/bank/sign.js';

export type Intent =
  | 'balance'
  | 'search_ops'
  | 'expenses'
  | 'repeat_payment'
  | 'forecast'
  | 'cashflow'
  | 'explain'
  | 'clarify';

function detectIntent(text: string): Intent {
  const t = text.toLowerCase();
  if (/баланс|остаток|сколько.*(на счет|на счёт|денег|средств)/.test(t)) return 'balance';
  if (/повтор|оплати как|снова|повторить|ещё раз|еще раз/.test(t)) return 'repeat_payment';
  if (/календар|репетиц|что будет если|если заплачу|cashflow|кэш|кеш/.test(t)) return 'cashflow';
  if (/прогноз|план.*платеж|предстоит|кассов|разрыв/.test(t)) return 'forecast';
  if (/почему|объясни|как так|откуда|источник/.test(t)) return 'explain';
  if (/расход|трат|по контрагент|диаграмм|статистик/.test(t)) return 'expenses';
  if (
    /найти|найди|покажи|операц|платеж|платёж|перевод|список|история/.test(t)
  )
    return 'search_ops';
  return 'clarify';
}

function extractCounterpartyHint(text: string): string | undefined {
  // Try to find a company name after "от", "в", "для", "контрагент", "на"
  const m = text.match(/(?:контрагент|компани[яи]|от|для|в)\s+([А-Яа-яЁёA-Za-z\s]+)/u);
  return m?.[1]?.trim().split(/\s+/).slice(0, 3).join(' ');
}

function withWhyButton(blocks: AgentUiBlock[]): AgentUiBlock[] {
  return [
    ...blocks,
    {
      type: 'actions',
      title: 'Объяснение',
      buttons: [
        {
          id: 'explain',
          label: 'Почему?',
          style: 'secondary',
          action: { type: 'ui', name: 'explain' },
        },
      ],
    },
  ];
}

export class DemoAiProvider implements AiProvider {
  async proactiveOpen(ctx: AiContext): Promise<AiResponse> {
    const steps: string[] = ['Проактивный осмотр сессии'];

    const accs = await db.select().from(accounts).where(eq(accounts.clientId, ctx.clientId));
    const seen = new Set<string>();
    const unique = accs.filter((a) => {
      if (seen.has(a.iban)) return false;
      seen.add(a.iban);
      return true;
    });
    const balance = unique.reduce((s, a) => s + parseFloat(a.balance), 0);

    const [scheduled, cps] = await Promise.all([
      db.select().from(scheduledPayments).where(eq(scheduledPayments.clientId, ctx.clientId)),
      db.select().from(counterparties).where(eq(counterparties.clientId, ctx.clientId)),
    ]);

    const totalPlanned = scheduled.reduce((s, p) => s + parseFloat(p.amount), 0);
    const projected = balance - totalPlanned;
    const upcoming = [...scheduled].sort((a, b) => a.date.localeCompare(b.date))[0];
    const largeUpcoming = scheduled
      .filter((p) => parseFloat(p.amount) >= 5000)
      .sort((a, b) => a.date.localeCompare(b.date))[0];

    const nameCounts = new Map<string, number>();
    for (const cp of cps) {
      const key = cp.name.toLowerCase();
      nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }
    const dupName = [...nameCounts.entries()].find(([, count]) => count > 1)?.[0];

    let severity: 'info' | 'warning' | 'critical' = 'info';
    let title = 'На связи ассистент';
    let body =
      'Я уже посмотрел остатки и ближайшие планы по этому клиенту. Могу показать расходы, календарь кэша или подготовить повтор платежа — выберите действие ниже или скажите голосом.';
    const tags: string[] = [];

    if (projected < 0 || balance <= 0) {
      severity = 'critical';
      title = 'Риск остатка';
      body =
        `После всех плановых платежей прогнозный остаток ${projected.toFixed(2)} BYN при текущем балансе ${balance.toFixed(2)} BYN. ` +
        'Есть риск кассового разрыва — откройте календарь кэша или скорректируйте ближайшие списания.';
      tags.push('кассовый риск');
      steps.push('Детект: низкий/отрицательный прогнозный остаток');
    } else if (largeUpcoming) {
      severity = 'warning';
      title = 'Крупный ближайший платёж';
      body =
        `На ${largeUpcoming.date} запланирован платёж ${largeUpcoming.amount} BYN контрагенту «${largeUpcoming.counterpartyName}». ` +
        'Проверьте, хватит ли остатка, или откройте календарь кэша для репетиции.';
      tags.push('scheduled');
      steps.push('Детект: крупный scheduled payment');
    } else if (dupName) {
      severity = 'warning';
      title = 'Дубли контрагента в справочнике';
      body =
        `В справочнике «${dupName}» встречается несколько раз с разными реквизитами. ` +
        'При повторе платежа я попрошу выбрать точный счёт получателя, чтобы не отправить деньги не туда.';
      tags.push('справочник');
      steps.push('Детект: дубли CP');
    } else if (upcoming) {
      severity = 'info';
      title = 'Ближайший плановый платёж';
      body =
        `Ближайший план: ${upcoming.date}, ${upcoming.amount} BYN → «${upcoming.counterpartyName}». ` +
        'Могу показать календарь кэша или подготовить повтор похожего платежа.';
      tags.push('план');
      steps.push('Детект: ближайший scheduled payment');
    } else {
      steps.push('Явных рисков нет — общий greeting');
    }

    const blocks: AgentUiBlock[] = [
      {
        type: 'insight',
        title,
        severity,
        body,
        tags,
      },
      {
        type: 'actions',
        title: 'Быстрые действия',
        buttons: [
          {
            id: 'message:Покажи календарь кэша',
            label: 'Показать календарь',
            style: 'primary',
            action: { type: 'message', text: 'Покажи календарь кэша' },
          },
          {
            id: 'message:Найди платежи',
            label: 'Найти платёж',
            style: 'secondary',
            action: { type: 'message', text: 'Покажи все операции' },
          },
          {
            id: 'message:Покажи расходы',
            label: 'Расходы',
            style: 'secondary',
            action: { type: 'message', text: 'Покажи расходы' },
          },
        ],
      },
    ];

    return {
      text: body,
      blocks: severity === 'warning' || severity === 'critical' ? withWhyButton(blocks) : blocks,
      intent: 'proactive',
      explainSteps: steps,
    };
  }

  async respond(ctx: AiContext, userMessage: string, requestedIntent?: Intent): Promise<AiResponse> {
    const intent = requestedIntent ?? detectIntent(userMessage);
    const steps: string[] = [];

    try {
      const selection = /^recipient:(\d+):/.exec(ctx.pendingAction ?? '');
      const account = /^(?:выбираю сч[её]т\s+)?([a-z]{2}(?:\s*[a-z0-9]){26})[.!]?$/iu.exec(userMessage.trim())?.[1]
        ?.replace(/\s/g, '').toUpperCase();
      if (selection && account) {
        return await this.handleRepeatPayment(ctx, userMessage, steps, {
          sourceId: Number(selection[1]),
          account,
        });
      }
      switch (intent) {
        case 'balance':
          return await this.handleBalance(ctx, steps);
        case 'search_ops':
          return await this.handleSearchOps(ctx, userMessage, steps);
        case 'expenses':
          return await this.handleExpenses(ctx, steps);
        case 'repeat_payment': {
          const operation = /^повтори плат[её]ж по операции №(\d+)$/iu.exec(userMessage.trim());
          return await this.handleRepeatPayment(ctx, userMessage, steps,
            operation ? { sourceId: Number(operation[1]) } : undefined,
          );
        }
        case 'forecast':
          return await this.handleForecast(ctx, steps);
        case 'cashflow':
          return await this.handleCashflow(ctx, userMessage, steps);
        case 'explain':
          return await this.handleExplain(ctx, steps);
        default:
          return this.handleClarify(userMessage, steps);
      }
    } catch {
      steps.push('Не удалось получить данные для ответа');
      return {
        text: 'Не удалось обработать запрос из‑за ошибки на стороне сервиса. Уточните формулировку или выберите действие ниже — баланс и список операций обычно помогают продолжить.',
        blocks: [
          {
            type: 'actions',
            title: 'Что дальше?',
            buttons: [
              {
                id: 'message:Покажи все операции',
                label: 'Показать все операции',
                style: 'primary',
                action: { type: 'message', text: 'Покажи все операции' },
              },
              {
                id: 'message:Покажи баланс',
                label: 'Баланс',
                style: 'secondary',
                action: { type: 'message', text: 'Покажи баланс' },
              },
            ],
          },
        ],
        explainSteps: steps,
      };
    }
  }

  private async handleBalance(ctx: AiContext, steps: string[]): Promise<AiResponse> {
    steps.push(`Запрос баланса счетов клиента ${ctx.clientId}`);
    const accs = await db
      .select()
      .from(accounts)
      .where(eq(accounts.clientId, ctx.clientId));

    if (!accs.length) {
      return {
        text: 'По этому клиенту счета в демо-банке не найдены. Проверьте активную организацию в переключателе или запросите операции позже.',
        blocks: [{ type: 'text', text: 'Счета не найдены в mock API.' }],
        explainSteps: steps,
      };
    }

    // Deduplicate by IBAN (keep only client's own rows)
    const seen = new Set<string>();
    const unique = accs.filter((a) => {
      if (seen.has(a.iban)) return false;
      seen.add(a.iban);
      return true;
    });

    steps.push(`Найдено счетов: ${unique.length}`);
    const total = unique.reduce((s, a) => s + parseFloat(a.balance), 0);

    const block: AgentUiBlock = {
      type: 'balance',
      accounts: unique.map((a) => ({
        accountNumber: a.iban,
        clientId: a.clientId,
        currency: { code: a.currencyCode, alphaCode: a.currencyAlpha },
        balance: a.balance,
      })),
    };

    const chart: AgentUiBlock = {
      type: 'chart',
      title: 'Структура остатков',
      kind: 'bar',
      unit: 'BYN',
      series: unique.map((a) => ({
        label: a.iban.slice(-4),
        value: parseFloat(a.balance) || 0,
      })),
    };

    return {
      text:
        `Сейчас суммарный остаток ${total.toFixed(2)} BYN по ${unique.length} счёт(ам). ` +
        'Ниже карточки счетов и мини-диаграмма структуры остатков. Могу дальше разобрать расходы или подготовить повтор платежа.',
      blocks: [block, chart],
      intent: 'balance',
      explainSteps: steps,
    };
  }

  private async handleSearchOps(
    ctx: AiContext,
    userMessage: string,
    steps: string[],
  ): Promise<AiResponse> {
    steps.push('Поиск операций по фильтрам');
    const hint = extractCounterpartyHint(userMessage);
    if (hint) steps.push(`Контрагент из запроса: «${hint}»`);

    const rows = await db
      .select()
      .from(documents)
      .where(and(eq(documents.clientId, ctx.clientId), eq(documents.statusId, 17041)))
      .orderBy(desc(documents.id))
      .limit(10);

    if (hint) {
      const cps = await db
        .select()
        .from(counterparties)
        .where(eq(counterparties.clientId, ctx.clientId));
      const cpMatches = cps.filter((c) => c.name.toLowerCase().includes(hint.toLowerCase()));
      if (cpMatches.length > 1) {
        steps.push(`Неоднозначный контрагент «${hint}»: ${cpMatches.length} записей`);
        return {
          text: `Контрагент «${hint}» неоднозначен. Уточните название или счёт.`,
          blocks: [
            {
              type: 'counterparties',
              items: cpMatches.map((c) => ({
                counterparty_id: c.id,
                name: c.name,
                unp: c.unp,
                account: c.account,
                bank: c.bank,
                bic: c.bic,
              })),
            },
            {
              type: 'actions',
              title: 'Уточнение',
              buttons: [
                {
                  id: 'message:Покажи все операции',
                  label: 'Показать все',
                  style: 'secondary',
                  action: { type: 'message', text: 'Покажи все операции' },
                },
                {
                  id: 'message:Расходы',
                  label: 'Расходы по контрагентам',
                  style: 'primary',
                  action: { type: 'message', text: 'Покажи расходы' },
                },
              ],
            },
          ],
          intent: 'search_ops',
          explainSteps: steps,
        };
      }
    }

    let result = rows;
    if (hint) {
      result = rows.filter((d) => {
        const attrs = d.attributes as Array<{ enumName: string; value: string }>;
        const cntr = attrs.find((a) => a.enumName === 'COMMON_COLUMNS_CONTRAGENT')?.value ?? '';
        return cntr.toLowerCase().includes(hint.toLowerCase());
      });
      if (!result.length) {
        steps.push(`По контрагенту «${hint}» операций нет`);
        return {
          text:
            `По контрагенту «${hint}» исполненных операций не нашлось. ` +
            'Можно расширить поиск без фильтра или проверить баланс — иногда платежи ещё в статусе черновика.',
          blocks: [
            { type: 'text', text: 'Пустой результат. Выберите следующий шаг.' },
            {
              type: 'actions',
              buttons: [
                {
                  id: 'message:Покажи все операции',
                  label: 'Показать все',
                  style: 'primary',
                  action: { type: 'message', text: 'Покажи все операции' },
                },
                {
                  id: 'message:Покажи баланс',
                  label: 'Баланс',
                  style: 'secondary',
                  action: { type: 'message', text: 'Покажи баланс' },
                },
              ],
            },
          ],
          intent: 'search_ops',
          explainSteps: steps,
        };
      }
    }

    if (!result.length) {
      return {
        text:
          'Исполненных операций по выбранным фильтрам пока нет. ' +
          'Можно снять фильтр и показать все платежи или сразу проверить баланс.',
        blocks: [
          { type: 'text', text: 'Пустая выборка исполненных платежей.' },
          {
            type: 'actions',
            buttons: [
              {
                id: 'message:Покажи баланс',
                label: 'Показать баланс',
                style: 'primary',
                action: { type: 'message', text: 'Покажи баланс' },
              },
            ],
          },
        ],
        intent: 'search_ops',
        explainSteps: steps,
      };
    }

    steps.push(`Найдено операций: ${result.length}`);

    const items = result.map((d) => {
      const attrs = d.attributes as Array<{ enumName: string; value: string }>;
      const get = (k: string) => attrs.find((a) => a.enumName === k)?.value;
      return {
        id: d.id,
        date: get('COMMON_COLUMNS_DOC_DATE'),
        amount: get('COMMON_COLUMNS_AMOUNT'),
        counterparty: get('COMMON_COLUMNS_CONTRAGENT'),
        purpose: get('PAYMENT_PURPOSE'),
        source: 'bank.mock/documents',
      };
    });

    const byCp = new Map<string, number>();
    for (const item of items) {
      const key = item.counterparty || 'Прочее';
      byCp.set(key, (byCp.get(key) ?? 0) + (parseFloat(item.amount ?? '0') || 0));
    }
    const chartSeries = [...byCp.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([label, value]) => ({ label: label.slice(0, 18), value }));

    const blocks: AgentUiBlock[] = [
      { type: 'operations', title: 'Последние операции', items },
    ];
    if (chartSeries.length) {
      blocks.push({
        type: 'chart',
        title: 'Суммы по контрагентам',
        kind: 'bar',
        unit: 'BYN',
        series: chartSeries,
      });
    }
    const repeatRequest = `Повтори платёж по операции №${result[0]!.id}`;
    blocks.push({
      type: 'actions',
      buttons: [
        {
          id: 'message:Покажи расходы',
          label: 'Разрез расходов',
          style: 'secondary',
          action: { type: 'message', text: 'Покажи расходы' },
        },
        {
          id: `message:${repeatRequest}`,
          label: 'Повторить последний',
          style: 'primary',
          action: { type: 'message', text: repeatRequest },
        },
      ],
    });

    return {
      text:
        `Нашёл ${items.length} исполненных операций` +
        (hint ? ` по фильтру «${hint}»` : '') +
        '. Ниже список и при необходимости мини-график сумм — можно сразу повторить последний платёж или открыть разрез расходов.',
      blocks,
      intent: 'search_ops',
      explainSteps: steps,
    };
  }

  private async handleExpenses(ctx: AiContext, steps: string[]): Promise<AiResponse> {
    steps.push('Агрегация расходов PAYDOCBY');
    const rows = await db
      .select()
      .from(documents)
      .where(and(eq(documents.clientId, ctx.clientId), eq(documents.statusId, 17041)))
      .orderBy(desc(documents.id))
      .limit(40);

    if (!rows.length) {
      return {
        text:
          'Для анализа расходов пока нет исполненных платежей. ' +
          'Сначала проверьте баланс или дождитесь появления операций в демо-истории.',
        blocks: [
          {
            type: 'actions',
            buttons: [
              {
                id: 'message:Покажи баланс',
                label: 'Баланс',
                style: 'primary',
                action: { type: 'message', text: 'Покажи баланс' },
              },
            ],
          },
        ],
        intent: 'expenses',
        explainSteps: steps,
      };
    }

    const items = rows.map((d) => {
      const attrs = d.attributes as Array<{ enumName: string; value: string }>;
      const get = (k: string) => attrs.find((a) => a.enumName === k)?.value;
      return {
        id: d.id,
        date: get('COMMON_COLUMNS_DOC_DATE'),
        amount: get('COMMON_COLUMNS_AMOUNT'),
        counterparty: get('COMMON_COLUMNS_CONTRAGENT'),
        purpose: get('PAYMENT_PURPOSE'),
        source: 'bank.mock/documents',
      };
    });

    const byCp = new Map<string, number>();
    const byDay = new Map<string, number>();
    for (const item of items) {
      const cp = item.counterparty || 'Прочее';
      byCp.set(cp, (byCp.get(cp) ?? 0) + (parseFloat(item.amount ?? '0') || 0));
      const day = (item.date || '??').slice(0, 5);
      byDay.set(day, (byDay.get(day) ?? 0) + (parseFloat(item.amount ?? '0') || 0));
    }

    const cpSeries = [...byCp.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([label, value]) => ({ label: label.slice(0, 16), value }));
    const daySeries = [...byDay.entries()]
      .slice(0, 8)
      .map(([label, value]) => ({ label, value }));

    steps.push(`Контрагентов: ${byCp.size}, дней в выборке: ${byDay.size}`);

    return {
      text:
        `Разобрал расходы по ${items.length} операциям: сверху — топ контрагентов и динамика по дням, ниже — сами платежи. ` +
        'Отсюда удобно повторить последний платёж или перейти к прогнозу остатка.',
      blocks: withWhyButton([
        {
          type: 'chart',
          title: 'Расходы по контрагентам',
          kind: 'bar',
          unit: 'BYN',
          series: cpSeries,
        },
        {
          type: 'chart',
          title: 'Расходы по дням',
          kind: 'line',
          unit: 'BYN',
          series: daySeries,
        },
        { type: 'operations', title: 'Операции в выборке', items: items.slice(0, 8) },
        {
          type: 'actions',
          buttons: [
            {
              id: 'message:Повтори последний платёж',
              label: 'Повторить платёж',
              style: 'primary',
              action: { type: 'message', text: 'Повтори последний платёж' },
            },
            {
              id: 'message:Сделай прогноз',
              label: 'Прогноз',
              style: 'secondary',
              action: { type: 'message', text: 'Сделай прогноз' },
            },
          ],
        },
      ]),
      intent: 'expenses',
      explainSteps: steps,
    };
  }

  private async handleRepeatPayment(
    ctx: AiContext,
    userMessage: string,
    steps: string[],
    selection?: { sourceId: number; account?: string },
  ): Promise<AiResponse> {
    steps.push('Поиск последнего платежа для повтора');
    const hint = extractCounterpartyHint(userMessage);

    const rows = await db
      .select()
      .from(documents)
      .where(and(
        eq(documents.clientId, ctx.clientId),
        eq(documents.statusId, 17041),
        selection ? eq(documents.id, selection.sourceId) : undefined,
      ))
      .orderBy(desc(documents.id))
      .limit(20);

    let source: (typeof rows)[number] | undefined = rows[0];
    if (hint && !selection) {
      const matched = rows.find((d) => {
        const attrs = d.attributes as Array<{ enumName: string; value: string }>;
        const cntr = attrs.find((a) => a.enumName === 'COMMON_COLUMNS_CONTRAGENT')?.value ?? '';
        return cntr.toLowerCase().includes(hint.toLowerCase());
      });
      source = matched;
      if (matched) steps.push(`Найден платёж по контрагенту «${hint}»: doc #${matched.id}`);
    }

    if (!source) {
      return {
        text: hint
          ? `Не нашёл платежей контрагенту «${hint}» для повтора. Уточните имя или сначала попросите список операций — оттуда можно повторить конкретный платёж.`
          : 'Не нашёл предыдущих исполненных платежей для повтора. Попросите список операций или расходы, затем выберите платёж для повтора.',
        blocks: [{ type: 'text', text: 'Проверьте название контрагента или запросите список операций.' }],
        explainSteps: steps,
      };
    }

    const attrs = source.attributes as Array<{ enumName: string; value: string }>;
    const recipientFields: Record<string, string> = {};
    const get = (k: string) => recipientFields[k] ?? attrs.find((a) => a.enumName === k)?.value ?? '';

    // Ambiguous counterparty directory check (e.g. duplicated CP-007)
    const cpName = get('COMMON_COLUMNS_CONTRAGENT');
    if (cpName) {
      const cps = await db
        .select()
        .from(counterparties)
        .where(and(eq(counterparties.clientId, ctx.clientId)));
      const matches = cps.filter((c) => c.name.toLowerCase().includes(cpName.toLowerCase()));
      if (selection?.account) {
        const recipient = matches.find((item) => item.account === selection.account);
        if (!recipient) {
          return {
            text:
              'Этот счёт не входит в список получателя из справочника. ' +
              'Выберите один из предложенных счетов ниже — так мы не отправим платёж на чужие реквизиты.',
            blocks: [],
            explainSteps: steps,
          };
        }
        Object.assign(recipientFields, {
          COMMON_COLUMNS_CONTRAGENT: recipient.name,
          COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER: recipient.unp,
          COMMON_COLUMNS_CONTRAGENT_ACCOUNT: recipient.account,
          COMMON_COLUMNS_CONTRAGENT_BANK_BIC: recipient.bic,
          CONTRAGENT_BANK_NAME: recipient.bank,
        });
        steps.push(`Выбран счёт получателя, оканчивающийся на ${recipient.account.slice(-4)}`);
      } else if (matches.length > 1) {
        steps.push(`Неоднозначный контрагент «${cpName}»: ${matches.length} записей в справочнике`);
        const selectionId = `recipient:${source.id}:${randomUUID()}`;
        return {
          text:
            `Контрагент «${cpName}» неоднозначен: в справочнике ${matches.length} набора реквизитов. ` +
            'Выберите точный счёт получателя — после этого подготовлю черновик платежа для подтверждения.',
          blocks: [
            {
              type: 'counterparties',
              selectionId,
              items: matches.map((c) => ({
                counterparty_id: c.id,
                name: c.name,
                unp: c.unp,
                account: c.account,
                bank: c.bank,
                bic: c.bic,
              })),
            },
          ],
          pendingAction: selectionId,
          pendingDocumentId: null,
          explainSteps: steps,
        };
      } else if (matches.length === 1) {
        const recipient = matches[0]!;
        Object.assign(recipientFields, {
          COMMON_COLUMNS_CONTRAGENT: recipient.name,
          COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER: recipient.unp,
          COMMON_COLUMNS_CONTRAGENT_ACCOUNT: recipient.account,
          COMMON_COLUMNS_CONTRAGENT_BANK_BIC: recipient.bic,
          CONTRAGENT_BANK_NAME: recipient.bank,
        });
        steps.push(`Реквизиты получателя взяты из справочника (счёт …${recipient.account.slice(-4)})`);
      } else if (cpName) {
        return {
          text:
            `Контрагент «${cpName}» не найден в справочнике получателей. ` +
            'Уточните имя или сначала откройте список операций — повтор без справочника небезопасен.',
          blocks: [{ type: 'text', text: 'Добавьте контрагента в справочник или выберите другой платёж.' }],
          explainSteps: steps,
          intent: 'repeat_payment',
        };
      }
    }

    // Create real draft document ready for confirm → OTP → sign
    const today = new Date().toLocaleDateString('ru-BY');
    const draftId = await withNextDocumentId(async (id, tx) => {
      const draftAttrs = attrs.map((a) => {
        if (a.enumName === 'COMMON_COLUMNS_DOC_DATE') return { ...a, value: today };
        if (a.enumName === 'COMMON_COLUMNS_DOC_NUMBER') return { ...a, value: `R${id}` };
        if (a.enumName === 'COMMON_COLUMNS_DOC_REFERENCE') return { ...a, value: `DRAFT-${id}` };
        if (a.enumName === 'COMMON_COLUMNS_DATE_RECEIVED' || a.enumName === 'COMMON_COLUMNS_DATE_EXECUTION') {
          return null;
        }
        return a;
      }).filter((a): a is { enumName: string; value: string } => a !== null);

      for (const [enumName, value] of Object.entries(recipientFields)) {
        const field = draftAttrs.find((attr) => attr.enumName === enumName);
        if (field) field.value = value;
        else draftAttrs.push({ enumName, value });
      }

      await tx.insert(documents).values({
        id,
        clientId: ctx.clientId,
        docType: 'PAYDOCBY',
        statusId: 17010,
        statusName: 'Готов к подписанию',
        statusColor: '#F5A623',
        statusIcon: 'Pending',
        attributes: draftAttrs,
        isFavorite: false,
        serviceType: 'MOBILE_CLIENT',
        customerCreatorId: 30700047,
        postClientCreatorId: ctx.clientId,
      });
      return id;
    });
    steps.push(`Создан черновик документа #${draftId} (статус 17010)`);

    const requisites: Record<string, string> = {
      'Документ': String(draftId),
      'Плательщик': `Клиент ${ctx.clientId}`,
      'Счёт плательщика': get('COMMON_COLUMNS_CUSTOMER_ACCOUNT'),
      'Получатель': get('COMMON_COLUMNS_CONTRAGENT'),
      'УНП получателя': get('COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER'),
      'Счёт получателя': get('COMMON_COLUMNS_CONTRAGENT_ACCOUNT'),
      'Банк получателя (BIC)': get('COMMON_COLUMNS_CONTRAGENT_BANK_BIC'),
      'Сумма': `${get('COMMON_COLUMNS_AMOUNT')} BYN`,
      'Назначение платежа': get('PAYMENT_PURPOSE'),
    };

    steps.push(`Платёж-источник: doc #${source.id}, контрагент: ${get('COMMON_COLUMNS_CONTRAGENT')}`);

    const block: AgentUiBlock = {
      type: 'payment_draft',
      documentId: draftId,
      sourceOperation: { id: source.id, date: get('COMMON_COLUMNS_DOC_DATE') || undefined },
      requisites,
      needsConfirmation: true,
    };

    return {
      text:
        'Подготовил черновик повторного платежа по найденной операции. ' +
        'Проверьте сумму и реквизиты на карточке, затем подтвердите кнопкой или скажите «Да» / «Нет». ' +
        'Без явного confirm и OTP деньги не уйдут.',
      blocks: [
        block,
        { type: 'confirm_prompt', message: 'Отправить этот платёж?', pendingAction: `repeat:${source.id}` },
        {
          type: 'actions',
          title: 'Подтверждение',
          buttons: [
            {
              id: 'confirm',
              label: 'Да, отправить',
              style: 'primary',
              action: { type: 'confirm' },
            },
            {
              id: 'cancel',
              label: 'Отмена',
              style: 'danger',
              action: { type: 'cancel' },
            },
          ],
        },
      ],
      pendingAction: `repeat:${source.id}`,
      pendingDocumentId: draftId,
      intent: 'repeat_payment',
      explainSteps: steps,
    };
  }

  private async handleForecast(ctx: AiContext, steps: string[]): Promise<AiResponse> {
    steps.push('Расчёт финансового прогноза');

    const accs = await db
      .select()
      .from(accounts)
      .where(eq(accounts.clientId, ctx.clientId));

    const seen = new Set<string>();
    const unique = accs.filter((a) => {
      if (seen.has(a.iban)) return false;
      seen.add(a.iban);
      return true;
    });

    const currentBalance = unique.reduce((s, a) => s + parseFloat(a.balance), 0);
    steps.push(`Текущий баланс: ${currentBalance.toFixed(2)} BYN`);

    const history = await db
      .select()
      .from(documents)
      .where(and(eq(documents.clientId, ctx.clientId), eq(documents.statusId, 17041)))
      .orderBy(desc(documents.id))
      .limit(30);

    let historyOutflow = 0;
    for (const d of history) {
      const attrs = d.attributes as Array<{ enumName: string; value: string }>;
      const amount = attrs.find((a) => a.enumName === 'COMMON_COLUMNS_AMOUNT')?.value ?? '0';
      historyOutflow += parseFloat(amount) || 0;
    }
    const avgMonthly = history.length ? historyOutflow / Math.max(1, Math.ceil(history.length / 6)) : 0;
    steps.push(`История: ${history.length} платежей, оценка среднего оттока ~${avgMonthly.toFixed(2)} BYN`);

    const scheduled = await db
      .select()
      .from(scheduledPayments)
      .where(eq(scheduledPayments.clientId, ctx.clientId));

    const totalPlanned = scheduled.reduce((s, p) => s + parseFloat(p.amount), 0);
    const projected = currentBalance - totalPlanned;
    steps.push(`Запланированных платежей: ${scheduled.length} на сумму ${totalPlanned.toFixed(2)} BYN`);

    const facts = [
      `Текущий баланс: ${currentBalance.toFixed(2)} BYN`,
      `Исполненных платежей в истории: ${history.length}`,
      `Сумма по истории (выборка): ${historyOutflow.toFixed(2)} BYN`,
      `Запланировано платежей: ${scheduled.length} шт.`,
      `Суммарно к оплате по плану: ${totalPlanned.toFixed(2)} BYN`,
    ];

    const assumptions = [
      'Поступлений в прогнозном периоде не учтено',
      'Курсы валют не изменяются',
      `Средний отток по истории — оценочный показатель (${avgMonthly.toFixed(2)} BYN)`,
    ];

    const rationale =
      projected >= 0
        ? `Прогноз на 30 дней положительный: после всех запланированных платежей останется около ${projected.toFixed(2)} BYN.`
        : `Возможен кассовый разрыв: не хватает примерно ${Math.abs(projected).toFixed(2)} BYN для покрытия плановых платежей.`;

    const block: AgentUiBlock = {
      type: 'forecast',
      horizonDays: 30,
      projectedBalance: projected.toFixed(2),
      rationale,
      facts,
      assumptions,
    };

    return {
      text:
        `${rationale} Учёл текущий баланс, историю исполненных платежей и scheduled payments; поступления в горизонте не закладывал. ` +
        'Ниже факты и допущения — при необходимости откройте календарь кэша для репетиции.',
      blocks: withWhyButton([block]),
      explainSteps: steps,
    };
  }

  private async handleCashflow(
    ctx: AiContext,
    userMessage: string,
    steps: string[],
  ): Promise<AiResponse> {
    steps.push('Построение календаря кэша с репетицией');

    const accs = await db.select().from(accounts).where(eq(accounts.clientId, ctx.clientId));
    const seen = new Set<string>();
    const unique = accs.filter((a) => {
      if (seen.has(a.iban)) return false;
      seen.add(a.iban);
      return true;
    });
    const openingBalance = unique.reduce((s, a) => s + parseFloat(a.balance), 0);
    steps.push(`Стартовый баланс: ${openingBalance.toFixed(2)} BYN`);

    const [outflows, inflows] = await Promise.all([
      db.select().from(scheduledPayments).where(eq(scheduledPayments.clientId, ctx.clientId)),
      db.select().from(scheduledInflows).where(eq(scheduledInflows.clientId, ctx.clientId)),
    ]);

    const events = [
      ...inflows.map((row) => ({
        date: row.date,
        amount: parseFloat(row.amount) || 0,
        title: `${row.counterpartyName}: ${row.purpose}`,
        type: 'inflow' as const,
      })),
      ...outflows.map((row) => ({
        date: row.date,
        amount: parseFloat(row.amount) || 0,
        title: `${row.counterpartyName}: ${row.purpose}`,
        type: 'outflow' as const,
      })),
    ];

    const month =
      outflows[0]?.date.slice(0, 7) ||
      inflows[0]?.date.slice(0, 7) ||
      '2026-12';

    let rehearsal = extractRehearsalFromText(userMessage);
    if (!rehearsal && /репетиц|если заплачу|что будет если/.test(userMessage.toLowerCase())) {
      rehearsal = { amount: 3000, date: `${month}-24`, title: 'Гипотетический платёж' };
    }

    const calendar = buildCashflowCalendar({
      openingBalance,
      month,
      events,
      rehearsal,
    });
    steps.push(
      `Событий: ${events.length}` +
        (rehearsal ? `; репетиция ${rehearsal.amount} BYN на ${rehearsal.date}` : ''),
    );

    const riskText = calendar.riskDate
      ? `${calendar.summary}`
      : 'Риск-день не выделен.';

    return {
      text: rehearsal
        ? `Сделал репетицию платежа на календаре ${month}. ${riskText} Можно сдвинуть сумму или дату контролами ниже и сразу увидеть новый риск-день.`
        : `Собрал календарь кэша на ${month}. ${riskText} Сдвиньте сумму и дату в репетиции, чтобы проверить гипотетический платёж до реальной отправки.`,
      blocks: withWhyButton([
        {
          type: 'calendar_cashflow',
          title: `Календарь кэша · ${month}`,
          month,
          summary: calendar.summary,
          days: calendar.days.filter((day) => day.events.length > 0 || day.risk).length > 0
            ? calendar.days.filter((day) => day.events.length > 0 || day.risk || Number(day.date.slice(-2)) % 5 === 1)
            : calendar.days,
        },
        {
          type: 'rehearsal_controls',
          title: 'Репетиция платежа',
          amount: String(rehearsal?.amount ?? 3000),
          date: rehearsal?.date ?? `${month}-24`,
          hint: 'Измените сумму и дату — пересчитаем риск-день',
          minAmount: '100',
          maxAmount: '50000',
        },
        {
          type: 'actions',
          buttons: [
            {
              id: 'message:Покажи расходы',
              label: 'Расходы',
              style: 'secondary',
              action: { type: 'message', text: 'Покажи расходы' },
            },
            {
              id: 'message:Сделай прогноз',
              label: 'Прогноз',
              style: 'secondary',
              action: { type: 'message', text: 'Сделай прогноз' },
            },
          ],
        },
      ]),
      intent: 'cashflow',
      explainSteps: steps,
    };
  }

  private async handleExplain(ctx: AiContext, steps: string[]): Promise<AiResponse> {
    steps.push('Объяснение последнего результата');
    // For demo, explain last operation for client
    const rows = await db
      .select()
      .from(documents)
      .where(eq(documents.clientId, ctx.clientId))
      .orderBy(desc(documents.id))
      .limit(1);

    const lastDoc = rows[0];
    const docFacts = lastDoc
      ? [
          `Последний документ: #${lastDoc.id}`,
          `Статус: ${lastDoc.statusName}`,
          `Дата принятия: ${lastDoc.acceptedAt?.toISOString() ?? 'нет'}`,
        ]
      : ['История операций пуста'];

    const block: AgentUiBlock = {
      type: 'explain',
      steps: steps.concat([
        'Данные получены из таблицы documents (bank mock)',
        'Балансы — из таблицы accounts',
        'Запланированные платежи — из scheduled_payments',
      ]),
      facts: docFacts,
      assumptions: [
        'DEMO_MODE: OTP всегда принимается как 000000',
        'Оператор автоматически переводит статус через 5 сек.',
      ],
    };

    return {
      text:
        'Собрал объяснение последнего результата: шаги цепочки, факты из bank mock и явные допущения демо-режима. ' +
        'Если нужно уточнение — спросите про конкретный платёж, баланс или прогноз.',
      blocks: [block],
      explainSteps: steps,
    };
  }

  private handleClarify(_userMessage: string, steps: string[]): AiResponse {
    steps.push('Не удалось определить интент');
    return {
      text:
        'Не совсем понял запрос. Могу показать баланс, расходы, список операций, прогноз остатка, календарь кэша или подготовить повтор платежа — выберите действие или переформулируйте.',
      blocks: [
        {
          type: 'actions',
          title: 'Быстрые действия',
          buttons: [
            {
              id: 'message:Покажи баланс',
              label: 'Баланс',
              style: 'secondary',
              action: { type: 'message', text: 'Покажи баланс' },
            },
            {
              id: 'message:Покажи расходы',
              label: 'Расходы',
              style: 'primary',
              action: { type: 'message', text: 'Покажи расходы' },
            },
            {
              id: 'message:Покажи все операции',
              label: 'Все операции',
              style: 'secondary',
              action: { type: 'message', text: 'Покажи все операции' },
            },
            {
              id: 'message:Сделай прогноз',
              label: 'Прогноз',
              style: 'secondary',
              action: { type: 'message', text: 'Сделай прогноз' },
            },
            {
              id: 'message:Покажи календарь кэша',
              label: 'Календарь кэша',
              style: 'primary',
              action: { type: 'message', text: 'Покажи календарь кэша' },
            },
          ],
        },
      ],
      intent: 'clarify',
      explainSteps: steps,
    };
  }
}
