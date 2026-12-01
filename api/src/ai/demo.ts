/**
 * Demo AI provider — fully rule-based, no external API calls.
 * Implements all intents required for the hackathon MVP.
 */
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { accounts, clients, counterparties, documents, scheduledPayments } from '../db/schema.js';
import type { AiContext, AiProvider, AiResponse } from './interface.js';
import type { AgentUiBlock } from '@vadarod/shared';

type Intent =
  | 'balance'
  | 'search_ops'
  | 'repeat_payment'
  | 'forecast'
  | 'explain'
  | 'clarify';

function detectIntent(text: string): Intent {
  const t = text.toLowerCase();
  if (/баланс|остаток|сколько.*(на счет|на счёт|денег|средств)/.test(t)) return 'balance';
  if (/повтор|оплати как|снова|повторить|ещё раз|еще раз/.test(t)) return 'repeat_payment';
  if (/прогноз|план.*платеж|предстоит|кассов|разрыв/.test(t)) return 'forecast';
  if (/почему|объясни|как так|откуда|источник/.test(t)) return 'explain';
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

export class DemoAiProvider implements AiProvider {
  async respond(ctx: AiContext, userMessage: string): Promise<AiResponse> {
    const intent = detectIntent(userMessage);
    const steps: string[] = [`Определён интент: ${intent}`];

    try {
      switch (intent) {
        case 'balance':
          return await this.handleBalance(ctx, steps);
        case 'search_ops':
          return await this.handleSearchOps(ctx, userMessage, steps);
        case 'repeat_payment':
          return await this.handleRepeatPayment(ctx, userMessage, steps);
        case 'forecast':
          return await this.handleForecast(ctx, steps);
        case 'explain':
          return await this.handleExplain(ctx, steps);
        default:
          return this.handleClarify(userMessage, steps);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      steps.push(`Ошибка: ${msg}`);
      return {
        text: `Произошла ошибка при обработке запроса. Пожалуйста, уточните запрос или попробуйте позже.`,
        blocks: [{ type: 'text', text: msg }],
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
        text: 'У вас нет счетов.',
        blocks: [{ type: 'text', text: 'Счета не найдены.' }],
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

    return {
      text: `Текущий баланс: ${total.toFixed(2)} BYN по ${unique.length} счёт(ам).`,
      blocks: [block],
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

    // Filter by counterparty hint if provided
    let result = rows;
    if (hint) {
      result = rows.filter((d) => {
        const attrs = d.attributes as Array<{ enumName: string; value: string }>;
        const cntr = attrs.find((a) => a.enumName === 'COMMON_COLUMNS_CONTRAGENT')?.value ?? '';
        return cntr.toLowerCase().includes(hint.toLowerCase());
      });
      if (!result.length) {
        steps.push('Контрагент не найден точно, показываем последние операции');
        result = rows;
      }
    }

    if (!result.length) {
      return {
        text: 'Исполненные операции не найдены.',
        blocks: [{ type: 'text', text: 'Нет исполненных платежей.' }],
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

    const block: AgentUiBlock = { type: 'operations', title: 'Последние операции', items };

    return {
      text: `Нашёл ${items.length} операций.`,
      blocks: [block],
      explainSteps: steps,
    };
  }

  private async handleRepeatPayment(
    ctx: AiContext,
    userMessage: string,
    steps: string[],
  ): Promise<AiResponse> {
    steps.push('Поиск последнего платежа для повтора');
    const hint = extractCounterpartyHint(userMessage);

    const rows = await db
      .select()
      .from(documents)
      .where(and(eq(documents.clientId, ctx.clientId), eq(documents.statusId, 17041)))
      .orderBy(desc(documents.id))
      .limit(20);

    let source = rows[0];
    if (hint) {
      const matched = rows.find((d) => {
        const attrs = d.attributes as Array<{ enumName: string; value: string }>;
        const cntr = attrs.find((a) => a.enumName === 'COMMON_COLUMNS_CONTRAGENT')?.value ?? '';
        return cntr.toLowerCase().includes(hint.toLowerCase());
      });
      if (matched) {
        source = matched;
        steps.push(`Найден платёж по контрагенту «${hint}»: doc #${matched.id}`);
      }
    }

    if (!source) {
      return {
        text: 'Не нашёл предыдущих платежей для повтора. Уточните контрагента.',
        blocks: [{ type: 'text', text: 'Нет исполненных платежей.' }],
        explainSteps: steps,
      };
    }

    const attrs = source.attributes as Array<{ enumName: string; value: string }>;
    const get = (k: string) => attrs.find((a) => a.enumName === k)?.value ?? '';

    const requisites: Record<string, string> = {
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
      requisites,
      needsConfirmation: true,
    };

    return {
      text: `Нашёл похожий платёж (№${source.id}). Реквизиты отображены ниже. Для отправки нажмите «Подтвердить».`,
      blocks: [
        { type: 'text', text: `На основе платежа #${source.id} от ${get('COMMON_COLUMNS_DOC_DATE')}` },
        block,
        { type: 'confirm_prompt', message: 'Отправить этот платёж?', pendingAction: `repeat:${source.id}` },
      ],
      pendingAction: `repeat:${source.id}`,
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

    const scheduled = await db
      .select()
      .from(scheduledPayments)
      .where(eq(scheduledPayments.clientId, ctx.clientId));

    const totalPlanned = scheduled.reduce((s, p) => s + parseFloat(p.amount), 0);
    const projected = currentBalance - totalPlanned;
    steps.push(`Запланированных платежей: ${scheduled.length} на сумму ${totalPlanned.toFixed(2)} BYN`);

    const facts = [
      `Текущий баланс: ${currentBalance.toFixed(2)} BYN`,
      `Запланировано платежей: ${scheduled.length} шт.`,
      `Суммарно к оплате: ${totalPlanned.toFixed(2)} BYN`,
    ];

    const assumptions = [
      'Поступлений в прогнозном периоде не учтено',
      'Курсы валют не изменяются',
    ];

    const rationale =
      projected >= 0
        ? `Прогноз положительный: после всех запланированных платежей останется ${projected.toFixed(2)} BYN.`
        : `⚠️ Возможен кассовый разрыв: не хватает ${Math.abs(projected).toFixed(2)} BYN для покрытия плановых платежей.`;

    const block: AgentUiBlock = {
      type: 'forecast',
      horizonDays: 30,
      projectedBalance: projected.toFixed(2),
      rationale,
      facts,
      assumptions,
    };

    return {
      text: rationale,
      blocks: [block],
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
      text: 'Вот объяснение последнего результата:',
      blocks: [block],
      explainSteps: steps,
    };
  }

  private handleClarify(userMessage: string, steps: string[]): AiResponse {
    steps.push('Не удалось определить интент');
    return {
      text: 'Уточните, пожалуйста, запрос. Я умею:\n• Показать баланс счетов\n• Найти операции\n• Повторить платёж\n• Сделать прогноз\n• Объяснить результат',
      blocks: [
        {
          type: 'text',
          text: 'Примеры запросов: «Покажи баланс», «Найди платежи ООО Альфа», «Повтори последний платёж», «Прогноз на декабрь», «Почему так?»',
        },
      ],
      explainSteps: steps,
    };
  }
}
