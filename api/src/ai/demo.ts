/**
 * Demo AI provider — fully rule-based, no external API calls.
 * Implements all intents, validation, and error/ambiguity handling for the hackathon MVP.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { AiContext, AiMessage, AiProvider, AiResponse } from './interface.js';
import { addPercentKop, bankActivityLabel, bankActivityResult, formatByn, fromKop, kopToMajor, toKop, type AgentUiBlock } from '@vadarod/shared';
import { runPaymentGuards } from '../modules/bank/guard.js';
import { formatMinskDate, formatMinskDateTime, minskIsoDay } from './dates.js';
import { addDays, calculateRunway, HISTORY_DAYS, monthlyExpenseStart, runwayOptions } from './runway.js';
import { bankFailureIntroduction, bankFailureStage, type BankFailureWording } from './bankFailure.js';
import { explainFromReferences, getKnowledgeReferences, isKnowledgeQuestion } from './knowledge.js';
import { findSelectedAccount, getPaymentFollowup, rememberPaymentDetails, requestedRecipientAccount } from './paymentContext.js';
import { asksAboutRisk, buildCashflowCalendar, extractRehearsalFromText, rehearsalEdit } from '../modules/agent/cashflow.js';
import {
  BankUpstreamError,
  createDrizzleBankDataSource,
  wrapBankDataSource,
  type BankCounterpartyRecord,
  type BankDataSource,
  type BankDocumentAttr,
  type BankDocumentRecord,
} from './bankData.js';
import { createHttpBankDataSource, defaultBankBaseUrl } from '../bankClient/httpBank.js';
import { config } from '../config.js';
import type { BankHttpCall } from './interface.js';
import {
  analyticalFollowup,
  detectIntent,
  docDateToIso,
  extractAmount,
  extractCounterpartyHint,
  extractDateRange,
  extractPaymentParams,
  extractPercentAdjustment,
  isVagueContinuation,
  lastBankingUserIntent,
  matchesCounterparty,
  monthlyExpense,
  resolveFollowupIntent,
} from './nlu.js';

export type Intent =
  | 'balance'
  | 'search_ops'
  | 'expenses'
  | 'counterparty_profile'
  | 'period_compare'
  | 'obligations_checklist'
  | 'repeat_payment'
  | 'create_payment'
  | 'forecast'
  | 'runway'
  | 'cashflow'
  | 'where_money'
  | 'manage_rules'
  | 'explain'
  | 'clarify';

type CounterpartySelection =
  | { kind: 'repeat'; sourceId: number; account?: string }
  | { kind: 'new'; amount: number; purpose?: string; account: string; recipientHint?: string };

function paymentDraftExplanation(
  requisites: Record<string, string>,
  steps: string[],
  sourceId?: number,
): AgentUiBlock {
  return {
    type: 'explain',
    steps,
    facts: [
      ...(sourceId ? [`Исходная операция №${sourceId} найдена в истории платежей.`] : []),
      `Получатель платежа — ${requisites['Получатель']}.`,
      `Сумма в черновике — ${requisites['Сумма']}.`,
    ],
    assumptions: [],
  };
}

function getAttr(attrs: BankDocumentAttr[], key: string): string {
  return attrs.find((a) => a.enumName === key)?.value ?? '';
}

function deduplicateAccounts<T extends { iban: string }>(accs: T[]): T[] {
  const seen = new Set<string>();
  return accs.filter((a) => {
    if (seen.has(a.iban)) return false;
    seen.add(a.iban);
    return true;
  });
}

function parsePendingRecipientSelection(
  pendingAction: string | null | undefined,
  account?: string,
): CounterpartySelection | null {
  if (!pendingAction) return null;
  const repeat = /^recipient:(?:repeat:)?(\d+):/.exec(pendingAction);
  if (repeat) {
    return { kind: 'repeat', sourceId: Number(repeat[1]), account };
  }
  const create = /^recipient:new:([^:]+):([^:]*):[^:]+(?::([^:]+))?$/.exec(pendingAction);
  if (create && account) {
    const amount = Number(create[1]);
    const purpose = create[2] ? Buffer.from(create[2], 'base64url').toString('utf8') : undefined;
    if (Number.isFinite(amount) && amount > 0) {
      const recipientHint = create[3] ? Buffer.from(create[3], 'base64url').toString('utf8') : undefined;
      return { kind: 'new', amount, purpose, account, recipientHint };
    }
  }
  return null;
}

function withWhyButton(blocks: AgentUiBlock[]): AgentUiBlock[] {
  const whyButton = {
    id: 'explain',
    label: 'Почему?',
    style: 'secondary' as const,
    action: { type: 'ui' as const, name: 'explain' },
  };
  let lastActionIndex = -1;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    if (blocks[i]?.type === 'actions') {
      lastActionIndex = i;
      break;
    }
  }
  if (lastActionIndex >= 0) {
    return blocks.map((block, index) => {
      if (index !== lastActionIndex || block.type !== 'actions') return block;
      if (block.buttons.some((button) => button.id === 'explain')) return block;
      return { ...block, buttons: [...block.buttons, whyButton] };
    });
  }
  return [
    ...blocks,
    {
      type: 'actions',
      buttons: [whyButton],
    },
  ];
}

function recoveryActions(userMessage: string, stage: ReturnType<typeof bankFailureStage>): AgentUiBlock {
  const retry = userMessage.trim() || 'Покажи все операции';
  return {
    type: 'actions',
    title: 'Что дальше?',
    buttons: [
      {
        id: `message:${retry}`,
        label: 'Повторить',
        style: 'primary',
        action: { type: 'message', text: retry },
      },
      {
        id: 'message:Покажи баланс',
        label: 'Последний известный остаток',
        style: 'secondary',
        action: { type: 'message', text: 'Покажи баланс' },
      },
      ...(stage === 'history' ? [{
        id: 'message:Покажи все операции',
        label: 'Все операции',
        style: 'secondary' as const,
        action: { type: 'message' as const, text: 'Покажи все операции' },
      }] : []),
    ],
  };
}

export class DemoAiProvider implements AiProvider {
  private readonly bank: BankDataSource;
  /** When true, constructor received an in-memory/test bank — do not force HTTP. */
  private readonly injectedBank: boolean;
  private readonly requestBank = new AsyncLocalStorage<BankDataSource>();
  private readonly httpCalls = new AsyncLocalStorage<BankHttpCall[]>();

  constructor(bank?: BankDataSource, private readonly chooseFailureWording?: BankFailureWording) {
    this.injectedBank = bank !== undefined;
    this.bank = bank ?? createDrizzleBankDataSource();
  }

  private source(): BankDataSource {
    return this.requestBank.getStore() ?? this.bank;
  }

  /** Battle path: HTTP `/api/v1`. Injected banks stay for unit tests unless authToken forces HTTP. */
  private resolveBankDataSource(ctx: AiContext, faults: { api500: boolean }) {
    if (this.injectedBank && !ctx.authToken) {
      return this.bank;
    }
    if (!ctx.authToken) {
      throw new BankUpstreamError(401, 'Authorization', 'Для банковских вызовов агента нужен JWT (authToken)');
    }
    const bankPort = config.SERVICE_MODE === 'agent' ? config.BANK_PORT : config.PORT;
    return createHttpBankDataSource({
      baseUrl: config.BANK_BASE_URL ?? defaultBankBaseUrl(bankPort),
      getToken: () => ctx.authToken!,
      getDemoBankError: () => (faults.api500 ? '500' : undefined),
      // Battle path: schedule only via HTTP (no Drizzle fallback).
      onCall: (meta) => {
        this.httpCalls.getStore()?.push(meta);
        ctx.onBankCall?.(meta);
      },
    });
  }

  private takeHttpCalls(): BankHttpCall[] | undefined {
    const calls = this.httpCalls.getStore();
    return calls?.length ? [...calls] : undefined;
  }

  private withHttpCalls<T>(fn: () => Promise<T>): Promise<T> {
    return this.httpCalls.run([], fn);
  }

  private attachHttpCalls(response: AiResponse, userMessage?: string): AiResponse {
    const bankHttpCalls = this.takeHttpCalls();
    const llmCalls = response.llmCalls?.length
      ? response.llmCalls
      : [{
          purpose: 'route',
          provider: 'demo',
          promptPreview: userMessage?.slice(0, 500) || undefined,
        }];

    let next: AiResponse = { ...response, llmCalls };
    if (!bankHttpCalls?.length) return next;

    const traceSteps = bankHttpCalls.map((call, index) => {
      const fallback = call.path.includes('/db_fallback/');
      return {
        id: `bank-step-${index}`,
        kind: fallback ? 'check' as const : 'api' as const,
        title: fallback ? `DB fallback: ${call.path.replace('/db_fallback/', '')}` : bankActivityLabel(call.method, call.path),
        summary: fallback ? 'schedule via Drizzle until HTTP routes exist' : bankActivityResult(call.status),
        status: fallback
          ? 'warn' as const
          : call.status < 200 || call.status >= 300 ? 'error' as const : 'done' as const,
        ref: `${call.method} ${call.path}`,
        requestId: call.requestId,
        ms: call.ms,
      };
    });

    const blocks = [...next.blocks];
    if (!blocks.some((block) => block.type === 'trace')) {
      blocks.unshift({ type: 'trace', title: 'Ход агента', steps: traceSteps });
    }

    return { ...next, blocks, bankHttpCalls };
  }

  private scopedBank(ctx: AiContext, intent: Intent) {
    const faults = {
      api500: Boolean(ctx.demoFaults?.api500) || (ctx.simulateBankError ?? 0) >= 500,
      searchEmpty: Boolean(ctx.demoFaults?.searchEmpty),
      slow: Boolean(ctx.demoFaults?.slow),
    };
    return wrapBankDataSource(this.resolveBankDataSource(ctx, faults), faults, {
      allowDocumentReads: intent === 'repeat_payment' || intent === 'create_payment' || intent === 'where_money',
    });
  }

  private async callBank<T>(
    _ctx: AiContext,
    _operation: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    return fn();
  }

  private async bankErrorResponse(
    err: BankUpstreamError,
    intent: Intent,
    userMessage: string,
    ctx: AiContext,
  ): Promise<AiResponse> {
    const stage = bankFailureStage(err.operation);
    const introduction = await bankFailureIntroduction(stage, this.chooseFailureWording);
    const preparingPayment = intent === 'create_payment' || intent === 'repeat_payment';
    const paymentStatus = preparingPayment ? 'Черновик не создан, деньги не списаны.' : undefined;
    const cause = 'Причина: банковский сервис временно не ответил на запрос.';
    const whatFailedByStage: Record<typeof stage, string> = {
      draft: 'Запрос остановился при сохранении черновика.',
      recipient: 'Не удалось проверить реквизиты получателя в справочнике; черновик не создан.',
      balance: 'Не удалось получить актуальный остаток по счетам; платежи и черновики не изменялись.',
      plan: 'Не удалось загрузить запланированные операции; расчёт не завершён.',
      history: 'Не удалось загрузить список операций; платежи и черновики не изменялись.',
    };
    const steps = stage === 'draft'
      ? [
          intent === 'repeat_payment'
            ? 'Найден предыдущий платёж и подготовлены реквизиты.'
            : 'Проверены реквизиты получателя и сумма.',
          cause,
          whatFailedByStage.draft,
        ]
      : [introduction, cause, whatFailedByStage[stage]];
    return {
      text: [introduction, paymentStatus, 'Попробуйте ещё раз позже.'].filter(Boolean).join(' '),
      blocks: stage === 'draft' || paymentStatus
        ? [{ type: 'explain', steps, facts: [cause, paymentStatus ?? whatFailedByStage[stage]], assumptions: [] }, recoveryActions(userMessage, stage)]
        : [recoveryActions(userMessage, stage)],
      intent: 'error',
      explainSteps: steps,
      bankFailure: { operation: err.operation, statusCode: err.statusCode },
      // Keep an already-prepared draft; do not wipe session pending on unrelated faults.
      pendingDocumentId: ctx.pendingDocumentId,
      pendingAction: ctx.pendingAction ?? undefined,
    };
  }

  async proactiveOpen(ctx: AiContext): Promise<AiResponse> {
    // Proactive opener ignores jury faults so session create always works.
    return this.withHttpCalls(() => this.requestBank.run(
      wrapBankDataSource(this.resolveBankDataSource(ctx, { api500: false }), null),
      () => this.proactiveOpenInner(ctx),
    ));
  }

  private async proactiveOpenInner(ctx: AiContext): Promise<AiResponse> {
    const steps: string[] = ['Проверил остатки и ближайшие платежи'];

    const accs = await this.callBank(ctx, 'GET /api/v1/clients/{id}', () =>
      this.source().getAccounts(ctx.clientId),
    );
    const unique = deduplicateAccounts(accs).filter(a => a.currencyAlpha === 'BYN');
    const balanceKop = unique.reduce((s, a) => s + toKop(a.balance), 0);

    const [plan, cps] = await Promise.all([
      this.source().getScheduledPayments(ctx.clientId),
      this.callBank(ctx, 'GET /api/v1/clients/{id}/counterparties', () =>
        this.source().getCounterparties(ctx.clientId),
      ),
    ]);

    const today = minskIsoDay(new Date());
    const accounts = new Set(unique.map(a => a.iban));
    const scheduled = plan.filter(p => accounts.has(p.account) && p.date >= today);
    const totalPlannedKop = scheduled.reduce((s, p) => s + toKop(p.amount), 0);
    const projectedKop = balanceKop - totalPlannedKop;
    const balance = kopToMajor(balanceKop); // display majors from kop once
    const projected = kopToMajor(projectedKop);
    const upcoming = [...scheduled].sort((a, b) => a.date.localeCompare(b.date))[0];
    const largeUpcoming = scheduled
      .filter((p) => toKop(p.amount) >= 500_000)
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

    if (unique.length && (projected < 0 || balance <= 0)) {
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
      steps.push('Нашёл крупный запланированный платёж');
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
      steps.push('Нашёл ближайший запланированный платёж');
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

    return this.attachHttpCalls({
      text: body,
      blocks: severity === 'warning' || severity === 'critical' ? withWhyButton(blocks) : blocks,
      intent: 'proactive',
      explainSteps: steps,
    }, 'proactive');
  }

  async respond(ctx: AiContext, userMessage: string, requestedIntent?: Intent): Promise<AiResponse> {
    if (!ctx.pendingAction && ctx.lastResult?.riskExplanation && asksAboutRisk(userMessage)) {
      const { riskExplanation, rehearsal } = ctx.lastResult;
      return this.attachHttpCalls(
        { text: riskExplanation, rehearsal, riskExplanation, blocks: [], intent: 'cashflow' },
        userMessage,
      );
    }
    if (!ctx.pendingAction && rehearsalEdit(userMessage, ctx.lastResult?.rehearsal, minskIsoDay(new Date()))) {
      return this.attachHttpCalls(await this.handleCashflow(ctx, userMessage, []), userMessage);
    }
    const continuation = analyticalFollowup(userMessage, ctx.lastResult);
    if (continuation) userMessage = continuation.query;
    const intent = continuation?.intent
      ?? requestedIntent
      ?? resolveFollowupIntent(userMessage, ctx.history)
      ?? detectIntent(userMessage);
    const skipKnowledge = !continuation
      && intent === 'clarify'
      && isVagueContinuation(userMessage)
      && Boolean(lastBankingUserIntent(ctx.history));
    const bypassKnowledge =
      intent === 'runway' ||
      intent === 'counterparty_profile' ||
      intent === 'period_compare' ||
      intent === 'obligations_checklist';
    if (!continuation && !requestedIntent && !skipKnowledge && !bypassKnowledge && isKnowledgeQuestion(userMessage, ctx.history)) {
      return this.attachHttpCalls(
        explainFromReferences(getKnowledgeReferences(userMessage, ctx.history)),
        userMessage,
      );
    }
    const steps: string[] = [];
    const effectiveCtx = ctx;
    const account = requestedRecipientAccount(userMessage);
    const followup = getPaymentFollowup(ctx.pendingAction, userMessage);
    const selection = parsePendingRecipientSelection(effectiveCtx.pendingAction, account);
    const bankIntent: Intent | undefined =
      selection?.kind === 'repeat'
        ? 'repeat_payment'
        : selection?.kind === 'new' || followup
          ? 'create_payment'
          : intent;
    return this.withHttpCalls(() => this.requestBank.run(this.scopedBank(ctx, bankIntent), async () => {
      try {
        let response: AiResponse;
        if (selection?.kind === 'repeat' && account) {
          response = await this.handleRepeatPayment(effectiveCtx, userMessage, steps, {
            sourceId: selection.sourceId,
            account,
          });
        } else if (selection?.kind === 'new') {
          response = await this.handleCreatePayment(effectiveCtx, userMessage, steps, selection);
        } else if (followup) {
          response = await this.handleCreatePayment(effectiveCtx, userMessage, steps, undefined, followup);
        } else {
          switch (intent) {
            case 'balance':
              response = await this.handleBalance(effectiveCtx, steps);
              break;
            case 'search_ops':
              response = await this.handleSearchOps(effectiveCtx, userMessage, steps);
              break;
            case 'expenses':
              response = await this.handleExpenses(effectiveCtx, userMessage, steps);
              break;
            case 'counterparty_profile':
              response = await this.handleCounterpartyProfile(effectiveCtx, userMessage, steps);
              break;
            case 'period_compare':
              response = await this.handlePeriodCompare(effectiveCtx, steps);
              break;
            case 'obligations_checklist':
              response = await this.handleObligationsChecklist(effectiveCtx, userMessage, steps);
              break;
            case 'repeat_payment': {
              const operation = /^повтори плат[её]ж по операции №(\d+)$/iu.exec(userMessage.trim());
              response = await this.handleRepeatPayment(
                effectiveCtx,
                userMessage,
                steps,
                operation ? { sourceId: Number(operation[1]) } : undefined,
              );
              break;
            }
            case 'create_payment':
              response = await this.handleCreatePayment(effectiveCtx, userMessage, steps);
              break;
            case 'forecast':
              response = await this.handleForecast(effectiveCtx, userMessage, steps, continuation?.intent === 'forecast');
              break;
            case 'runway':
              response = await this.handleRunway(effectiveCtx, userMessage);
              break;
            case 'cashflow':
              response = await this.handleCashflow(effectiveCtx, userMessage, steps);
              break;
            case 'where_money':
              response = await this.handleWhereMoney(effectiveCtx, steps);
              break;
            case 'manage_rules':
              response = await this.handleManageRules(effectiveCtx, userMessage, steps);
              break;
            case 'explain':
              response = this.handleExplain(effectiveCtx);
              break;
            default:
              response = this.handleClarify(userMessage, steps, effectiveCtx.history);
          }
        }
        return this.attachHttpCalls(response, userMessage);
      } catch (err) {
        if (err instanceof BankUpstreamError) {
          return this.attachHttpCalls(
            await this.bankErrorResponse(err, bankIntent, userMessage, effectiveCtx),
            userMessage,
          );
        }

        steps.push('Не удалось получить данные для ответа');
        return this.attachHttpCalls({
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
          intent: 'error',
          explainSteps: steps,
        }, userMessage);
      }
    }));
  }

  private async handleBalance(ctx: AiContext, steps: string[]): Promise<AiResponse> {
    steps.push(`Проверены остатки на счетах выбранной организации`);
    const accs = await this.callBank(ctx, 'GET /api/v1/accounts/{accountNumber}/balance', () =>
      this.source().getAccounts(ctx.clientId),
    );

    if (!accs.length) {
      return {
        text: 'По этому клиенту счета в демо-банке не найдены. Проверьте активную организацию в переключателе или запросите операции позже.',
        blocks: [{ type: 'text', text: 'По этому клиенту счета не найдены.' }],
        explainSteps: steps,
      };
    }

    const unique = deduplicateAccounts(accs);
    steps.push(`Найдено счетов: ${unique.length}`);
    const totalsKop = new Map<string, number>();
    for (const account of unique) {
      totalsKop.set(account.currencyAlpha, (totalsKop.get(account.currencyAlpha) ?? 0) + toKop(account.balance));
    }
    const balanceText = [...totalsKop].map(([currency, kop]) => currency === 'BYN' ? formatByn(fromKop(kop)) : `${fromKop(kop)} ${currency}`).join(', ');
    const asOf = formatMinskDateTime(new Date());
    steps.push(`Снимок остатков на ${asOf}`);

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
      unit: unique[0]!.currencyAlpha,
      series: unique.map((a) => ({
        label: a.iban.slice(-4),
        // chart UI: major units for renderer (business math stays in kop above)
        value: kopToMajor(toKop(a.balance)),
      })),
    };

    return {
      text:
        `Последний известный остаток по счетам — ${balanceText}. Данные на ${asOf}. ` +
        'Ниже остаток по каждому счёту.',
      blocks: totalsKop.size === 1 && unique.length >= 3 ? [block, chart] : [block],
      intent: 'balance',
      explainSteps: steps,
    };
  }

  private async handleSearchOps(
    ctx: AiContext,
    userMessage: string,
    steps: string[],
  ): Promise<AiResponse> {
    if (/^(?:покажи|список|справочник)\s+контрагент/iu.test(userMessage.trim())) {
      steps.push('Запрос справочника контрагентов');
      const cps = await this.callBank(ctx, 'GET /api/v1/clients/{id}/counterparties', () =>
        this.source().getCounterparties(ctx.clientId),
      );
      if (!cps.length) {
        return {
          text: 'В справочнике пока нет контрагентов.',
          blocks: [{ type: 'text', text: 'Контрагенты не найдены.' }],
          intent: 'search_ops',
          explainSteps: steps,
        };
      }
      return {
        text: `В справочнике найдено контрагентов: ${cps.length}.`,
        blocks: [{ type: 'counterparties', items: mapCounterparties(cps) }],
        intent: 'search_ops',
        explainSteps: steps,
      };
    }

    steps.push('Поиск в истории операций');
    const dateRange = extractDateRange(userMessage);
    if (dateRange?.invalid) return { text: 'Уточните даты поиска операций.', blocks: [], intent: 'clarify', preserveLastResult: true };
    const hint = extractCounterpartyHint(userMessage);
    if (hint) steps.push(`Фильтр по контрагенту: «${hint}»`);
    if (dateRange) steps.push(`Фильтр по периоду: ${dateRange.label}`);

    const rows = await this.callBank(ctx, 'GET /api/v1/clients/{id}/documents', () =>
      this.source().getDocuments(ctx.clientId, { statusId: 17041, limit: 100 }),
    );

    if (hint) {
      const cps = await this.callBank(ctx, 'GET /api/v1/clients/{id}/counterparties', () =>
        this.source().getCounterparties(ctx.clientId),
      );
      const cpMatches = cps.filter((c) => matchesCounterparty(c.name, hint));
      const distinctNames = new Set(cpMatches.map((c) => c.name.toLowerCase()));
      if (distinctNames.size > 1) {
        steps.push(`Неоднозначный контрагент «${hint}»: найдено ${distinctNames.size} разных организаций`);
        return {
          text: `Запрос по контрагенту «${hint}» неоднозначен. Уточните название или выберите контрагента из списка.`,
          blocks: [
            { type: 'counterparties', items: mapCounterparties(cpMatches) },
            {
              type: 'actions',
              title: 'Уточнение',
              buttons: [
                {
                  id: 'message:Покажи все операции',
                  label: 'Показать все операции',
                  style: 'secondary',
                  action: { type: 'message', text: 'Покажи все операции' },
                },
                {
                  id: 'message:Покажи расходы',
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
      result = result.filter((d) => matchesCounterparty(getAttr(d.attributes, 'COMMON_COLUMNS_CONTRAGENT'), hint));
    }
    if (dateRange) {
      result = result.filter((d) => {
        const iso = docDateToIso(getAttr(d.attributes, 'COMMON_COLUMNS_DOC_DATE'));
        if (!iso) return false;
        if (dateRange.from && iso < dateRange.from) return false;
        if (dateRange.to && iso > dateRange.to) return false;
        return true;
      });
    }

    if (!result.length) {
      const filterDesc = [
        hint ? `контрагент «${hint}»` : null,
        dateRange ? `период ${dateRange.label}` : null,
      ]
        .filter(Boolean)
        .join(', ');
      steps.push(
        filterDesc
          ? `По фильтрам (${filterDesc}) исполненных операций не найдено`
          : 'Исполненных операций не найдено',
      );
      return {
        text: filterDesc
          ? `По параметрам (${filterDesc}) операции не найдены. Попробуйте изменить контрагента, расширить период или посмотреть все операции.`
          : 'Исполненные операции не найдены.',
        blocks: [
          {
            type: 'text',
            text: filterDesc
              ? `Применённые фильтры: ${filterDesc}. Предлагаю сбросить фильтр или выбрать другой период.`
              : 'Нет исполненных платежей.',
          },
          {
            type: 'actions',
            title: 'Изменить параметры поиска',
            buttons: [
              {
                id: 'message:Покажи все операции',
                label: 'Показать все операции',
                style: 'primary',
                action: { type: 'message', text: 'Покажи все операции' },
              },
              {
                id: 'message:Покажи операции за ноябрь',
                label: 'Операции за ноябрь',
                style: 'secondary',
                action: { type: 'message', text: 'Покажи операции за ноябрь' },
              },
              {
                id: 'message:Покажи контрагентов',
                label: 'Список контрагентов',
                style: 'secondary',
                action: { type: 'message', text: 'Покажи контрагентов' },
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

    const limited = result.slice(0, 10);
    steps.push(`Найдено операций: ${limited.length}`);

    const items = limited.map((d) => ({
      id: d.id,
      date: getAttr(d.attributes, 'COMMON_COLUMNS_DOC_DATE') || undefined,
      amount: getAttr(d.attributes, 'COMMON_COLUMNS_AMOUNT') || undefined,
      counterparty: getAttr(d.attributes, 'COMMON_COLUMNS_CONTRAGENT') || undefined,
      purpose: getAttr(d.attributes, 'PAYMENT_PURPOSE') || undefined,
      source: 'bank.mock/documents',
    }));

    const byCpKop = new Map<string, number>();
    for (const item of items) {
      const key = item.counterparty || 'Прочее';
      byCpKop.set(key, (byCpKop.get(key) ?? 0) + toKop(item.amount ?? '0'));
    }
    // chart UI: major units for renderer
    const chartSeries = [...byCpKop.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([label, kop]) => ({ label: label.slice(0, 18), value: kopToMajor(kop) }));

    const blocks: AgentUiBlock[] = [
      { type: 'operations', title: 'Найденные операции', items },
    ];
    if (chartSeries.length >= 2) {
      blocks.push({
        type: 'chart',
        title: 'Суммы по контрагентам',
        kind: 'bar',
        unit: 'BYN',
        series: chartSeries,
      });
    }
    const repeatRequest = `Повтори платёж по операции №${limited[0]!.id}`;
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

  private async handleExpenses(ctx: AiContext, query: string, steps: string[]): Promise<AiResponse> {
    const period = extractDateRange(query);
    if (period?.invalid) return { text: 'Уточните даты расчёта расходов.', blocks: [], intent: 'clarify', preserveLastResult: true };
    steps.push('Подсчёт исполненных расходов в BYN');
    const documents = await this.callBank(ctx, 'GET /api/v1/clients/{id}/documents', () =>
      this.source().getDocuments(ctx.clientId, { statusId: 17041, limit: 500 }),
    );

    const rows = documents.filter(({ attributes }) => {
      const currency = getAttr(attributes, 'COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE');
      const date = docDateToIso(getAttr(attributes, 'COMMON_COLUMNS_DOC_DATE'));
      return (!currency || currency === '933') &&
        (!period || (date && (!period.from || date >= period.from) && (!period.to || date <= period.to)));
    });
    const scope = period ? ` (${period.label})` : ' в доступной истории';
    if (!rows.length) {
      return {
        text:
          'Исполненных расходов в BYN' + scope + ' не найдено.',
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

    const items = rows.map((d) => ({
      id: d.id,
      date: getAttr(d.attributes, 'COMMON_COLUMNS_DOC_DATE') || undefined,
      amount: getAttr(d.attributes, 'COMMON_COLUMNS_AMOUNT') || undefined,
      counterparty: getAttr(d.attributes, 'COMMON_COLUMNS_CONTRAGENT') || undefined,
      purpose: getAttr(d.attributes, 'PAYMENT_PURPOSE') || undefined,
      source: 'bank.mock/documents',
    }));

    const byCpKop = new Map<string, number>();
    const byDayKop = new Map<string, number>();
    for (const item of items) {
      const cp = item.counterparty || 'Прочее';
      const kop = toKop(item.amount ?? '0');
      byCpKop.set(cp, (byCpKop.get(cp) ?? 0) + kop);
      const day = docDateToIso(item.date);
      if (!day) continue;
      byDayKop.set(day, (byDayKop.get(day) ?? 0) + kop);
    }

    // chart UI: major units for renderer
    const cpSeries = [...byCpKop.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([label, kop]) => ({ label: label.slice(0, 16), value: kopToMajor(kop) }));
    const daySeries = [...byDayKop.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-8)
      .map(([label, kop]) => ({ label, value: kopToMajor(kop) }));

    steps.push(`Контрагентов: ${byCpKop.size}, дней в выборке: ${byDayKop.size}`);
    const expensesTotalKop = [...byCpKop.values()].reduce((sum, amount) => sum + amount, 0);

    const expenseBlocks: AgentUiBlock[] = [
      {
        type: 'chart',
        title: cpSeries.length >= 2 ? 'Расходы по контрагентам' : 'Расходы по дням',
        kind: cpSeries.length >= 2 ? 'bar' : 'line',
        unit: 'BYN',
        series: cpSeries.length >= 2 ? cpSeries : daySeries,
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
    ];

    return {
      text:
        `Расходы${scope} — ${formatByn(fromKop(expensesTotalKop))}. В выборке операций: ${items.length}. ` +
        'Ниже диаграмма и список платежей.',
      blocks: withWhyButton(expenseBlocks),
      intent: 'expenses',
      explainSteps: steps,
    };
  }

  private async handleCreatePayment(
    ctx: AiContext,
    userMessage: string,
    steps: string[],
    selection?: { amount: number; purpose?: string; account: string; recipientHint?: string },
    parsed = extractPaymentParams(userMessage),
  ): Promise<AiResponse> {
    steps.push('Разбор параметров нового платежа');

    if (selection) {
      const cps = await this.callBank(ctx, 'GET /api/v1/clients/{id}/counterparties', () =>
        this.source().getCounterparties(ctx.clientId),
      );
      const { recipientHint } = selection;
      const candidates = recipientHint ? cps.filter((c) => matchesCounterparty(c.name, recipientHint)) : cps;
      const recipient = findSelectedAccount(candidates, selection.account);
      if (!recipient) {
        return {
          text: 'Этот счёт не входит в список получателя. Выберите один из предложенных счетов.',
          blocks: [],
          intent: 'create_payment',
          explainSteps: steps,
        };
      }
      steps.push(`Выбран счёт получателя ${recipient.name}, оканчивающийся на ${recipient.account.slice(-4)}`);
      return this.buildNewDraftResponse(ctx, steps, {
        recipient,
        amount: selection.amount,
        purpose: selection.purpose,
      });
    }

    if (parsed.amount !== null && (!Number.isFinite(parsed.amount) || parsed.amount <= 0)) {
      steps.push(`Ошибка валидации: некорректная сумма ${parsed.amountRaw ?? parsed.amount} (требуется > 0)`);
      return {
        text: `Сумма платежа должна быть больше нуля (указано: ${parsed.amountRaw ?? parsed.amount}). Укажите положительную сумму в BYN, например: «Переведи ООО Альфа 500 BYN».`,
        blocks: [
          {
            type: 'text',
            text: 'Черновик платежа не создан: отрицательная или нулевая сумма запрещена правилами банка.',
          },
          {
            type: 'actions',
            title: 'Как исправить',
            buttons: [
              {
                id: 'message:Повтори последний платёж',
                label: 'Повторить последний платёж',
                style: 'primary',
                action: { type: 'message', text: 'Повтори последний платёж' },
              },
              {
                id: 'message:Покажи контрагентов',
                label: 'Список контрагентов',
                style: 'secondary',
                action: { type: 'message', text: 'Покажи контрагентов' },
              },
            ],
          },
        ],
        intent: 'create_payment',
        explainSteps: steps,
      };
    }

    if (!parsed.recipientHint && parsed.amount === null) {
      steps.push('Запрос неоднозначный: отсутствуют получатель и сумма платежа');
      steps.push('Задан уточняющий вопрос перед подготовкой черновика');
      return {
        text: 'Укажите получателя и сумму платежа (например: «Переведи ООО Альфа 500 BYN за услуги») — без этих данных я не смогу подготовить платёж.',
        blocks: [
          {
            type: 'actions',
            title: 'Быстрые варианты',
            buttons: [
              {
                id: 'message:Покажи контрагентов',
                label: 'Выбрать из контрагентов',
                style: 'primary',
                action: { type: 'message', text: 'Покажи контрагентов' },
              },
              {
                id: 'message:Повтори последний платёж',
                label: 'Повторить последний платёж',
                style: 'secondary',
                action: { type: 'message', text: 'Повтори последний платёж' },
              },
              {
                id: 'message:Покажи баланс',
                label: 'Проверить баланс',
                style: 'secondary',
                action: { type: 'message', text: 'Покажи баланс' },
              },
            ],
          },
        ],
        pendingAction: rememberPaymentDetails(parsed),
        pendingDocumentId: null,
        intent: 'create_payment',
        explainSteps: steps,
      };
    }

    if (parsed.recipientHint && parsed.amount === null) {
      steps.push(`Получатель указан («${parsed.recipientHint}»), сумма отсутствует — запрошено уточнение`);
      return {
        text: `Не удалось определить сумму платежа для «${parsed.recipientHint}». Ответьте только суммой, например «1000 BYN».`,
        blocks: [
          {
            type: 'actions',
            buttons: [
              {
                id: 'message:Покажи все операции',
                label: 'Найти прошлые платежи',
                style: 'secondary',
                action: { type: 'message', text: 'Покажи все операции' },
              },
            ],
          },
        ],
        pendingAction: rememberPaymentDetails(parsed),
        pendingDocumentId: null,
        intent: 'create_payment',
        explainSteps: steps,
      };
    }

    const amount = parsed.amount!;
    if (!parsed.recipientHint) {
      steps.push(`Сумма указана (${amount.toFixed(2)} BYN), получатель отсутствует — загружен справочник контрагентов`);
      const cps = await this.callBank(ctx, 'GET /api/v1/clients/{id}/counterparties', () =>
        this.source().getCounterparties(ctx.clientId),
      );
      const blocks: AgentUiBlock[] = [];
      if (cps.length) {
        blocks.push({ type: 'counterparties', items: mapCounterparties(cps) });
      }
      blocks.push({
        type: 'actions',
        buttons: [
          {
            id: 'message:Повтори последний платёж',
            label: 'Повторить последний платёж',
            style: 'secondary',
            action: { type: 'message', text: 'Повтори последний платёж' },
          },
        ],
      });
      return {
        text: `Укажите получателя для платежа на ${amount.toFixed(2)} BYN (например: «Переведи ООО Альфа ${amount.toFixed(2)} BYN»).`,
        blocks,
        pendingAction: rememberPaymentDetails(parsed),
        pendingDocumentId: null,
        intent: 'create_payment',
        explainSteps: steps,
      };
    }

    const hint = parsed.recipientHint;
    steps.push(`Поиск получателя «${hint}» в справочнике контрагентов`);
    const cps = await this.callBank(ctx, 'GET /api/v1/clients/{id}/counterparties', () =>
      this.source().getCounterparties(ctx.clientId),
    );
    const matches = cps.filter((c) => matchesCounterparty(c.name, hint));

    if (!matches.length) {
      steps.push(`Контрагент «${hint}» не найден в справочнике клиента`);
      const blocks: AgentUiBlock[] = [];
      if (cps.length) {
        blocks.push({ type: 'counterparties', items: mapCounterparties(cps) });
      }
      blocks.push({
        type: 'actions',
        buttons: [
          {
            id: 'message:Покажи все операции',
            label: 'Показать операции',
            style: 'secondary',
            action: { type: 'message', text: 'Покажи все операции' },
          },
        ],
      });
      return {
        text: `Получатель «${hint}» не найден в справочнике контрагентов. Уточните название или выберите контрагента из списка.`,
        blocks,
        pendingAction: rememberPaymentDetails({ ...parsed, recipientHint: undefined }),
        pendingDocumentId: null,
        intent: 'create_payment',
        explainSteps: steps,
      };
    }

    if (matches.length > 1) {
      steps.push(`Неоднозначный получатель «${hint}»: ${matches.length} записи в справочнике`);
      const encodedPurpose = parsed.purpose
        ? Buffer.from(parsed.purpose, 'utf8').toString('base64url')
        : '';
      const encodedHint = Buffer.from(hint, 'utf8').toString('base64url');
      const selectionId = `recipient:new:${amount.toFixed(2)}:${encodedPurpose}:${randomUUID()}:${encodedHint}`;
      return {
        text: `Контрагент «${matches[0]!.name}» неоднозначен (${matches.length} счёта в справочнике). Уточните счёт получателя.`,
        blocks: [
          {
            type: 'counterparties',
            selectionId,
            items: mapCounterparties(matches),
          },
        ],
        pendingAction: selectionId,
        pendingDocumentId: null,
        intent: 'create_payment',
        explainSteps: steps,
      };
    }

    return this.buildNewDraftResponse(ctx, steps, {
      recipient: matches[0]!,
      amount,
      purpose: parsed.purpose,
    });
  }

  private async buildNewDraftResponse(
    ctx: AiContext,
    steps: string[],
    params: { recipient: BankCounterpartyRecord; amount: number; purpose?: string },
  ): Promise<AiResponse> {
    const { recipient, amount, purpose } = params;
    const [client, accs] = await Promise.all([
      this.callBank(ctx, 'GET /api/v1/clients/{id}', () => this.source().getClient(ctx.clientId)),
      this.callBank(ctx, 'GET /api/v1/accounts/{accountNumber}/balance', () =>
        this.source().getAccounts(ctx.clientId),
      ),
    ]);
    const uniqueAccs = deduplicateAccounts(accs);
    const payerAcc = uniqueAccs.find((a) => toKop(a.balance) > 0) ?? uniqueAccs[0];
    if (!payerAcc) {
      steps.push('У клиента нет открытых счетов для списания');
      return {
        text: 'У клиента нет активных расчётных счетов — подготовить черновик платежа невозможно.',
        blocks: [{ type: 'text', text: 'Откройте или выберите расчётный счёт в системе.' }],
        intent: 'create_payment',
        explainSteps: steps,
      };
    }

    const today = new Date().toLocaleDateString('ru-BY');
    const amountStr = fromKop(toKop(typeof amount === 'number' ? String(amount) : amount));
    const guard = runPaymentGuards({
      iban: recipient.account,
      unp: recipient.unp,
      balance: payerAcc.balance,
      amount: amountStr,
      purpose: purpose || 'Оплата по договору',
    });
    if (!guard.ok) {
      const failed = guard.checks.filter((c) => !c.ok);
      steps.push(...failed.map((c) => c.text));
      return {
        text: failed.map((c) => c.text).join(' '),
        blocks: [
          {
            type: 'explain',
            steps,
            facts: guard.checks.map((c) => c.text),
            assumptions: ['Черновик не создан, деньги не списаны.'],
          },
        ],
        intent: 'create_payment',
        explainSteps: steps,
      };
    }
    const finalPurpose = guard.purpose || purpose || 'Оплата по договору';
    const attrs: BankDocumentAttr[] = [
      { enumName: 'PAYMENT_TYPE', value: '1' },
      { enumName: 'COMMON_COLUMNS_CUSTOMER_UNP', value: client?.unp ?? '' },
      { enumName: 'COMMON_COLUMNS_CUSTOMER_ACCOUNT', value: payerAcc.iban },
      { enumName: 'COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE', value: payerAcc.currencyCode },
      { enumName: 'COMMON_COLUMNS_DOC_DATE', value: today },
      { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: recipient.name },
      { enumName: 'COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER', value: recipient.unp },
      { enumName: 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT', value: recipient.account },
      { enumName: 'COMMON_COLUMNS_CONTRAGENT_BANK_BIC', value: recipient.bic },
      { enumName: 'CONTRAGENT_BANK_NAME', value: recipient.bank },
      { enumName: 'COMMON_COLUMNS_CONTRAGENT_BANK_COUNTRY_CODE', value: '112' },
      { enumName: 'COMMON_COLUMNS_AMOUNT', value: amountStr },
      { enumName: 'PAYMENT_PURPOSE', value: finalPurpose },
      { enumName: 'PAYMENT_URGENCY', value: '21' },
      { enumName: 'CHARGES_TYPE', value: '1' },
    ];

    const created = await this.callBank(ctx, 'POST /api/v1/clients/{id}/documents', () =>
      this.source().createPaymentDraft({ clientId: ctx.clientId, attributes: attrs }),
    );
    steps.push(`Создан черновик платежа №${created.id}.`);

    const requisites: Record<string, string> = {
      'Документ': String(created.id),
      'Плательщик': client?.name ?? `Клиент ${ctx.clientId}`,
      'Счёт плательщика': payerAcc.iban,
      'Получатель': recipient.name,
      'УНП получателя': recipient.unp,
      'Счёт получателя': recipient.account,
      'Банк получателя (BIC)': recipient.bic,
      'Сумма': `${amountStr} BYN`,
      'Назначение платежа': finalPurpose,
    };

    return {
      text: 'Черновик платежа подготовлен. Проверьте реквизиты и перейдите к подписанию. Для отправки потребуется код подписи.',
      blocks: [
        {
          type: 'payment_draft',
          documentId: created.id,
          requisites,
          needsConfirmation: true,
        },
        {
          type: 'confirm_prompt',
          message: 'Проверьте реквизиты перед подписанием',
          pendingAction: `create:${created.id}`,
        },
        {
          type: 'actions',
          title: 'Подтверждение',
          buttons: [
            { id: 'confirm', label: 'Перейти к подписанию', style: 'primary', action: { type: 'confirm' } },
            { id: 'cancel', label: 'Отмена', style: 'danger', action: { type: 'cancel' } },
          ],
        },
        paymentDraftExplanation(requisites, steps),
      ],
      pendingAction: `create:${created.id}`,
      pendingDocumentId: created.id,
      intent: 'create_payment',
      explainSteps: steps,
    };
  }

  private async handleRepeatPayment(
    ctx: AiContext,
    userMessage: string,
    steps: string[],
    selection?: { sourceId: number; account?: string },
  ): Promise<AiResponse> {
    if (!selection) {
      const { amount, raw } = extractAmount(userMessage);
      if (amount !== null && (!Number.isFinite(amount) || amount <= 0)) {
        steps.push(`Ошибка валидации суммы при повторе платежа: ${raw ?? amount}`);
        return {
          text: `Сумма платежа должна быть больше нуля (указано: ${raw ?? amount}). Укажите положительную сумму или повторите платёж без изменения суммы.`,
          blocks: [
            {
              type: 'actions',
              buttons: [
                {
                  id: 'message:Повтори последний платёж',
                  label: 'Повторить с исходной суммой',
                  style: 'primary',
                  action: { type: 'message', text: 'Повтори последний платёж' },
                },
              ],
            },
          ],
          intent: 'repeat_payment',
          explainSteps: steps,
        };
      }
    }

    steps.push('Поиск последнего платежа для повтора');
    const percentEarly = selection ? null : extractPercentAdjustment(userMessage);
    const asLastTime = /как в прошл|в прошлый раз/iu.test(userMessage);
    const hint = selection || percentEarly !== null || asLastTime
      ? undefined
      : extractCounterpartyHint(userMessage);

    let source: BankDocumentRecord | undefined;
    if (selection) {
      source = (await this.callBank(ctx, 'GET /api/v1/clients/{id}/documents', () =>
        this.source().getDocumentById(ctx.clientId, selection.sourceId),
      )) ?? undefined;
    } else {
      const rows = await this.callBank(ctx, 'GET /api/v1/clients/{id}/documents', () =>
        this.source().getDocuments(ctx.clientId, { statusId: 17041, limit: 100 }),
      );
      if (hint) {
        source = rows.find((d) =>
          matchesCounterparty(getAttr(d.attributes, 'COMMON_COLUMNS_CONTRAGENT'), hint),
        );
        if (source) steps.push(`В истории найден платёж №${source.id} получателю «${hint}».`);
      } else {
        source = rows[0];
      }
    }

    if (!source) {
      steps.push(hint ? `Платежей контрагенту «${hint}» не найдено` : 'Предыдущих платежей не найдено');
      return {
        text: hint
          ? `Не нашёл исполненных платежей контрагенту «${hint}» для повтора.`
          : 'Не нашёл предыдущих платежей для повтора.',
        blocks: [
          { type: 'text', text: 'Проверьте название контрагента или выберите операцию из списка.' },
          {
            type: 'actions',
            buttons: [
              {
                id: 'message:Покажи все операции',
                label: 'Показать все операции',
                style: 'primary',
                action: { type: 'message', text: 'Покажи все операции' },
              },
              {
                id: 'message:Покажи контрагентов',
                label: 'Список контрагентов',
                style: 'secondary',
                action: { type: 'message', text: 'Покажи контрагентов' },
              },
            ],
          },
        ],
        intent: 'repeat_payment',
        explainSteps: steps,
      };
    }

    const attrs = source.attributes;
    const recipientFields: Record<string, string> = {};
    const get = (k: string) => recipientFields[k] ?? getAttr(attrs, k);

    const cpName = get('COMMON_COLUMNS_CONTRAGENT');
    if (cpName) {
      const cps = await this.callBank(ctx, 'GET /api/v1/clients/{id}/counterparties', () =>
        this.source().getCounterparties(ctx.clientId),
      );
      const matches = cps.filter((c) => matchesCounterparty(c.name, cpName));
      if (selection?.account) {
        const recipient = findSelectedAccount(matches, selection.account);
        if (!recipient) {
          return {
            text:
              'Этот счёт не входит в список получателя из справочника. ' +
              'Выберите один из предложенных счетов ниже — так мы не отправим платёж на чужие реквизиты.',
            blocks: [],
            intent: 'repeat_payment',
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
              items: mapCounterparties(matches),
            },
          ],
          pendingAction: selectionId,
          pendingDocumentId: null,
          intent: 'repeat_payment',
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

    const today = new Date().toLocaleDateString('ru-BY');
    const draftAttrs = attrs
      .map((a) => {
        if (a.enumName === 'COMMON_COLUMNS_DOC_DATE') return { ...a, value: today };
        if (a.enumName === 'COMMON_COLUMNS_DATE_RECEIVED' || a.enumName === 'COMMON_COLUMNS_DATE_EXECUTION') {
          return null;
        }
        return { ...a };
      })
      .filter((a): a is BankDocumentAttr => a !== null);

    for (const [enumName, value] of Object.entries(recipientFields)) {
      const field = draftAttrs.find((attr) => attr.enumName === enumName);
      if (field) field.value = value;
      else draftAttrs.push({ enumName, value });
    }

    const sourceAmountRaw = getAttr(attrs, 'COMMON_COLUMNS_AMOUNT');
    const sourceKop = toKop(sourceAmountRaw);
    const percentAdj = selection ? null : extractPercentAdjustment(userMessage);
    let amountAfter = fromKop(sourceKop);
    let amountChanged = false;
    if (percentAdj !== null && sourceKop > 0) {
      const nextKop = addPercentKop(sourceKop, percentAdj);
      amountAfter = fromKop(nextKop);
      amountChanged = nextKop !== sourceKop;
      const amountField = draftAttrs.find((attr) => attr.enumName === 'COMMON_COLUMNS_AMOUNT');
      if (amountField) amountField.value = amountAfter;
      else draftAttrs.push({ enumName: 'COMMON_COLUMNS_AMOUNT', value: amountAfter });
      steps.push(
        `Сумма скорректирована на ${percentAdj > 0 ? '+' : ''}${percentAdj}%: ${sourceAmountRaw} → ${amountAfter} BYN`,
      );
    } else if (!selection) {
      const { amount, raw } = extractAmount(userMessage);
      if (amount !== null && Number.isFinite(amount) && amount > 0) {
        const nextKop = toKop(typeof amount === 'number' ? String(amount) : amount);
        amountAfter = fromKop(nextKop);
        amountChanged = nextKop !== sourceKop;
        const amountField = draftAttrs.find((attr) => attr.enumName === 'COMMON_COLUMNS_AMOUNT');
        if (amountField) amountField.value = amountAfter;
        else draftAttrs.push({ enumName: 'COMMON_COLUMNS_AMOUNT', value: amountAfter });
        steps.push(`Сумма взята из запроса пользователя: ${raw ?? amountAfter} BYN`);
      }
    }

    const purposeField = draftAttrs.find((a) => a.enumName === 'PAYMENT_PURPOSE');
    const repeatGuard = runPaymentGuards({
      iban: get('COMMON_COLUMNS_CONTRAGENT_ACCOUNT'),
      unp: get('COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER'),
      amount: amountAfter,
      purpose: purposeField?.value,
    });
    if (!repeatGuard.ok) {
      const failed = repeatGuard.checks.filter((c) => !c.ok);
      steps.push(...failed.map((c) => c.text));
      return {
        text: failed.map((c) => c.text).join(' '),
        blocks: [{
          type: 'explain',
          steps,
          facts: repeatGuard.checks.map((c) => c.text),
          assumptions: ['Черновик не создан, деньги не списаны.'],
        }],
        intent: 'repeat_payment',
        explainSteps: steps,
      };
    }
    if (purposeField && repeatGuard.purpose) purposeField.value = repeatGuard.purpose;

    const created = await this.callBank(ctx, 'POST /api/v1/clients/{id}/documents', () =>
      this.source().createPaymentDraft({ clientId: ctx.clientId, attributes: draftAttrs }),
    );
    steps.push(`Создан черновик платежа №${created.id}.`);

    const requisites: Record<string, string> = {
      'Документ': String(created.id),
      'Плательщик': `Клиент ${ctx.clientId}`,
      'Счёт плательщика': get('COMMON_COLUMNS_CUSTOMER_ACCOUNT'),
      'Получатель': get('COMMON_COLUMNS_CONTRAGENT'),
      'УНП получателя': get('COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER'),
      'Счёт получателя': get('COMMON_COLUMNS_CONTRAGENT_ACCOUNT'),
      'Банк получателя (BIC)': get('COMMON_COLUMNS_CONTRAGENT_BANK_BIC'),
      'Сумма': `${amountAfter} BYN`,
      'Назначение платежа': get('PAYMENT_PURPOSE'),
    };

    steps.push(`Черновик подготовлен по операции №${source.id} в пользу ${get('COMMON_COLUMNS_CONTRAGENT')}.`);

    const sourceDate = getAttr(attrs, 'COMMON_COLUMNS_DOC_DATE') || undefined;
    const formatMoney = (value: string) => formatByn(value);

    const diffBlock: AgentUiBlock = {
      type: 'payment_diff',
      id: `payment-diff-${created.id}`,
      title: amountChanged
        ? 'Повтор платежа с правками'
        : 'Повтор платежа без изменения суммы',
      documentId: created.id,
      sourceOperation: { id: source.id, date: sourceDate },
      needsConfirmation: true,
      fields: [
        {
          key: 'amount',
          label: 'Сумма',
          before: formatMoney(sourceAmountRaw || '0'),
          after: formatMoney(amountAfter),
          source: amountChanged
            ? (percentAdj !== null
              ? `правка пользователя (${percentAdj > 0 ? '+' : ''}${percentAdj}%)`
              : 'правка пользователя')
            : `из платежа №${source.id}`,
          status: amountChanged ? 'changed' : 'unchanged',
        },
        {
          key: 'counterparty',
          label: 'Получатель',
          after: get('COMMON_COLUMNS_CONTRAGENT') || '—',
          source: `из платежа №${source.id}`,
          status: 'unchanged',
        },
        {
          key: 'purpose',
          label: 'Назначение',
          after: get('PAYMENT_PURPOSE') || '—',
          source: `из платежа №${source.id}`,
          status: 'unchanged',
        },
        {
          key: 'account',
          label: 'Счёт получателя',
          after: get('COMMON_COLUMNS_CONTRAGENT_ACCOUNT') || '—',
          source: recipientFields.COMMON_COLUMNS_CONTRAGENT_ACCOUNT
            ? 'из справочника контрагентов'
            : `из платежа №${source.id}`,
          status: 'unchanged',
        },
      ],
    };

    const draftBlock: AgentUiBlock = {
      type: 'payment_draft',
      documentId: created.id,
      sourceOperation: { id: source.id, date: sourceDate },
      requisites,
      needsConfirmation: true,
    };

    const confirmHint = config.CONFIRM_TEXT_ENABLED
      ? 'Подтвердите кнопкой или скажите «Да» / «Нет». Без confirm и OTP деньги не уйдут.'
      : 'Нажмите кнопку подтверждения (или отмените кнопкой «Отмена» / словом «Нет»). Для отправки потребуется код подписи.';

    return {
      text: amountChanged
        ? `Подготовил повтор платежа с вашими правками по сумме. Изменения на карточке diff, реквизиты — ниже. ${confirmHint}`
        : `Подготовил черновик повторного платежа по найденной операции. Проверьте сумму и реквизиты на карточке. ${confirmHint}`,
      blocks: [
        diffBlock,
        draftBlock,
        { type: 'confirm_prompt', message: 'Отправить этот платёж?', pendingAction: `repeat:${source.id}` },
        {
          type: 'actions',
          title: 'Подтверждение',
          buttons: [
            { id: 'confirm', label: 'Да, отправить', style: 'primary', action: { type: 'confirm' } },
            { id: 'cancel', label: 'Отмена', style: 'danger', action: { type: 'cancel' } },
          ],
        },
        paymentDraftExplanation(requisites, steps, source.id),
      ],
      pendingAction: `repeat:${source.id}`,
      pendingDocumentId: created.id,
      intent: 'repeat_payment',
      explainSteps: steps,
    };
  }

  private async handleRunway(ctx: AiContext, query: string): Promise<AiResponse> {
    const today = minskIsoDay(new Date());
    const { horizonDays, requested, includeInflows } = runwayOptions(query, today);
    const bank = this.source();
    const accounts = deduplicateAccounts(await bank.getAccounts(ctx.clientId))
      .filter(({ currencyAlpha, balance }) => currencyAlpha === 'BYN' && balance.trim().length > 0);

    if (!accounts.length) {
      return { text: 'Не вижу доступного остатка на счетах в BYN, поэтому не могу оценить, на сколько хватит денег.', blocks: [], intent: 'runway' };
    }
    const openingKop = accounts.reduce((total, { balance }) => total + toKop(balance), 0);
    if (openingKop <= 0 && !includeInflows) {
      return { text: 'На счетах в BYN сейчас нет положительного общего остатка. Без поступлений денег на расходы уже не хватит.', blocks: [], intent: 'runway' };
    }
    const accountNumbers = new Set(accounts.map(({ iban }) => iban));
    const [documents, scheduled, expected] = await Promise.all([
      bank.getDocuments(ctx.clientId, { statusId: 17041, limit: 500 }),
      bank.getScheduledPayments(ctx.clientId),
      includeInflows ? bank.getScheduledInflows(ctx.clientId) : [],
    ]);
    const history = documents.flatMap(({ attributes }) => {
      const currency = getAttr(attributes, 'COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE');
      const account = getAttr(attributes, 'COMMON_COLUMNS_CUSTOMER_ACCOUNT');
      const execution = getAttr(attributes, 'COMMON_COLUMNS_DATE_EXECUTION').slice(0, 10);
      const date = docDateToIso(execution) ?? docDateToIso(getAttr(attributes, 'COMMON_COLUMNS_DOC_DATE'));
      const amountKop = toKop(getAttr(attributes, 'COMMON_COLUMNS_AMOUNT') || '0');
      return date && (currency ? currency === '933' : accountNumbers.has(account))
        ? [{ date, amountKop, counterparty: getAttr(attributes, 'COMMON_COLUMNS_CONTRAGENT') }]
        : [];
    });
    const onBynAccounts = (records: typeof scheduled) => records.flatMap(({ date, amount, counterpartyName, account }) =>
      accountNumbers.has(account)
        ? [{ date, amountKop: toKop(amount), counterparty: counterpartyName }]
        : []);
    const result = calculateRunway({
      today, openingKop, horizonDays, history, outflows: onBynAccounts(scheduled), inflows: onBynAccounts(expected),
    });
    const daysLabel = (days: number) => {
      const form = new Intl.PluralRules('ru').select(days);
      return `${days} ${form === 'one' ? 'день' : form === 'few' ? 'дня' : 'дней'}`;
    };
    const { shortfall, endingBalance, historyCount, typicalDaily, scheduledOutflow, scheduledInflow } = result;
    const canEstimate = historyCount > 0;
    const headline = shortfall
      ? shortfall.daysCovered
        ? `${canEstimate ? 'Примерно' : 'По плану'} ${daysLabel(shortfall.daysCovered)}`
        : 'Дефицит возможен сегодня'
      : canEstimate
        ? requested === horizonDays ? `Хватит на ${daysLabel(horizonDays)}` : `Не меньше ${daysLabel(horizonDays)}`
        : 'Мало данных о расходах';
    const riskDate = shortfall && formatMinskDate(new Date(shortfall.date + 'T00:00:00Z'));
    const detail = shortfall
      ? `Первый возможный дефицит — ${riskDate}. Не хватит примерно ${formatByn(shortfall.shortage)}.`
      : canEstimate
        ? `Расчётный остаток в конце периода — ${formatByn(endingBalance)}.`
        : 'По запланированным платежам дефицита на этом горизонте не видно, но для полной оценки нужна история расходов.';
    const assumptions = [
      `Обычные расходы оценены по исполненным платежам за последние ${HISTORY_DAYS} дней и учтены с завтрашнего дня.`,
      'Если по контрагенту есть запланированный платёж, на этот месяц используется сумма из плана.',
      includeInflows ? 'Ожидаемые поступления учтены по датам. Время операций внутри дня не учитывается.' : 'Будущие поступления не включены в расчёт.',
      ...(requested && requested > horizonDays ? [`Запрошенный период превышает горизонт расчёта в ${daysLabel(horizonDays)}.`] : []),
    ];
    const facts = [
      `Текущий остаток на счетах в BYN — ${formatByn(fromKop(openingKop))}.`,
      canEstimate
        ? `Средние расходы по истории — ${formatByn(typicalDaily)} в день. Учтено платежей: ${historyCount}.`
        : `За последние ${HISTORY_DAYS} дней не найдено исполненных платежей в BYN.`,
      `Запланированные платежи за период — ${formatByn(scheduledOutflow)}.`,
      ...(includeInflows ? [`Ожидаемые поступления за период — ${formatByn(scheduledInflow)}.`] : []),
    ];

    const answer = shortfall
      ? requested !== undefined && requested <= horizonDays
        ? `По оценке денег не хватит на весь запрошенный период. Возможный дефицит — ${riskDate}.`
        : `${headline}. Возможный дефицит — ${riskDate}.`
      : canEstimate
        ? `По оценке, денег хватит на ${daysLabel(horizonDays)}.`
        : detail;
    return {
      text: `${answer}${includeInflows ? ' С учётом ожидаемых поступлений.' : ' Оценка без будущих поступлений.'}`,
      blocks: [{ type: 'runway', horizonDays, headline, detail, facts, assumptions }],
      intent: 'runway', includeInflows,
      explainSteps: [...facts, ...assumptions],
    };
  }

  private async handleForecast(ctx: AiContext, query: string, steps: string[], followup: boolean): Promise<AiResponse> {
    const today = minskIsoDay(new Date());
    const previous = ctx.lastResult?.intent === 'forecast' ? ctx.lastResult : undefined;
    const monthly = monthlyExpense(query, previous?.monthlyExpense) ?? (followup ? previous?.monthlyExpense : undefined);
    const requestedStart = monthly ? monthlyExpenseStart(query, today) : undefined;
    if (requestedStart === null) {
      return { text: 'Укажите действительную дату начала ежемесячных платежей.', blocks: [], intent: 'clarify', preserveLastResult: true };
    }
    const monthlyStart = monthly ? requestedStart ?? (followup ? previous?.monthlyStart : undefined) ?? today : undefined;
    const { horizonDays, includeInflows } = runwayOptions(query + (monthly !== undefined && previous?.includeInflows ? ' с учётом поступлений' : ''), today, monthly !== undefined ? previous?.horizonDays ?? 30 : 30);
    const end = addDays(today, horizonDays - 1);
    const bank = this.source();
    const accounts = deduplicateAccounts(await bank.getAccounts(ctx.clientId))
      .filter((a) => a.currencyAlpha === 'BYN' && a.balance.trim().length > 0);
    if (!accounts.length) return { text: 'Не вижу остатка на счетах в BYN для расчёта прогноза.', blocks: [], intent: 'forecast' };
    const ibans = new Set(accounts.map(a => a.iban));
    const [scheduled, receipts] = await Promise.all([
      bank.getScheduledPayments(ctx.clientId),
      includeInflows ? bank.getScheduledInflows(ctx.clientId) : [],
    ]);
    const sumInPeriodKop = (records: typeof scheduled) => records.reduce((sum, record) =>
      ibans.has(record.account) && record.date >= today && record.date <= end
        ? sum + toKop(record.amount)
        : sum, 0);
    const openingKop = accounts.reduce((sum, account) => sum + toKop(account.balance), 0);
    const outflowKop = sumInPeriodKop(scheduled);
    const inflowKop = sumInPeriodKop(receipts);
    let payments = 0;
    let firstPayment: string | undefined;
    if (monthlyStart) {
      const start = new Date(monthlyStart + 'T00:00:00Z');
      for (let offset = 0; ; offset++) {
        const monthEnd = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + offset + 1, 0));
        monthEnd.setUTCDate(Math.min(start.getUTCDate(), monthEnd.getUTCDate()));
        const paymentDate = monthEnd.toISOString().slice(0, 10);
        if (paymentDate > end) break;
        if (paymentDate < today) continue;
        firstPayment ??= paymentDate;
        payments++;
      }
    }
    const monthlyKop = monthly !== undefined ? toKop(typeof monthly === 'number' ? String(monthly) : monthly) : 0;
    const extraKop = monthlyKop * payments;
    const projectedKop = openingKop - outflowKop + inflowKop - extraKop;
    const schedule = firstPayment
      ? `Первый платёж в прогнозе — ${formatMinskDate(new Date(firstPayment + 'T12:00:00Z'))}. Расходы ежемесячные, сверх уже запланированных.`
      : 'Дополнительные платежи начинаются за пределами периода прогноза.';
    const scenario = monthly ? ` За ${horizonDays} дней: ${payments} × ${formatByn(fromKop(monthlyKop))} = ${formatByn(fromKop(extraKop))} дополнительных расходов. ${schedule}` : monthly === 0 ? ' Дополнительные ежемесячные расходы исключены из сценария.' : '';
    const rationale = `По плану на ${formatMinskDate(new Date(end + 'T12:00:00Z'))} ${projectedKop < 0 ? 'не хватит' : 'останется'} ${formatByn(fromKop(Math.abs(projectedKop)))}.` + scenario;
    const facts = [`Текущий остаток — ${formatByn(fromKop(openingKop))}`, `Платежи за период — ${formatByn(fromKop(outflowKop))}`];
    if (includeInflows) facts.push(`Ожидаемые поступления — ${formatByn(fromKop(inflowKop))}`);
    const assumptions = ['Учтены известные платежи со счетов в BYN.', includeInflows ? 'Поступления ожидаются по графику.' : 'Будущие поступления исключены из расчёта.'];
    const gaps = [
      'Внутридневное время операций не моделируется.',
      ...(includeInflows ? [] : ['Будущие поступления не включены — фактический остаток может быть выше.']),
      'Курсы валют и не-BYN счета не входят в прогноз.',
    ];
    const formula = includeInflows
      ? 'projectedKop = openingKop - scheduledOutflowsKop + scheduledInflowsKop - monthlyExtraKop'
      : 'projectedKop = openingKop - scheduledOutflowsKop - monthlyExtraKop';
    steps.push('Сложены остатки на счетах в BYN.', `Учтён график с ${today} по ${end} включительно.`);
    if (monthly) {
      facts.push(`Дополнительные расходы — ${payments} × ${formatByn(fromKop(monthlyKop))} = ${formatByn(fromKop(extraKop))}.`);
      assumptions.push(schedule);
      steps.push('Дополнительные ежемесячные расходы вычтены из прогнозного остатка.');
    }
    if (monthly === 0) facts.push('Дополнительные ежемесячные расходы — 0 BYN.');
    return {
      text: rationale,
      blocks: withWhyButton([
        { type: 'forecast', horizonDays, projectedBalance: fromKop(projectedKop), rationale, facts, assumptions },
        {
          type: 'explain',
          steps,
          facts,
          assumptions,
          formula,
          gaps,
          decision: rationale,
        },
      ]),
      intent: 'forecast',
      includeInflows,
      monthlyExpense: monthly,
      monthlyStart,
      explainSteps: steps,
    };
  }

  private async handleCashflow(
    ctx: AiContext,
    userMessage: string,
    steps: string[],
  ): Promise<AiResponse> {
    steps.push('Построение календаря кэша с репетицией');

    const accs = await this.callBank(ctx, 'GET /api/v1/accounts/{accountNumber}/balance', () =>
      this.source().getAccounts(ctx.clientId),
    );
    const unique = deduplicateAccounts(accs).filter(a => a.currencyAlpha === 'BYN');
    if (!unique.length) return { text: 'Для календаря нужен остаток на счёте в BYN.', blocks: [], intent: 'cashflow' };
    const ibans = new Set(unique.map(a => a.iban));
    const today = minskIsoDay(new Date());
    const openingKop = unique.reduce((s, a) => s + toKop(a.balance), 0);
    const openingBalance = fromKop(openingKop);
    steps.push(`Стартовый баланс: ${fromKop(openingKop)} BYN`);

    const [outflows, inflows] = await Promise.all([
      this.source().getScheduledPayments(ctx.clientId),
      this.source().getScheduledInflows(ctx.clientId),
    ]);

    const events = [
      ...inflows.filter(row => ibans.has(row.account) && row.date >= today).map((row) => ({
        date: row.date,
        amount: fromKop(toKop(row.amount)),
        title: `${row.counterpartyName}: ${row.purpose}`,
        type: 'inflow' as const,
      })),
      ...outflows.filter(row => ibans.has(row.account) && row.date >= today).map((row) => ({
        date: row.date,
        amount: fromKop(toKop(row.amount)),
        title: `${row.counterpartyName}: ${row.purpose}`,
        type: 'outflow' as const,
      })),
    ];

    const rehearsal = rehearsalEdit(userMessage, ctx.lastResult?.rehearsal, today) ?? extractRehearsalFromText(userMessage, today);
    const recipient = userMessage.match(/(?:заплачу|оплачу|переведу)\s+([А-ЯЁ][а-яё]+)(?=\s)/u);
    if (rehearsal && recipient) rehearsal.title = recipient[1];
    if (rehearsal && rehearsal.date < today) return { text: 'Укажите сегодняшнюю или будущую дату для расчёта.', blocks: [], intent: 'cashflow' };
    if (!rehearsal && /репетиц|если/iu.test(userMessage)) {
      return { text: 'Какую сумму в BYN проверить на календаре? Например, «а если 500».', blocks: [], intent: 'cashflow' };
    }
    const month = (rehearsal?.date ?? today).slice(0, 7);

    const earlierEvents = events.filter(event => event.date.slice(0, 7) < month);
    const calendar = buildCashflowCalendar({
      fromDate: today,
      openingBalance: earlierEvents.reduce((sum, event) => sum + (event.type === 'inflow' ? event.amount : -event.amount), openingBalance),
      month,
      events,
      rehearsal,
    });
    steps.push(
      `Событий: ${events.length}` +
        (rehearsal ? `; репетиция ${rehearsal.amount} BYN на ${rehearsal.date}` : ''),
    );

    const riskText = calendar.riskDate ? calendar.summary : 'Риск-день не выделен.';
    const riskDay = calendar.days.find(day => day.date === calendar.riskDate);
    const isShortfall = Boolean(calendar.riskClosing && toKop(calendar.riskClosing) < 0);
    const explicitCalendar = /календар|cashflow|кэш|кеш/iu.test(userMessage);
    const collapsed = Boolean(rehearsal && !explicitCalendar);
    const movements = riskDay?.events.map(event =>
      `${event.title}: ${event.type === 'inflow' ? 'плюс' : 'минус'} ${event.amount} BYN`
    );

    return {
      text: rehearsal
        ? isShortfall
          ? `Нет, денег не хватит: ${calendar.summary} Расчёт по дням и репетиция — ниже.`
          : `Да, денег хватит: ${calendar.summary} При необходимости откройте расчёт по дням ниже.`
        : `Календарь кэша на ${month}. ${riskText}`,
      blocks: withWhyButton([
        {
          type: 'calendar_cashflow',
          title: `Календарь кэша · ${month}`,
          month,
          summary: calendar.summary,
          collapsed,
          days:
            calendar.days.filter((day) => day.events.length > 0 || day.risk).length > 0
              ? calendar.days.filter(
                  (day) => day.events.length > 0 || day.risk || Number(day.date.slice(-2)) % 5 === 1,
                )
              : calendar.days,
        },
        {
          type: 'explain',
          steps,
          facts: [
            `Текущий остаток на счетах в BYN — ${formatByn(openingBalance)}.`,
            ...riskDay?.events.filter((event) => event.type !== 'rehearsal').map((event) =>
              `${event.type === 'inflow' ? 'Ожидаемое поступление' : 'Запланированный платёж'}: ${event.title} — ${formatByn(event.amount)}.`
            ) ?? [],
          ],
          assumptions: rehearsal
            ? [`В прогноз добавлен гипотетический платёж на ${formatMinskDate(new Date(rehearsal.date + 'T12:00:00Z'))} в размере ${formatByn(rehearsal.amount)}.`]
            : ['Ожидаемые поступления и платежи учтены по плану.'],
        },
        {
          type: 'rehearsal_controls',
          title: 'Репетиция платежа',
          amount: String(rehearsal?.amount ?? 3000),
          date: rehearsal?.date ?? today,
          hint: 'Измените сумму и дату — пересчитаем риск-день',
          minAmount: '100',
          maxAmount: '50000',
          collapsed,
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
      rehearsal: rehearsal ?? undefined,
      riskExplanation: riskDay && `${riskDay.date}. В начале дня ${riskDay.opening} BYN. ${movements?.join('. ') || 'Движений по счёту нет'}. Остаток ${riskDay.closing} BYN.`,
      explainSteps: steps,
    };
  }

  private async handleManageRules(ctx: AiContext, userMessage: string, steps: string[]): Promise<AiResponse> {
    steps.push('Правила платежей через HTTP /api/v1/clients/{id}/rules');
    if (!ctx.authToken) {
      return {
        text: 'Для управления правилами нужен JWT сессии.',
        blocks: [],
        intent: 'manage_rules',
        explainSteps: steps,
      };
    }
    const { HttpBankClient, defaultBankBaseUrl } = await import('../bankClient/httpBank.js');
    const { config } = await import('../config.js');
    const bankPort = config.SERVICE_MODE === 'agent' ? config.BANK_PORT : config.PORT;
    const client = new HttpBankClient({
      baseUrl: config.BANK_BASE_URL ?? defaultBankBaseUrl(bankPort),
      getToken: () => ctx.authToken!,
      onCall: (meta) => {
        this.httpCalls.getStore()?.push(meta);
        ctx.onBankCall?.(meta);
      },
    });

    const pause = /пауза|приостанов/u.test(userMessage);
    const activate = /активируй|включи/u.test(userMessage);
    const ruleIdMatch = userMessage.match(/№?\s*(\d{1,8})/);
    if ((pause || activate) && ruleIdMatch) {
      const ruleId = Number(ruleIdMatch[1]);
      const path = `/api/v1/clients/${ctx.clientId}/rules/${ruleId}/${pause ? 'pause' : 'activate'}`;
      await client.request('POST', path);
      steps.push(`${pause ? 'Пауза' : 'Активация'} правила ${ruleId}`);
      return {
        text: pause
          ? `Правило №${ruleId} на паузе — авточерновики не создаются.`
          : `Правило №${ruleId} активировано — при наступлении даты ABS создаст черновик.`,
        blocks: withWhyButton([{ type: 'explain', steps, facts: [`POST ${path}`], assumptions: [] }]),
        intent: 'manage_rules',
        explainSteps: steps,
      };
    }

    const amount = extractAmount(userMessage);
    const hint = extractCounterpartyHint(userMessage);
    if (amount.raw && hint) {
      const accounts = await this.callBank(ctx, 'GET /api/v1/clients/{id}', () =>
        this.source().getAccounts(ctx.clientId),
      );
      const account = accounts.find((a) => a.currencyAlpha === 'BYN')?.iban;
      if (!account) {
        return { text: 'Нет счёта BYN для правила.', blocks: [], intent: 'manage_rules', explainSteps: steps };
      }
      const today = minskIsoDay(new Date());
      const body = {
        title: `Правило: ${hint}`,
        amount: fromKop(toKop(amount.raw.replace(',', '.'))),
        counterpartyName: hint,
        account,
        nextDate: today,
        intervalDays: 30,
      };
      const created = await client.request<{ id: number }>('POST', `/api/v1/clients/${ctx.clientId}/rules`, { body });
      steps.push(`Создано правило #${created.id}`);
      return {
        text: `Создал правило №${created.id}: ${formatByn(body.amount)} → «${hint}» каждые 30 дней с ${today}. Скажите «активируй правило ${created.id}» или «пауза правила ${created.id}».`,
        blocks: withWhyButton([{
          type: 'explain',
          steps,
          facts: [`POST /api/v1/clients/${ctx.clientId}/rules → id ${created.id}`],
          assumptions: ['Черновик появится после ABS tick, когда next_date ≤ сегодня и правило active.'],
        }]),
        intent: 'manage_rules',
        explainSteps: steps,
      };
    }

    const rules = await client.request<Array<{ id: number; title: string; active: boolean; nextDate: string; amount: string }>>(
      'GET',
      `/api/v1/clients/${ctx.clientId}/rules`,
    );
    steps.push(`Загружено правил: ${rules.length}`);
    if (!rules.length) {
      return {
        text: 'Правил пока нет. Пример: «Создай правило 500 BYN ООО Альфа».',
        blocks: [],
        intent: 'manage_rules',
        explainSteps: steps,
      };
    }
    return {
      text: `Ваши правила:\n${rules.map((r) => `№${r.id} ${r.active ? 'active' : 'paused'} ${r.amount} — ${r.title}, next ${r.nextDate}`).join('\n')}`,
      blocks: withWhyButton([{
        type: 'explain',
        steps,
        facts: rules.map((r) => `GET rules #${r.id} ${r.active ? 'active' : 'paused'}`),
        assumptions: [],
      }]),
      intent: 'manage_rules',
      explainSteps: steps,
    };
  }

  private async handleCounterpartyProfile(ctx: AiContext, userMessage: string, steps: string[]): Promise<AiResponse> {
    steps.push('Загрузка справочника контрагентов и истории операций');
    const [cps, docs] = await Promise.all([
      this.callBank(ctx, 'GET /api/v1/clients/{id}/counterparties', () => this.source().getCounterparties(ctx.clientId)),
      this.callBank(ctx, 'GET /api/v1/clients/{id}/documents', () => this.source().getDocuments(ctx.clientId, { statusId: 17041, limit: 500 })),
    ]);

    if (!cps.length) {
      return {
        text: 'В справочнике пока нет контрагентов для карточки.',
        blocks: [],
        intent: 'counterparty_profile',
        explainSteps: steps,
      };
    }

    const bynDocs = docs.filter((d) => {
      const curr = getAttr(d.attributes, 'COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE');
      return !curr || curr === '933';
    });

    const hint = extractCounterpartyHint(userMessage);
    let chosen: BankCounterpartyRecord | undefined;
    if (hint) {
      const matched = cps.filter((c) => matchesCounterparty(c.name, hint));
      const uniqueNames = new Set(matched.map((c) => c.name.trim().toLowerCase()));
      if (uniqueNames.size > 1) {
        steps.push(`Найдено ${uniqueNames.size} контрагента по запросу «${hint}»`);
        return {
          text: `Найдено несколько контрагентов по запросу «${hint}». Уточните название для карточки 360°:`,
          blocks: withWhyButton([{ type: 'counterparties', items: mapCounterparties(matched) }]),
          intent: 'counterparty_profile',
          explainSteps: steps,
        };
      }
      chosen = matched[0];
      if (!chosen) {
        steps.push(`Контрагент «${hint}» не найден в справочнике`);
        return {
          text: `Контрагент «${hint}» не найден в справочнике. Выберите получателя из списка:`,
          blocks: withWhyButton([{ type: 'counterparties', items: mapCounterparties(cps.slice(0, 6)) }]),
          intent: 'counterparty_profile',
          explainSteps: steps,
        };
      }
    } else {
      const totalsKop = new Map<string, number>();
      for (const d of bynDocs) {
        const name = getAttr(d.attributes, 'COMMON_COLUMNS_CONTRAGENT').trim().toLowerCase();
        if (!name) continue;
        totalsKop.set(name, (totalsKop.get(name) ?? 0) + toKop(getAttr(d.attributes, 'COMMON_COLUMNS_AMOUNT') || '0'));
      }
      let bestCp = cps[0]!;
      let bestKop = -1;
      for (const cp of cps) {
        const total = totalsKop.get(cp.name.trim().toLowerCase()) ?? 0;
        if (total > bestKop) {
          bestKop = total;
          bestCp = cp;
        }
      }
      chosen = bestCp;
    }

    const cpDocs = bynDocs
      .filter((d) => matchesCounterparty(getAttr(d.attributes, 'COMMON_COLUMNS_CONTRAGENT'), chosen.name))
      .sort((a, b) => {
        const da = docDateToIso(getAttr(a.attributes, 'COMMON_COLUMNS_DOC_DATE')) ?? '';
        const db = docDateToIso(getAttr(b.attributes, 'COMMON_COLUMNS_DOC_DATE')) ?? '';
        return db.localeCompare(da) || b.id - a.id;
      });

    let totalPaidKop = 0;
    for (const d of cpDocs) {
      totalPaidKop += toKop(getAttr(d.attributes, 'COMMON_COLUMNS_AMOUNT') || '0');
    }
    const paymentsCount = cpDocs.length;
    const avgCheckKop = paymentsCount > 0 ? Math.round(totalPaidKop / paymentsCount) : 0;
    const latest = cpDocs[0];
    const latestKop = latest ? toKop(getAttr(latest.attributes, 'COMMON_COLUMNS_AMOUNT') || '0') : 0;
    const docsWithAccount = cpDocs
      .map((d) => (getAttr(d.attributes, 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT') || getAttr(d.attributes, 'PAYDOC_RECEIVER_ACCOUNT')).trim())
      .filter(Boolean);
    const matchedPayments = docsWithAccount.filter((acc) => acc === chosen.account.trim()).length;
    const ibanCheck = cpDocs.length === 0
      ? {
          status: 'new_account' as const,
          label: 'Новый контрагент — платежей на этот счёт ещё не было',
          matchedPayments: 0,
        }
      : matchedPayments > 0
        ? {
            status: 'verified' as const,
            label: `Счёт подтверждён · совпадает с ${matchedPayments} прошлыми платежами`,
            matchedPayments,
          }
        : docsWithAccount.length > 0
          ? {
              status: 'changed' as const,
              label: 'Внимание: счёт отличается от прошлых платежей — сверьте с поставщиком',
              matchedPayments: 0,
            }
          : {
              status: 'new_account' as const,
              label: 'Реквизиты взяты из справочника контрагентов',
              matchedPayments: 0,
            };

    steps.push(`Собрано досье по ${chosen.name}: платежей ${paymentsCount}, оборот ${formatByn(fromKop(totalPaidKop))}`);

    return {
      text: paymentsCount > 0
        ? `Досье ${chosen.name}: ${paymentsCount} платёж(ей) на ${formatByn(fromKop(totalPaidKop))}.`
        : `Досье ${chosen.name}: исполненных платежей пока нет.`,
      blocks: withWhyButton([
        {
          type: 'counterparty_profile',
          name: chosen.name,
          unp: chosen.unp,
          account: chosen.account,
          bank: chosen.bank,
          bic: chosen.bic,
          totalPaidByn: formatByn(fromKop(totalPaidKop)),
          paymentsCount,
          avgCheckByn: formatByn(fromKop(avgCheckKop)),
          lastPaymentDate: latest ? (getAttr(latest.attributes, 'COMMON_COLUMNS_DOC_DATE') || undefined) : undefined,
          lastPaymentId: latest?.id,
          lastPaymentAmountByn: latest ? formatByn(fromKop(latestKop)) : undefined,
          lastPurpose: latest ? (getAttr(latest.attributes, 'PAYMENT_PURPOSE') || undefined) : undefined,
          ibanCheck,
        },
        {
          type: 'actions',
          buttons: [
            ...(paymentsCount === 0 ? [{
              id: `message:Повтори последний платёж ${chosen.name}`,
              label: 'Повторить платёж',
              style: 'primary' as const,
              action: { type: 'message' as const, text: `Повтори последний платёж ${chosen.name}` },
            }] : []),
            {
              id: 'message:Сравни периоды расходов',
              label: 'Сравнить периоды',
              style: 'secondary',
              action: { type: 'message', text: 'Сравни периоды расходов' },
            },
          ],
        },
      ]),
      intent: 'counterparty_profile',
      explainSteps: steps,
    };
  }

  private async handlePeriodCompare(ctx: AiContext, steps: string[]): Promise<AiResponse> {
    steps.push('Сбор исполненных платежей для сравнения периодов');
    const docs = await this.callBank(ctx, 'GET /api/v1/clients/{id}/documents', () =>
      this.source().getDocuments(ctx.clientId, { statusId: 17041, limit: 500 }),
    );
    const dated = docs
      .map((d) => {
        const curr = getAttr(d.attributes, 'COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE');
        const iso = docDateToIso(getAttr(d.attributes, 'COMMON_COLUMNS_DOC_DATE'));
        const kop = toKop(getAttr(d.attributes, 'COMMON_COLUMNS_AMOUNT') || '0');
        const cp = getAttr(d.attributes, 'COMMON_COLUMNS_CONTRAGENT') || 'Прочее';
        return { curr, iso, kop, cp };
      })
      .filter((row) => (!row.curr || row.curr === '933') && row.iso && row.kop > 0)
      .sort((a, b) => b.iso!.localeCompare(a.iso!));

    if (dated.length < 2) {
      return {
        text: 'Для сравнения периодов нужно минимум два исполненных платежа в BYN.',
        blocks: withWhyButton([]),
        intent: 'period_compare',
        explainSteps: steps,
      };
    }

    const latestIso = dated[0]!.iso!;
    const currentFrom = addDays(latestIso, -29);
    const prevFrom = addDays(currentFrom, -30);
    let currentRows = dated.filter((r) => r.iso! >= currentFrom);
    let previousRows = dated.filter((r) => r.iso! >= prevFrom && r.iso! < currentFrom);
    let currentLabel = `${currentFrom.slice(5)} — ${latestIso.slice(5)}`;
    let previousLabel = `${prevFrom.slice(5)} — ${addDays(currentFrom, -1).slice(5)}`;

    if (previousRows.length === 0) {
      const mid = Math.ceil(dated.length / 2);
      currentRows = dated.slice(0, mid);
      previousRows = dated.slice(mid);
      const cMin = currentRows[currentRows.length - 1]!.iso!.slice(5);
      const cMax = currentRows[0]!.iso!.slice(5);
      const pMin = previousRows[previousRows.length - 1]!.iso!.slice(5);
      const pMax = previousRows[0]!.iso!.slice(5);
      currentLabel = cMin === cMax ? cMax : `${cMin} — ${cMax}`;
      previousLabel = pMin === pMax ? pMax : `${pMin} — ${pMax}`;
    }

    const sumKop = (rows: typeof dated) => rows.reduce((s, r) => s + r.kop, 0);
    const currentTotalKop = sumKop(currentRows);
    const previousTotalKop = sumKop(previousRows);
    const deltaKop = currentTotalKop - previousTotalKop;
    const deltaPercent = previousTotalKop > 0
      ? Math.round((deltaKop * 100) / previousTotalKop)
      : (currentTotalKop > 0 ? 100 : 0);
    const direction: 'up' | 'down' | 'flat' = deltaKop > 0 ? 'up' : deltaKop < 0 ? 'down' : 'flat';

    const byCp = new Map<string, { cur: number; prev: number }>();
    for (const r of currentRows) {
      const entry = byCp.get(r.cp) ?? { cur: 0, prev: 0 };
      entry.cur += r.kop;
      byCp.set(r.cp, entry);
    }
    for (const r of previousRows) {
      const entry = byCp.get(r.cp) ?? { cur: 0, prev: 0 };
      entry.prev += r.kop;
      byCp.set(r.cp, entry);
    }

    const items = [...byCp.entries()]
      .sort((a, b) => (b[1].cur + b[1].prev) - (a[1].cur + a[1].prev))
      .slice(0, 5)
      .map(([label, { cur, prev }]) => {
        const dPct = prev > 0 ? Math.round(((cur - prev) * 100) / prev) : (cur > 0 ? 100 : 0);
        return {
          label: label.slice(0, 26),
          currentByn: formatByn(fromKop(cur)),
          previousByn: formatByn(fromKop(prev)),
          deltaPercent: dPct,
        };
      });

    const absDeltaStr = formatByn(fromKop(Math.abs(deltaKop)));
    const sign = deltaKop > 0 ? '+' : deltaKop < 0 ? '−' : '';
    const summary = direction === 'flat'
      ? `Расходы не изменились по сравнению с прошлым отрезком (${formatByn(fromKop(currentTotalKop))}).`
      : direction === 'up'
        ? `Расходы выросли на ${absDeltaStr} (+${deltaPercent}%): ${currentRows.length} оп. против ${previousRows.length} оп. ранее.`
        : `Расходы снизились на ${absDeltaStr} (${deltaPercent}%): ${currentRows.length} оп. против ${previousRows.length} оп. ранее.`;

    steps.push(`Текущий период (${currentLabel}): ${formatByn(fromKop(currentTotalKop))}`, `Предыдущий период (${previousLabel}): ${formatByn(fromKop(previousTotalKop))}`);

    return {
      text: summary,
      blocks: withWhyButton([
        {
          type: 'period_compare',
          title: 'Сравнение периодов расходов',
          currentLabel,
          previousLabel,
          currentTotalByn: formatByn(fromKop(currentTotalKop)),
          previousTotalByn: formatByn(fromKop(previousTotalKop)),
          deltaByn: `${sign}${absDeltaStr}`,
          deltaPercent,
          direction,
          summary,
          items,
        },
        {
          type: 'actions',
          buttons: [
            {
              id: 'message:Покажи расходы',
              label: 'Все расходы',
              style: 'secondary',
              action: { type: 'message', text: 'Покажи расходы' },
            },
            {
              id: 'message:Налоговый чеклист ИП',
              label: 'Налоговый чеклист',
              style: 'primary',
              action: { type: 'message', text: 'Налоговый чеклист ИП' },
            },
          ],
        },
      ]),
      intent: 'period_compare',
      explainSteps: steps,
    };
  }

  private async handleObligationsChecklist(ctx: AiContext, userMessage: string, steps: string[]): Promise<AiResponse> {
    steps.push('Проверка остатков BYN, истории расходов и графика списаний');
    const bank = this.source();
    const [accs, docs, scheduled] = await Promise.all([
      this.callBank(ctx, 'GET /api/v1/clients/{id}/accounts', () => bank.getAccounts(ctx.clientId)),
      this.callBank(ctx, 'GET /api/v1/clients/{id}/documents', () => bank.getDocuments(ctx.clientId, { statusId: 17041, limit: 200 })),
      bank.getScheduledPayments(ctx.clientId),
    ]);

    const bynAccs = deduplicateAccounts(accs).filter((a) => a.currencyAlpha === 'BYN');
    const balanceKop = bynAccs.reduce((sum, a) => sum + toKop(a.balance || '0'), 0);
    const today = minskIsoDay(new Date());

    const bynDocs = docs.filter((d) => {
      const curr = getAttr(d.attributes, 'COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE');
      return !curr || curr === '933';
    });
    const recentTurnoverKop = bynDocs.slice(0, 10).reduce((s, d) => s + toKop(getAttr(d.attributes, 'COMMON_COLUMNS_AMOUNT') || '0'), 0);
    const pctMatch = /(\d{1,2})\s*%/u.exec(userMessage);
    const taxPct = pctMatch ? Math.min(50, Math.max(1, Number(pctMatch[1]))) : 6;
    const taxKop = Math.max(toKop('420.00'), Math.round((recentTurnoverKop * taxPct) / 100));
    const fsznKop = Math.max(toKop('285.00'), Math.round(taxKop * 0.65));

    const candidates: Array<{
      id: string;
      title: string;
      counterparty: string;
      dueDate: string;
      kop: number;
      category: 'tax' | 'social' | 'rent' | 'supplier';
    }> = [
      {
        id: 'obl-tax',
        title: pctMatch ? `Налоговый резерв (${taxPct}%)` : 'Налог УСН (6%)',
        counterparty: 'ИМНС по г. Минску',
        dueDate: addDays(today, 7),
        kop: taxKop,
        category: 'tax',
      },
      {
        id: 'obl-fszn',
        title: 'Взносы в ФСЗН',
        counterparty: 'ФСЗН',
        dueDate: addDays(today, 14),
        kop: fsznKop,
        category: 'social',
      },
    ];

    const scheduledUpcoming = scheduled
      .filter((s) => s.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 2);
    for (const s of scheduledUpcoming) {
      candidates.push({
        id: `obl-sched-${s.id}`,
        title: s.purpose || 'Регулярный платёж',
        counterparty: s.counterpartyName,
        dueDate: s.date,
        kop: toKop(s.amount || '0'),
        category: /аренд/iu.test(s.purpose) ? 'rent' : 'supplier',
      });
    }

    if (scheduledUpcoming.length === 0 && bynDocs.length > 0) {
      const topDoc = bynDocs[0]!;
      const cp = getAttr(topDoc.attributes, 'COMMON_COLUMNS_CONTRAGENT') || 'Поставщик';
      const kop = toKop(getAttr(topDoc.attributes, 'COMMON_COLUMNS_AMOUNT') || '0');
      if (kop > 0) {
        candidates.push({
          id: `obl-cp-${topDoc.id}`,
          title: getAttr(topDoc.attributes, 'PAYMENT_PURPOSE') || 'Оплата поставщику',
          counterparty: cp,
          dueDate: addDays(today, 10),
          kop,
          category: /аренд/iu.test(getAttr(topDoc.attributes, 'PAYMENT_PURPOSE')) ? 'rent' : 'supplier',
        });
      }
    }

    candidates.sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    let remainingKop = balanceKop;
    const tightThresholdKop = Math.round(balanceKop * 0.15);
    const items = candidates.map((item) => {
      remainingKop -= item.kop;
      const status: 'covered' | 'tight' | 'shortfall' = remainingKop < 0
        ? 'shortfall'
        : remainingKop < tightThresholdKop
          ? 'tight'
          : 'covered';
      const amountByn = formatByn(fromKop(item.kop));
      const draftPrompt = item.category === 'tax' || item.category === 'social'
        ? `Переведи ${item.counterparty} ${fromKop(item.kop)} BYN за ${item.title}`
        : `Повтори последний платёж ${item.counterparty}`;
      return {
        id: item.id,
        title: item.title,
        counterparty: item.counterparty,
        dueDate: formatMinskDate(new Date(item.dueDate + 'T12:00:00Z')),
        amountByn,
        category: item.category,
        status,
        draftPrompt,
      };
    });

    const totalObligationsKop = candidates.reduce((s, c) => s + c.kop, 0);
    const shortfallKop = Math.max(0, totalObligationsKop - balanceKop);
    const coveragePercent = totalObligationsKop > 0
      ? Math.min(100, Math.round((balanceKop * 100) / totalObligationsKop))
      : 100;

    steps.push(
      `Доступно на счетах BYN: ${formatByn(fromKop(balanceKop))}`,
      `Сумма обязательных платежей: ${formatByn(fromKop(totalObligationsKop))} (покрытие ${coveragePercent}%)`,
    );

    return {
      text: shortfallKop > 0
        ? `Чеклист обязательных платежей ИП на ${formatByn(fromKop(totalObligationsKop))}. Текущего остатка не хватает на ${formatByn(fromKop(shortfallKop))} — отмечено в чеклисте.`
        : `Чеклист обязательных платежей ИП на ${formatByn(fromKop(totalObligationsKop))}: текущий остаток ${formatByn(fromKop(balanceKop))} полностью покрывает все ближайшие списания.`,
      blocks: withWhyButton([
        {
          type: 'obligations_checklist',
          title: 'Обязательные платежи ИП',
          balanceByn: formatByn(fromKop(balanceKop)),
          totalObligationsByn: formatByn(fromKop(totalObligationsKop)),
          coveragePercent,
          shortfallByn: shortfallKop > 0 ? formatByn(fromKop(shortfallKop)) : undefined,
          items,
        },
        {
          type: 'actions',
          buttons: [
            {
              id: 'message:Покажи календарь кэша',
              label: 'Календарь кэша',
              style: 'secondary',
              action: { type: 'message', text: 'Покажи календарь кэша' },
            },
            {
              id: 'message:Прогноз на 30 дней',
              label: 'Прогноз на 30 дней',
              style: 'secondary',
              action: { type: 'message', text: 'Прогноз на 30 дней' },
            },
          ],
        },
      ]),
      intent: 'obligations_checklist',
      explainSteps: steps,
    };
  }

  private async handleWhereMoney(ctx: AiContext, steps: string[]): Promise<AiResponse> {
    steps.push('Поиск платежей в рабочих статусах (черновик / на подписи / принят / отказ)');
    const rows = await this.callBank(ctx, 'GET /api/v1/clients/{id}/documents', () =>
      this.source().getDocuments(ctx.clientId, { limit: 80 }),
    );
    const interesting = new Set([0, 17010, 17015, 17020, 17041, 17060]);
    const tracked = rows
      .filter((doc) => interesting.has(doc.statusId))
      .slice(0, 12);

    if (!tracked.length) {
      return {
        text: 'Сейчас нет платежей в рабочих статусах — исполненные и отменённые не резервируют средства.',
        blocks: withWhyButton([{
          type: 'explain',
          steps,
          facts: ['В истории нет платежей, подходящих под условия поиска.'],
          assumptions: ['Резерв отмечается для платежей, которые готовы к подписанию, ждут подписи или приняты банком.'],
        }]),
        intent: 'where_money',
        explainSteps: steps,
      };
    }

    const statusLabel: Record<number, string> = {
      0: 'Черновик',
      17010: 'Готов к подписанию',
      17015: 'На подписи',
      17020: 'Принят банком',
      17041: 'Исполнен',
      17060: 'Отвергнут',
    };
    const reserved = new Set([17010, 17015, 17020]);
    const items = tracked.map((doc) => {
      const amount = getAttr(doc.attributes, 'COMMON_COLUMNS_AMOUNT');
      const cp = getAttr(doc.attributes, 'COMMON_COLUMNS_CONTRAGENT');
      const hold = reserved.has(doc.statusId) ? 'резерв/в обработке' : 'не резервирует';
      return {
        id: doc.id,
        date: getAttr(doc.attributes, 'COMMON_COLUMNS_DOC_DATE') || undefined,
        amount: amount || undefined,
        counterparty: cp || undefined,
        purpose: `${statusLabel[doc.statusId] ?? doc.statusName} · ${hold}`,
        source: `doc #${doc.id}`,
      };
    });
    steps.push(`Найдено документов: ${items.length}`);
    const facts = items.slice(0, 5).map((item) =>
      `#${item.id}: ${item.purpose}${item.amount ? `, ${item.amount} BYN` : ''}${item.counterparty ? ` → ${item.counterparty}` : ''}`,
    );
    return {
      text: `Вот где сейчас деньги по платежам: ${items.length} документ(ов) в рабочих статусах. Резерв отмечен у «готов / на подписи / принят».`,
      blocks: withWhyButton([
        { type: 'operations', title: 'Где мои деньги', items },
        {
          type: 'explain',
          steps,
          facts,
          assumptions: [
            'Таймлайн: черновик → готов к подписанию → OTP/подпись → принят банком → исполнен.',
            'Отозвать можно до подписи (Отмена в чате); повторить — фразой «повтори платёж».',
          ],
        },
        {
          type: 'actions',
          title: 'Что дальше?',
          buttons: [
            {
              id: 'message:Повтори последний платёж',
              label: 'Повторить платёж',
              style: 'primary',
              action: { type: 'message', text: 'Повтори последний платёж' },
            },
            {
              id: 'message:Покажи все операции',
              label: 'Все операции',
              style: 'secondary',
              action: { type: 'message', text: 'Покажи все операции' },
            },
          ],
        },
      ]),
      intent: 'where_money',
      explainSteps: steps,
    };
  }

  private handleExplain(ctx: AiContext): AiResponse {
    const { steps = [], facts = [], assumptions = [] } = ctx.lastResult ?? {};
    if (!steps.length && !facts.length && !assumptions.length) {
      return { text: 'Какой результат разобрать? Уточните, какая сумма или операция вызвала вопрос.', blocks: [], intent: 'explain' };
    }
    return {
      text: 'Вот как получился предыдущий результат.',
      blocks: [{ type: 'explain', steps, facts, assumptions }],
      intent: 'explain',
    };
  }

  private handleClarify(_userMessage: string, steps: string[], history: AiMessage[] = []): AiResponse {
    const last = lastBankingUserIntent(history);
    const text = last === 'balance'
      ? 'После баланса могу разобрать расходы, операции или подготовить повтор платежа. Что сделаем?'
      : last === 'expenses'
        ? 'После расходов могу показать операции, баланс или подготовить платёж. Уточните следующий шаг.'
        : last === 'search_ops'
          ? 'Могу уточнить поиск, показать баланс или расходы, либо подготовить повтор платежа.'
          : last === 'forecast' || last === 'runway' || last === 'cashflow'
            ? 'Продолжим с прогнозом или календарём — либо перейдём к балансу, расходам или платежу. Что нужно?'
            : last === 'create_payment' || last === 'repeat_payment'
              ? 'Уточните получателя и сумму или выберите действие ниже — могу также показать баланс и операции.'
              : 'Уточните запрос. Могу показать баланс, расходы, операции, прогноз или подготовить платёж (укажите получателя и сумму).';
    steps.push(last
      ? 'Запрос уточнён с учётом предыдущего ответа.'
      : 'Не удалось определить однозначный запрос — предложено уточнение');
    return {
      text,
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

function mapCounterparties(cps: BankCounterpartyRecord[]) {
  return cps.map((c) => ({
    counterparty_id: c.id,
    name: c.name,
    unp: c.unp,
    account: c.account,
    bank: c.bank,
    bic: c.bic,
  }));
}
