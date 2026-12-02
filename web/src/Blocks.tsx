import { Fragment, useEffect, useState, type CSSProperties } from "react";
import {
  bankActivityLabel,
  bankActivityResult,
  documentStatusIds,
  formatByn,
  type AgentAction,
  type AgentUiBlock,
  type AgentUiButton,
  type CashflowDay,
} from "@vadarod/shared";
import { calculatePaymentRehearsal, paymentRehearsalAmount, paymentRehearsalPeriod } from "./paymentRehearsal";
import {
  AuditReceiptBlock,
  BatchQueueBlock,
  FraudXrayBlock,
  MemoryStatusBlock,
  RescuePlansBlock,
} from "./KillerBlocks";

type PaymentRehearsal = Omit<Extract<AgentUiBlock, { type: "payment_rehearsal_demo" }>, "type">;

export type UiActionEvent = {
  actionId: string;
  action: AgentAction;
  payload?: Record<string, unknown>;
};

type Props = {
  blocks: AgentUiBlock[];
  disabled?: boolean;
  onPaymentRehearsalChange?: (changes: Partial<PaymentRehearsal>) => void;
  onConfirm?: () => void;
  onCancel?: () => void;
  onOtp?: (code: string) => void;
  activeRecipientSelection?: string;
  onCancelRecipientSelection?: () => void;
  onUiAction?: (event: UiActionEvent) => void;
};

export function Blocks({
  blocks, disabled, onPaymentRehearsalChange, onConfirm, onCancel, onOtp, onUiAction, activeRecipientSelection, onCancelRecipientSelection,
}: Props) {
  const calendar = blocks.find((block) => block.type === "calendar_cashflow");
  const calculation = blocks.find((block) => block.type === "forecast" || block.type === "runway");
  const hasConfirmPrompt = blocks.some((block) => block.type === "confirm_prompt");
  const hasActionsConfirm = blocks.some(
    (block) => block.type === "actions" && block.buttons.some((button) => button.action.type === "confirm"),
  );
  const cancel = onCancel && (
    <button className="secondary" type="button" onClick={onCancel} disabled={disabled}>Отменить платёж</button>
  );

  function fireButton(button: AgentUiButton) {
    if (button.action.type === "confirm") {
      onConfirm?.();
      return;
    }
    if (button.action.type === "cancel") {
      onCancel?.();
      return;
    }
    onUiAction?.({ actionId: button.id, action: button.action });
  }

  function renderBlock(block: AgentUiBlock, key: string) {
    switch (block.type) {
      case "text":
        return <div className="block" key={key}>{block.text}</div>;
      case "sources":
        return (
          <section className="block block-card source-links" key={key} aria-label="Официальные источники">
            <h3>Официальные источники</h3>
            <ul>
              {block.items.filter(({ url }) => url.startsWith("https://")).map(({ title, url }) => (
                <li key={url}><a href={url} target="_blank" rel="noopener noreferrer">{title}</a></li>
              ))}
            </ul>
          </section>
        );
      case "operations":
        return (
          <section className="block block-card" key={key}>
            <div className="block-head">
              <h3>{block.title || "Найденные операции"}</h3>
              <span className="block-pill">{block.items.length}</span>
            </div>
            {block.items.length === 0 ? <p className="muted">Операции не найдены.</p> : (
              <ul className="chat-operations">
                {block.items.map((item) => (
                  <li key={item.id}>
                    <div className="chat-op-top">
                      <strong>{item.counterparty || "Платёж"}</strong>
                      {item.amount && <span className="chat-amount">{formatByn(item.amount)}</span>}
                    </div>
                    <div className="muted">Операция №{item.id}{item.date ? ` · ${item.date}` : ""}</div>
                    {item.purpose && <div className="chat-op-purpose">{item.purpose}</div>}
                    {item.source && <small className="chat-op-source">Источник — {item.source === "bank.mock/documents" ? "Демо-банк" : item.source}</small>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      case "payment_draft": {
        const amountKey = Object.keys(block.requisites).find((k) => k.toLowerCase().includes("сумм"));
        const amountVal = amountKey ? block.requisites[amountKey] : undefined;
        const otherRequisites = Object.entries(block.requisites).filter(([label]) => label !== amountKey);
        return (
          <section className="block block-card draft-card" key={key}>
            <div className="block-head">
              <h3>Подтверждение платежа</h3>
              <span className="block-pill">{block.needsConfirmation ? "Шаг 1 из 2" : "Черновик"}</span>
            </div>
            {amountVal && (
              <div className="draft-hero-amount">
                <span className="muted">{amountKey}</span>
                <strong>{amountVal}</strong>
              </div>
            )}
            {block.sourceOperation && (
              <p className="chat-source">
                <strong>Исходная операция №{block.sourceOperation.id}</strong>
                {block.sourceOperation.date && <span>от {block.sourceOperation.date}</span>}
              </p>
            )}
            <dl className="chat-requisites">
              {otherRequisites.map(([label, value]) => (
                <div key={label} className="chat-req-row">
                  <dt className="muted">{label}</dt>
                  <dd>{value || "—"}</dd>
                </div>
              ))}
            </dl>
            {block.needsConfirmation && (
              <p className="draft-safety">Проверьте реквизиты. Для отправки потребуется код подписи.</p>
            )}
            {block.needsConfirmation && !hasConfirmPrompt && !hasActionsConfirm && onConfirm && (
              <div className="chat-actions draft-actions">
                <button className="primary" type="button" onClick={onConfirm} disabled={disabled}>Перейти к подписанию</button>
                {onCancel && (
                  <button className="secondary" type="button" onClick={onCancel} disabled={disabled}>Отменить</button>
                )}
              </div>
            )}
          </section>
        );
      }
      case "balance":
        return (
          <section className="block block-card" key={key}>
            <div className="block-head">
              <h3>Баланс счетов</h3>
              <span className="block-pill">{block.accounts.length}</span>
            </div>
            {block.accounts.length === 0 ? <p className="muted">Счета не найдены.</p> : (
              <ul className="chat-balance-list">{block.accounts.map((account) => (
                <li key={account.accountNumber}>
                  <span className="muted">Счёт · {account.accountNumber.slice(-8)}</span>
                  <strong>
                    {account.currency.alphaCode === "BYN"
                      ? formatByn(account.balance)
                      : `${account.balance} ${account.currency.alphaCode}`}
                  </strong>
                </li>
              ))}</ul>
            )}
          </section>
        );
      case "forecast":
        return (
          <section className="block block-card forecast-card" key={key}>
            <div className="block-head">
              <h3>Прогноз остатка</h3>
              <span className="block-pill">{block.horizonDays} дн.</span>
            </div>
            <strong className="forecast-kpi">{formatByn(block.projectedBalance)}</strong>
            <p className="forecast-rationale">{block.rationale}</p>
            <ExplanationDetails facts={block.facts} assumptions={block.assumptions} />
            <p className="calc-trust-badge">Расчёт кодом · без LLM</p>
          </section>
        );
      case "runway":
        return (
          <section className="block block-card forecast-card" key={key} aria-label="На сколько хватит денег">
            <div className="block-head">
              <h3>На сколько хватит денег</h3>
              <span className="block-pill" title="Горизонт расчёта">{block.horizonDays} дн.</span>
            </div>
            <strong className="forecast-kpi">{block.headline}</strong>
            <p className="forecast-rationale">{block.detail}</p>
            <details className="runway-method">
              <summary>Как посчитано</summary>
              <ExplanationDetails facts={block.facts} assumptions={block.assumptions} />
            </details>
          </section>
        );
      case "confirm_prompt":
        return onConfirm ? (
          <section className="block" key={key}>
            <h3>Ожидает подтверждения</h3>
            <p>{block.message}</p>
            {!hasActionsConfirm && (
              <div className="chat-actions">
                <button className="primary" type="button" onClick={onConfirm} disabled={disabled}>Перейти к подписанию</button>
                {cancel}
              </div>
            )}
          </section>
        ) : null;
      case "otp_prompt":
        return onOtp ? (
          <OtpBlock key={key} message={block.message} onOtp={onOtp} disabled={disabled} cancel={cancel} />
        ) : null;
      case "trace":
        return <TraceBlock key={key} title={block.title} steps={block.steps} />;
      case "explain": {
        const steps = block.steps.map(friendlyStep).filter((step) => !isTechnicalExplanation(step));
        const inlineWithPrimaryCard = blocks.some(
          (item) => item.type === "forecast" || item.type === "calendar_cashflow" || item.type === "operations" || item.type === "balance",
        );
        const explainBody = (
          <>
            {steps.length > 0 && (
              <ol className="chat-steps" aria-label="Шаги агента">
                {steps.map((step, i) => <li key={i}>{step}</li>)}
              </ol>
            )}
            <ExplanationDetails
              facts={block.facts.length ? block.facts : calculation?.facts ?? []}
              assumptions={block.assumptions.length ? block.assumptions : calculation?.assumptions ?? []}
              formula={block.formula}
              gaps={block.gaps}
              decision={block.decision}
              error={block.error}
            />
          </>
        );
        if (inlineWithPrimaryCard) {
          return (
            <details className="block agent-trace" key={key}>
              <summary className="agent-trace-summary">
                <strong>Почему такой результат</strong>
                <span className="muted">подробнее</span>
              </summary>
              {explainBody}
            </details>
          );
        }
        return (
          <section className="block" key={key}>
            <h3>Почему такой результат</h3>
            {explainBody}
          </section>
        );
      }
      case "counterparties": {
        const { selectionId } = block;
        const showChoices = selectionId && selectionId === activeRecipientSelection;
        return (
          <section className="block" key={key}>
            <h3>Уточните счёт получателя</h3>
            <ul>{block.items.map((item) => (
              <li key={`${item.counterparty_id}-${item.account}`}>
                <span>{item.name} ({item.unp}) — {item.account}</span>
                {showChoices && (
                  <button
                    className="secondary"
                    type="button"
                    disabled={disabled || !onUiAction}
                    aria-label={`Выбрать счёт ${item.account}`}
                    onClick={() => onUiAction?.({
                      actionId: "recipient.select",
                      action: { type: "ui", name: "recipient.select" },
                      payload: { selectionId, account: item.account },
                    })}
                  >
                    Выбрать счёт
                  </button>
                )}
              </li>
            ))}</ul>
            {showChoices && (
              <button className="secondary" type="button" disabled={disabled || !onUiAction} onClick={onCancelRecipientSelection}>
                Отмена
              </button>
            )}
          </section>
        );
      }
      case "document": {
        const statusId = block.document.status.id;
        const isExecuted = statusId === documentStatusIds.executed;
        const isInBank = isExecuted || statusId === documentStatusIds.acceptedByBank;
        const isConfirmed = isInBank || statusId === documentStatusIds.awaitingSecondSign;
        const isReady = isConfirmed || statusId === documentStatusIds.readyToSign;
        const isRejected = statusId === documentStatusIds.rejected;
        const stages = [
          { label: "Черновик", state: "done" },
          {
            label: "Подтверждён",
            state: isConfirmed ? "done" : isReady ? "active" : "",
          },
          {
            label: "Принят банком",
            state: isExecuted ? "done" : isInBank ? "active" : "",
          },
          {
            label: isRejected ? "Отклонён" : "Исполнен",
            state: isExecuted ? "done" : isRejected ? "rejected" : "",
          },
        ];
        return (
          <section className="block block-card doc-status-card" key={key}>
            <div className="block-head">
              <h3>Платёж №{block.document.id}</h3>
              <strong
                className="chat-bank-status"
                data-executed={isExecuted}
                role="status"
              >
                {block.document.status.name}
              </strong>
            </div>
            <div className="doc-steps doc-steps-4" aria-label="Статус исполнения">
              {stages.map((stage) => (
                <div
                  key={stage.label}
                  className={`doc-step${stage.state ? ` ${stage.state}` : ""}`}
                >
                  <span className="doc-step-dot" />
                  <span>{stage.label}</span>
                </div>
              ))}
            </div>
            {isInBank && !isExecuted && (
              <p className="doc-live-note">
                Банк проводит документ — статус перейдёт в «Исполнен» автоматически.
              </p>
            )}
          </section>
        );
      }
      case "actions": {
        const buttons = block.buttons.filter(({ action }) => {
          if (action.type === "confirm") return Boolean(onConfirm);
          if (action.type === "cancel") return Boolean(onCancel);
          return true;
        });
        if (buttons.length === 0) return null;
        return (
          <section className="block" key={key}>
            {block.title && <h3>{block.title}</h3>}
            <div className="chat-actions genui-actions">
              {buttons.map((button) => (
                <button
                  key={button.id}
                  type="button"
                  className={buttonStyleClass(button.style)}
                  disabled={disabled || (button.action.type !== "confirm" && button.action.type !== "cancel" && !onUiAction)}
                  onClick={() => fireButton(button)}
                >
                  {button.label}
                </button>
              ))}
            </div>
          </section>
        );
      }
      case "payment_diff":
        return (
          <PaymentDiffBlock
            key={key}
            title={block.title}
            sourceOperation={block.sourceOperation}
            fields={block.fields}
            needsConfirmation={block.needsConfirmation}
            disabled={disabled}
            onConfirm={onConfirm}
            onCancel={onCancel}
          />
        );
      case "chart":
        return <ChartBlock key={key} title={block.title} kind={block.kind} series={block.series} unit={block.unit} />;
      case "calendar_cashflow":
        return (
          <CalendarCashflowBlock
            key={key}
            title={block.title}
            month={block.month}
            summary={block.summary}
            collapsed={block.collapsed}
            days={block.days}
          />
        );
      case "payment_rehearsal_demo":
        return (
          <PaymentRehearsalBlock
            key={key}
            {...block}
            disabled={disabled || !onPaymentRehearsalChange}
            onChange={onPaymentRehearsalChange}
          />
        );
      case "rehearsal_controls": {
        const controls = (
          <RehearsalControls
            title={block.title}
            amount={block.amount}
            date={block.date}
            month={calendar?.month ?? block.date.slice(0, 7)}
            hint={block.hint}
            minAmount={block.minAmount}
            maxAmount={block.maxAmount}
            disabled={disabled || !onUiAction}
            onApply={(payload) => onUiAction?.({
              actionId: "rehearsal.apply",
              action: { type: "ui", name: "rehearsal", payload },
              payload,
            })}
            onOpenDemo={onUiAction && (() => onUiAction({
              actionId: "payment-rehearsal.open",
              action: { type: "ui", name: "payment-rehearsal.open" },
            }))}
          />
        );
        if (block.collapsed) {
          return (
            <details className="block agent-trace" key={key}>
              <summary className="agent-trace-summary">
                <strong>{block.title || "Репетиция платежа"}</strong>
                <span className="muted">{formatByn(block.amount)} · изменить</span>
              </summary>
              {controls}
            </details>
          );
        }
        return <Fragment key={key}>{controls}</Fragment>;
      }
      case "insight":
        return (
          <section className={`block insight insight-${block.severity}`} key={key}>
            <h3>{block.title}</h3>
            <p>{block.body}</p>
            {block.tags && block.tags.length > 0 && (
              <div className="insight-tags">
                {block.tags.map((tag) => <span key={tag}>{tag}</span>)}
              </div>
            )}
          </section>
        );
      case "fraud_xray":
        return (
          <FraudXrayBlock
            key={key}
            block={block}
            disabled={disabled}
            onProceed={onConfirm}
          />
        );
      case "batch_queue":
        return (
          <BatchQueueBlock
            key={key}
            block={block}
            disabled={disabled}
          />
        );
      case "rescue_plans":
        return (
          <RescuePlansBlock
            key={key}
            block={block}
            disabled={disabled}
          />
        );
      case "audit_receipt":
        return <AuditReceiptBlock key={key} block={block} />;
      case "memory_status":
        return <MemoryStatusBlock key={key} block={block} />;
      case "counterparty_profile":
        return (
          <CounterpartyProfileBlock
            key={key}
            block={block}
            disabled={disabled}
            onRepeat={onUiAction ? () => onUiAction({
              actionId: `cp:repeat:${block.unp}`,
              action: { type: "message", text: `Повтори последний платёж ${block.name}` },
            }) : undefined}
          />
        );
      case "period_compare":
        return <PeriodCompareBlock key={key} block={block} />;
      case "obligations_checklist":
        return (
          <ObligationsChecklistBlock
            key={key}
            block={block}
            disabled={disabled}
            onPrepare={onUiAction ? (prompt, itemId) => onUiAction({
              actionId: `obl:draft:${itemId}`,
              action: { type: "message", text: prompt },
            }) : undefined}
          />
        );
      default:
        return (
          <section className="block block-card" key={key}>
            <p className="muted">Блок данных обновлён.</p>
          </section>
        );
    }
  }

  return blocks.map((block, index) => {
    const blockId = "id" in block ? block.id : undefined;
    const key = blockId || `${block.type}-${index}`;
    const content = renderBlock(block, key);
    if (!content) return null;
    const delayMs = Math.min(index, 6) * 75;
    return (
      <div
        key={key}
        className="genui-enter"
        style={{ "--genui-delay": `${delayMs}ms` } as CSSProperties}
      >
        {content}
      </div>
    );
  });
}

function buttonStyleClass(style: AgentUiButton["style"]) {
  if (style === "primary") return "primary";
  if (style === "danger") return "danger";
  return "secondary";
}

function factText(fact: string | { text: string; ref?: string; requestId?: string }) {
  return typeof fact === "string" ? fact : fact.text;
}

function parseBankActivity(text: string) {
  const match = /^(GET|POST|PATCH|PUT|DELETE)\s+(\/\S+)/.exec(text);
  return match ? bankActivityLabel(match[1]!, match[2]!) : undefined;
}

function friendlyStep(text: string) {
  if (text === "Проактивный осмотр сессии") return "Проверил остатки и ближайшие платежи";
  if (text === "Детект: крупный scheduled payment") return "Нашёл крупный запланированный платёж";
  if (text === "Детект: ближайший scheduled payment") return "Нашёл ближайший запланированный платёж";
  return parseBankActivity(text) ?? text;
}

function isTechnicalExplanation(text: string) {
  return /\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/|\bHTTP\s+\d{3}|\/api\/v\d+|\bdocumentId=|\bsignType=|смотрит статусы \d|\bdoc #|статус 17010|\bDEMO_MODE\b/u.test(text);
}

function explainFormula(formula: string | undefined) {
  if (!formula) return undefined;
  const simplified = formula.replace(/Kop\b/gu, "").replace(/\s+/gu, "");
  const forecast = /^projected=opening-scheduledOutflows(\+scheduledInflows)?-monthlyExtra$/u.exec(simplified);
  if (forecast) {
    const receipts = forecast[1] ? " + ожидаемые поступления" : "";
    return `Остаток по плану = текущий остаток − запланированные платежи${receipts} − дополнительные расходы.`;
  }
  return /^[А-ЯЁ]/iu.test(formula) && !isTechnicalExplanation(formula) ? formula : undefined;
}

export function readableBankStep(step: { title: string; summary: string }) {
  const title = /^DB fallback:/iu.test(step.title) ? "Получение данных о плановых операциях" : friendlyStep(step.title);
  const match = /^HTTP (\d{3})$/u.exec(step.summary);
  const summary = match ? bankActivityResult(Number(match[1])) : step.summary;
  if (isTechnicalExplanation(title)) return null;
  return {
    title,
    summary: /Drizzle|\/db_fallback\//iu.test(summary) || isTechnicalExplanation(summary) ? undefined : summary,
  };
}

function humanizeApiRef(raw: string): string {
  const act = parseBankActivity(raw);
  if (act) return act;
  if (/accounts\/.*\/balance|bank\.accounts\.balance|balance/iu.test(raw)) {
    return "Запросили актуальный остаток на расчётном счёте в банке";
  }
  if (/documents.*create|POST\s+\/api\/v1\/documents/iu.test(raw)) {
    return "Создали черновик платёжного поручения в банке";
  }
  if (/documents.*sign|POST\s+.*\/sign/iu.test(raw)) {
    return "Передали документ на подпись и исполнение";
  }
  if (/documents|bank\.mock\/documents/iu.test(raw)) {
    return "Проверили выписку и историю платежей по счёту";
  }
  if (/scheduled_inflows|schedule/iu.test(raw)) {
    return "Учли график будущих поступлений и списаний";
  }
  if (/clients|auth/iu.test(raw)) {
    return "Подтвердили профиль организации и доступные счета";
  }
  if (/guard|iban|unp|reserve/iu.test(raw)) {
    return "Проверили реквизиты (IBAN, УНП) и достаточность остатка";
  }
  return raw;
}

function ExplanationDetails({
  facts,
  assumptions,
  formula,
  gaps,
  decision,
  error,
}: {
  facts: Array<string | { text: string; ref?: string; requestId?: string }>;
  assumptions: string[];
  formula?: string;
  gaps?: string[];
  decision?: string;
  error?: string;
}) {
  const apiChecks = Array.from(new Set(
    facts
      .map((fact) => (typeof fact === "string" ? parseBankActivity(fact) : fact.ref ? humanizeApiRef(fact.ref) : undefined))
      .filter((item): item is string => Boolean(item)),
  ));
  const visibleFacts = facts
    .map((fact) => {
      const txt = factText(fact);
      return isTechnicalExplanation(txt) ? humanizeApiRef(txt) : txt;
    })
    .filter(Boolean);
  const visibleAssumptions = assumptions.map((item) => (isTechnicalExplanation(item) ? humanizeApiRef(item) : item));
  const readableFormula = explainFormula(formula);
  return (
    <div className="explain-groups">
      {error ? (
        <div className="explain-group">
          <strong>Ошибка</strong>
          <p>{error}</p>
        </div>
      ) : null}
      {decision ? (
        <div className="explain-group">
          <strong>Решение</strong>
          <p>{decision}</p>
        </div>
      ) : null}
      {apiChecks.length > 0 ? (
        <div className="explain-group">
          <strong>Что проверили в банке</strong>
          <ul>{apiChecks.map((item, index) => <li key={index}>{item}</li>)}</ul>
        </div>
      ) : null}
      {readableFormula ? (
        <div className="explain-group">
          <strong>Расчёт</strong>
          <p className="explain-formula">{readableFormula}</p>
        </div>
      ) : null}
      <div className="explain-group">
        <strong>Факты</strong>
        {visibleFacts.length ? (
          <ul>{visibleFacts.map((fact, index) => <li key={index}>{fact}</li>)}</ul>
        ) : <p className="muted">Нет данных.</p>}
      </div>
      <div className="explain-group">
        <strong>Допущения</strong>
        {visibleAssumptions.length ? <ul>{visibleAssumptions.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p className="muted">Допущения не указаны.</p>}
      </div>
      {gaps && gaps.length > 0 ? (
        <div className="explain-group">
          <strong>Ограничения расчёта</strong>
          <ul>{gaps.map((item, index) => <li key={index}>{item}</li>)}</ul>
        </div>
      ) : null}
    </div>
  );
}

function TraceBlock({
  title,
  steps,
}: {
  title?: string;
  steps: Array<{
    id: string;
    title: string;
    summary: string;
    status: string;
  }>;
}) {
  const visibleSteps = steps.flatMap((step) => {
    const description = readableBankStep(step);
    return description ? [{ ...step, ...description }] : [];
  });
  if (!visibleSteps.length) return null;
  return (
    <details className="block agent-trace">
      <summary className="agent-trace-summary">
        <strong>{title ?? "Ход агента"}</strong>
        <span className="muted">{visibleSteps.length} шаг{visibleSteps.length === 1 ? "" : visibleSteps.length < 5 ? "а" : "ов"}</span>
      </summary>
      <ol className="agent-trace-list" aria-label="Ход агента">
        {visibleSteps.map((step) => (
          <li key={step.id} data-status={step.status}>
            <div className="agent-trace-row">
              <span className="agent-trace-title">{step.title}</span>
            </div>
            <div className="agent-trace-meta muted">
              <span>{step.summary}</span>
            </div>
          </li>
        ))}
      </ol>
    </details>
  );
}

function OtpBlock({ message, onOtp, disabled, cancel }: {
  message: string;
  onOtp: (code: string) => void;
  disabled?: boolean;
  cancel?: React.ReactNode;
}) {
  const [digits, setDigits] = useState<string[]>(["", "", "", "", "", ""]);
  const code = digits.join("");
  const valid = /^\d{6}$/.test(code);

  function updateDigit(index: number, raw: string, target?: HTMLInputElement) {
    const clean = raw.replace(/\D/g, "");
    if (!clean) {
      setDigits((prev) => prev.map((d, i) => (i === index ? "" : d)));
      return;
    }
    const next = [...digits];
    for (let i = 0; i < clean.length && index + i < 6; i += 1) {
      next[index + i] = clean[i];
    }
    setDigits(next);
    const focusIdx = Math.min(5, index + clean.length);
    const inputs = target?.closest(".otp-grid")?.querySelectorAll("input");
    (inputs?.[focusIdx] as HTMLInputElement | undefined)?.focus();
  }

  return (
    <form className="block block-card chat-otp" onSubmit={(event) => {
      event.preventDefault();
      if (valid && !disabled) onOtp(code);
    }}>
      <div className="block-head">
        <h3>Подпись операции</h3>
        <span className="block-pill">Шаг 2 из 2</span>
      </div>
      <p className="otp-desc">{message}</p>
      <div className="otp-grid" role="group" aria-label="Одноразовый код из 6 цифр">
        {digits.map((digit, index) => (
          <input
            key={index}
            className="otp-cell"
            aria-label={`Цифра ${index + 1}`}
            autoComplete={index === 0 ? "one-time-code" : "off"}
            inputMode="numeric"
            maxLength={6}
            value={digit}
            disabled={disabled}
            onChange={(event) => updateDigit(index, event.target.value, event.currentTarget)}
            onKeyDown={(event) => {
              if (event.key === "Backspace" && !digits[index] && index > 0) {
                const prevInput = event.currentTarget.previousElementSibling as HTMLInputElement | null;
                prevInput?.focus();
              } else if (event.key === "ArrowLeft" && index > 0) {
                (event.currentTarget.previousElementSibling as HTMLInputElement | null)?.focus();
              } else if (event.key === "ArrowRight" && index < 5) {
                (event.currentTarget.nextElementSibling as HTMLInputElement | null)?.focus();
              }
            }}
          />
        ))}
      </div>
      <div className="chat-actions draft-actions">
        <button className="primary" type="submit" disabled={disabled || !valid}>Подписать и отправить</button>
        {cancel}
      </div>
    </form>
  );
}

function ChartBlock({
  title,
  kind,
  series,
  unit,
}: {
  title: string;
  kind: "bar" | "line";
  series: Array<{ label: string; value: number }>;
  unit?: string;
}) {
  const max = Math.max(...series.map((item) => Math.abs(item.value)), 1);
  const width = 280;
  const height = 130;
  const pad = 16;
  const points = series.map((item, index) => {
    const x = pad + (index * (width - pad * 2)) / Math.max(series.length - 1, 1);
    const y = height - pad - (Math.abs(item.value) / max) * (height - pad * 2);
    return { x, y, item };
  });
  const linePoints = points.map((p) => `${p.x},${p.y}`).join(" ");
  const areaPoints = points.length
    ? `${points[0].x},${height - pad} ${linePoints} ${points[points.length - 1].x},${height - pad}`
    : "";

  return (
    <section className="block block-card chart-block">
      <div className="block-head">
        <h3>{title}</h3>
        {unit && <span className="block-pill">{unit}</span>}
      </div>
      {series.length === 0 ? <p className="muted">Нет данных для диаграммы.</p> : kind === "bar" ? (
        <div className="chart-bars" role="img" aria-label={title}>
          {series.map((item) => (
            <div key={item.label} className="chart-bar-col">
              <span className="chart-bar-value">{item.value.toFixed(0)}</span>
              <div className="chart-bar-track">
                <div
                  className="chart-bar-fill"
                  style={{ height: `${Math.max(8, (Math.abs(item.value) / max) * 100)}%` }}
                  title={`${item.label}: ${item.value}`}
                />
              </div>
              <span className="chart-bar-label">{item.label}</span>
            </div>
          ))}
        </div>
      ) : (
        <svg viewBox={`0 0 ${width} ${height}`} className="chart-line" role="img" aria-label={title}>
          <defs>
            <linearGradient id="cashAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#16a69a" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#16a69a" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          <line x1={pad} y1={pad} x2={width - pad} y2={pad} stroke="#dce6ea" strokeDasharray="3 3" />
          <line x1={pad} y1={height / 2} x2={width - pad} y2={height / 2} stroke="#dce6ea" strokeDasharray="3 3" />
          <line x1={pad} y1={height - pad} x2={width - pad} y2={height - pad} stroke="#dce6ea" />
          {areaPoints && <polygon fill="url(#cashAreaGrad)" points={areaPoints} />}
          <polyline
            fill="none"
            stroke="#14968c"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={linePoints}
          />
          {points.map(({ x, y, item }) => (
            <circle key={item.label} cx={x} cy={y} r="3.8" fill="#ffffff" stroke="#14968c" strokeWidth="2.2" />
          ))}
        </svg>
      )}
    </section>
  );
}

const rehearsalDateFormat = new Intl.DateTimeFormat("ru", { day: "numeric", month: "long", timeZone: "UTC" });

function rehearsalDateLabel(date: string) {
  return rehearsalDateFormat.format(new Date(`${date}T00:00:00Z`));
}

function PaymentRehearsalBlock({ amount, date, delayed, disabled, onChange }: PaymentRehearsal & {
  disabled?: boolean;
  onChange?: (changes: Partial<PaymentRehearsal>) => void;
}) {
  const [inputAmount, setInputAmount] = useState(String(amount));
  const { min, max } = paymentRehearsalAmount;
  const validAmount = inputAmount !== "" && Number(inputAmount) >= min && Number(inputAmount) <= max;
  const { firstDeficit, minimum, recommendation, days, afterRevenue } =
    calculatePaymentRehearsal(amount, date, delayed);

  useEffect(() => {
    setInputAmount((value) => Number(value) === amount ? value : String(amount));
  }, [amount]);

  return (
    <>
      <section className="block block-card rehearsal-block">
        <div className="block-head">
          <h3>Репетиция платежа</h3>
          <span className="block-pill">Демо-данные</span>
        </div>
        <div className="rehearsal-inputs">
          <label className="rehearsal-field">
            <span>Сумма, BYN</span>
            <input
              type="number" inputMode="decimal" min={min} max={max} step="0.01"
              value={inputAmount} aria-invalid={!validAmount} disabled={disabled}
              onChange={(event) => {
                const value = event.target.value;
                const next = Number(value);
                setInputAmount(value);
                if (next >= min && next <= max) onChange?.({ amount: next });
              }}
            />
          </label>
          <label className="rehearsal-field">
            <span>Дата платежа</span>
            <input
              type="date" min={paymentRehearsalPeriod.start} max={paymentRehearsalPeriod.end}
              value={date} disabled={disabled}
              onChange={(event) => {
                const next = event.target.value;
                if (next >= paymentRehearsalPeriod.start && next <= paymentRehearsalPeriod.end) onChange?.({ date: next });
              }}
            />
          </label>
        </div>
        {!validAmount && <p className="muted">Укажите сумму от 500 до 50 000 BYN.</p>}
        <label className="rehearsal-delay">
          <input type="checkbox" checked={delayed} disabled={disabled}
            onChange={(event) => onChange?.({ delayed: event.target.checked })} />
          <span>Выручка задержится на 2 дня</span>
        </label>
      </section>
      {validAmount && (
        <>
          <section className="block block-card rehearsal-comparison">
            <h3>Когда заплатить</h3>
            <div aria-live="polite">
              <p className="muted">Оплата {rehearsalDateLabel(date)}{afterRevenue ? " после поступления" : ""}</p>
              <p className={firstDeficit ? "rehearsal-balance deficit" : "rehearsal-balance"}>
                {formatByn(minimum.toFixed(2))}
              </p>
              <p className="muted">
                Минимальный остаток{firstDeficit ? ` · первый дефицит ${rehearsalDateLabel(firstDeficit)}` : " · денег хватает"}
              </p>
              {recommendation && (
                <div className="rehearsal-recommendation">
                  <p className="muted">Ближайшая подходящая дата</p>
                  <strong>{rehearsalDateLabel(recommendation.date)}{recommendation.afterRevenue ? " после поступления" : ""}</strong>
                  <p>Минимальный остаток {formatByn(recommendation.minimum.toFixed(2))}</p>
                </div>
              )}
              {firstDeficit && !recommendation && (
                <p className="rehearsal-recommendation">До 31 декабря подходящей даты нет. Самый большой дефицит — {formatByn((-minimum).toFixed(2))}.</p>
              )}
            </div>
            {recommendation && (
              <button type="button" className="primary full-btn" disabled={disabled}
                onClick={() => onChange?.({ date: recommendation.date })}>
                Попробовать эту дату
              </button>
            )}
          </section>
          <CalendarCashflowBlock
            month="Декабрь"
            summary={`Выручка ожидается ${rehearsalDateLabel(delayed ? paymentRehearsalPeriod.delayedRevenue : paymentRehearsalPeriod.revenue)}`}
            days={days}
          />
        </>
      )}
    </>
  );
}

function CalendarCashflowBlock({
  title,
  month,
  summary,
  collapsed,
  days,
}: {
  title?: string;
  month: string;
  summary?: string;
  collapsed?: boolean;
  days: CashflowDay[];
}) {
  const [openDate, setOpenDate] = useState<string | null>(days.find((day) => day.risk)?.date ?? null);

  const card = (
    <section className="block block-card calendar-block">
      <div className="block-head">
        <h3>{title || "Календарь кэша"}</h3>
        <span className="block-pill">{month}</span>
      </div>
      {summary && <p className="muted">{summary}</p>}
      <div className="calendar-days">
        {days.map((day) => {
          const open = openDate === day.date;
          const isDeficit = Number(day.closing) < 0;
          return (
            <div key={day.date} className={`calendar-day${isDeficit ? " risk" : ""}`}>
              <button
                type="button"
                className="calendar-day-toggle"
                aria-expanded={open}
                onClick={() => setOpenDate(open ? null : day.date)}
              >
                <strong className="calendar-date-badge">{day.date.slice(8)}</strong>
                <span className="calendar-closing">{formatByn(day.closing)}</span>
                {isDeficit ? (
                  <span className="risk-flag">Риск</span>
                ) : day.risk ? (
                  <span className="block-pill">Минимум</span>
                ) : null}
              </button>
              {open && day.expandable && (
                <div className="calendar-day-body">
                  <div className="muted">Открытие {formatByn(day.opening)} → закрытие {formatByn(day.closing)}</div>
                  {day.events.length === 0 ? <p className="muted">Событий нет</p> : (
                    <ul className="calendar-events">
                      {day.events.map((event, index) => (
                        <li key={`${event.title}-${index}`} className={event.type === "inflow" ? "ev-in" : "ev-out"}>
                          <span>{event.title}</span>
                          <strong>{event.type === "inflow" ? "+" : "−"}{formatByn(event.amount)}</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );

  if (collapsed) {
    return (
      <details className="block agent-trace">
        <summary className="agent-trace-summary">
          <strong>{title || "Календарь кэша"}</strong>
          <span className="muted">показать расчёт по дням</span>
        </summary>
        {card}
      </details>
    );
  }
  return card;
}

function RehearsalControls({
  title,
  amount,
  date,
  month,
  hint,
  minAmount,
  maxAmount,
  disabled,
  onApply,
  onOpenDemo,
}: {
  title?: string;
  amount: string;
  date: string;
  month: string;
  hint?: string;
  minAmount?: string;
  maxAmount?: string;
  disabled?: boolean;
  onApply: (payload: Record<string, unknown>) => void;
  onOpenDemo?: () => void;
}) {
  const [value, setValue] = useState(amount);
  const [when, setWhen] = useState(date);
  const min = Number(minAmount ?? "100");
  const max = Number(maxAmount ?? "50000");
  const numericAmount = Number(value);
  const validAmount = value !== "" && Number.isFinite(numericAmount) && numericAmount >= min && numericAmount <= max;
  const [year, monthNumber] = month.split("-").map(Number);
  const firstDay = `${month}-01`;
  const lastDay = `${month}-${new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()}`;
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(when) && when >= firstDay && when <= lastDay;

  useEffect(() => {
    setValue(amount);
  }, [amount]);

  useEffect(() => {
    setWhen(date);
  }, [date]);

  return (
    <section className="block block-card rehearsal-block">
      <div className="block-head">
        <h3>{title || "Репетиция платежа"}</h3>
        <span className="block-pill">{value ? `${value} BYN` : "—"}</span>
      </div>
      {hint && <p className="muted">{hint}</p>}
      <label className="rehearsal-field">
        <span>Сумма, BYN</span>
        <input
          type="number"
          min={min}
          max={max}
          step="any"
          value={value}
          aria-invalid={value !== "" && !validAmount}
          disabled={disabled}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      {value !== "" && !validAmount && <p className="muted">Укажите сумму от {min} до {max} BYN.</p>}
      <label className="rehearsal-field">
        <span>Ползунок суммы</span>
        <input
          className="rehearsal-range"
          type="range"
          min={min}
          max={max}
          step="100"
          value={Number(value) || min}
          disabled={disabled}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      <label className="rehearsal-field">
        <span>Дата платежа</span>
        <input
          type="date"
          min={firstDay}
          max={lastDay}
          value={when}
          aria-invalid={when !== "" && !validDate}
          disabled={disabled}
          onChange={(event) => setWhen(event.target.value)}
        />
      </label>
      {when !== "" && !validDate && <p className="muted">Выберите дату в месяце открытого календаря.</p>}
      <div className="chat-actions">
        <button
          className="primary full-btn"
          type="button"
          disabled={disabled || !validAmount || !validDate}
          onClick={() => onApply({ amount: numericAmount, date: when })}
        >
          Пересчитать прогноз
        </button>
        {onOpenDemo && (
          <button type="button" className="secondary full-btn" disabled={disabled} onClick={onOpenDemo}>
            Найти дату платежа на демо-данных
          </button>
        )}
      </div>
    </section>
  );
}

type DiffField = {
  key: string;
  label: string;
  before?: string;
  after: string;
  source: string;
  status: "unchanged" | "changed" | "missing";
};

function PaymentDiffBlock({
  className = "",
  title,
  sourceOperation,
  fields,
  needsConfirmation,
  disabled,
  onConfirm,
  onCancel,
}: {
  className?: string;
  title?: string;
  sourceOperation?: { id: number; date?: string };
  fields: DiffField[];
  needsConfirmation: boolean;
  disabled?: boolean;
  onConfirm?: () => void;
  onCancel?: () => void;
}) {
  const [revertedKeys, setRevertedKeys] = useState<Record<string, boolean>>({});
  const [customValues, setCustomValues] = useState<Record<string, string>>({});

  return (
    <section className={`block block-card diff-card${className}`}>
      <div className="block-head">
        <h3>{title || "Как в прошлый раз, но с правками"}</h3>
        <span className="block-pill">{needsConfirmation ? "Шаг 1 из 2" : "Черновик"}</span>
      </div>
      {sourceOperation && (
        <p className="chat-source">
          <strong>База: платёж №{sourceOperation.id}</strong>
          {sourceOperation.date && <span>от {sourceOperation.date}</span>}
        </p>
      )}
      <div className="diff-rows">
        {fields.map((field) => {
          const isReverted = Boolean(revertedKeys[field.key]) && field.before !== undefined;
          const isMissing = field.status === "missing" && !customValues[field.key]?.trim();
          const currentVal = isReverted ? (field.before ?? field.after) : (customValues[field.key] ?? field.after);
          return (
            <div key={field.key} className={`diff-row status-${isReverted ? "unchanged" : field.status}`}>
              <div className="diff-row-top">
                <span className="diff-label">{field.label}</span>
                <span className="diff-source">{isReverted ? "возвращено к оригиналу" : field.source}</span>
              </div>
              {field.status === "missing" ? (
                <div className="diff-missing-wrap">
                  <input
                    className="diff-missing-input"
                    aria-label={field.label}
                    placeholder="Укажите номер счёта"
                    value={customValues[field.key] ?? ""}
                    disabled={disabled}
                    onChange={(event) =>
                      setCustomValues((prev) => ({ ...prev, [field.key]: event.target.value }))}
                  />
                  {isMissing && <span className="diff-missing-note">Не указано</span>}
                </div>
              ) : (
                <div className="diff-val-row">
                  <div className="diff-values">
                    {field.status === "changed" && !isReverted && field.before && (
                      <span className="diff-before">{field.before}</span>
                    )}
                    <strong className="diff-after">{currentVal}</strong>
                  </div>
                  {field.status === "changed" && field.before && (
                    <button
                      type="button"
                      className="diff-revert-btn"
                      aria-label={isReverted ? `Вернуть правку для ${field.label}` : `Откатить ${field.label}`}
                      title={isReverted ? "Вернуть правку" : "Откатить к прошлому значению"}
                      disabled={disabled}
                      onClick={() =>
                        setRevertedKeys((prev) => ({ ...prev, [field.key]: !prev[field.key] }))}
                    >
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        {isReverted ? (
                          <path d="M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h2" />
                        ) : (
                          <path d="M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-2" />
                        )}
                      </svg>
                    </button>
                  )}
                </div>
              )}
              {isMissing && <span className="diff-hint">Агент не подставляет неизвестные номера автоматически.</span>}
            </div>
          );
        })}
      </div>
      {needsConfirmation && onConfirm && (
        <div className="chat-actions draft-actions">
          <button className="primary" type="button" onClick={onConfirm} disabled={disabled}>
            Перейти к подписанию
          </button>
          {onCancel && (
            <button className="secondary" type="button" onClick={onCancel} disabled={disabled}>
              Отменить
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function CounterpartyProfileBlock({
  block,
  disabled,
  onRepeat,
}: {
  block: Extract<AgentUiBlock, { type: "counterparty_profile" }>;
  disabled?: boolean;
  onRepeat?: () => void;
}) {
  return (
    <section className="block block-card cp-profile-card">
      <div className="block-head">
        <h3>{block.name}</h3>
        <span className="block-pill">УНП {block.unp}</span>
      </div>
      <div className="cp-kpis">
        <div className="cp-kpi">
          <span className="muted">Всего оплачено</span>
          <strong>{block.totalPaidByn}</strong>
        </div>
        <div className="cp-kpi">
          <span className="muted">Платежей</span>
          <strong>{block.paymentsCount}</strong>
        </div>
        <div className="cp-kpi">
          <span className="muted">Средний чек</span>
          <strong>{block.avgCheckByn}</strong>
        </div>
      </div>
      {block.ibanCheck && (
        <div className={`iban-check-badge status-${block.ibanCheck.status}`}>
          {block.ibanCheck.label}
        </div>
      )}
      <dl className="cp-meta">
        <div>
          <dt>Банк</dt>
          <dd>{block.bank} · {block.bic}</dd>
        </div>
        <div>
          <dt>Счёт</dt>
          <dd>{block.account}</dd>
        </div>
        {block.lastPaymentDate && (
          <div>
            <dt>Последний платёж</dt>
            <dd>
              {block.lastPaymentDate}
              {block.lastPaymentAmountByn ? ` · ${block.lastPaymentAmountByn}` : ""}
              {block.lastPurpose ? ` — ${block.lastPurpose}` : ""}
            </dd>
          </div>
        )}
      </dl>
      {onRepeat && block.paymentsCount > 0 && (
        <div className="chat-actions draft-actions">
          <button type="button" className="primary" disabled={disabled} onClick={onRepeat}>
            Повторить последний платёж
          </button>
        </div>
      )}
      <p className="calc-trust-badge">Расчёт кодом · без LLM</p>
    </section>
  );
}

function PeriodCompareBlock({
  block,
}: {
  block: Extract<AgentUiBlock, { type: "period_compare" }>;
}) {
  const deltaText = `${block.deltaPercent > 0 ? "+" : ""}${block.deltaPercent}%`;
  return (
    <section className="block block-card period-compare-card">
      <div className="block-head">
        <h3>{block.title}</h3>
        <span className={`delta-pill ${block.direction}`}>{deltaText}</span>
      </div>
      <div className="compare-totals">
        <div className="compare-col">
          <span className="muted">{block.currentLabel}</span>
          <strong>{block.currentTotalByn}</strong>
        </div>
        <div className="compare-col">
          <span className="muted">{block.previousLabel}</span>
          <strong>{block.previousTotalByn}</strong>
        </div>
      </div>
      <p className="compare-summary">{block.summary}</p>
      {block.items.length > 0 && (
        <ul className="compare-rows">
          {block.items.map((item) => (
            <li key={item.label}>
              <div className="compare-row-main">
                <strong>{item.label}</strong>
                <span className="muted">{item.currentByn} vs {item.previousByn}</span>
              </div>
              <span className={`delta-mini ${item.deltaPercent > 0 ? "up" : item.deltaPercent < 0 ? "down" : "flat"}`}>
                {item.deltaPercent > 0 ? `+${item.deltaPercent}%` : `${item.deltaPercent}%`}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="calc-trust-badge">Расчёт кодом · без LLM</p>
    </section>
  );
}

const categoryLabels: Record<Extract<AgentUiBlock, { type: "obligations_checklist" }>["items"][number]["category"], string> = {
  tax: "Налог",
  social: "ФСЗН",
  rent: "Аренда",
  supplier: "Поставка",
};

const statusLabels: Record<Extract<AgentUiBlock, { type: "obligations_checklist" }>["items"][number]["status"], string> = {
  covered: "Хватает",
  tight: "Впритык",
  shortfall: "Дефицит",
};

function ObligationsChecklistBlock({
  block,
  disabled,
  onPrepare,
}: {
  block: Extract<AgentUiBlock, { type: "obligations_checklist" }>;
  disabled?: boolean;
  onPrepare?: (prompt: string, itemId: string) => void;
}) {
  return (
    <section className="block block-card obligations-card">
      <div className="block-head">
        <h3>{block.title}</h3>
        <span className="block-pill">Покрытие {block.coveragePercent}%</span>
      </div>
      <div className="obligations-summary">
        <div>
          <span className="muted">На счетах BYN</span>
          <strong>{block.balanceByn}</strong>
        </div>
        <div>
          <span className="muted">К оплате</span>
          <strong>{block.totalObligationsByn}</strong>
        </div>
      </div>
      <div className="obligations-bar" role="progressbar" aria-valuenow={block.coveragePercent} aria-valuemin={0} aria-valuemax={100}>
        <div
          className={`obligations-bar-fill${block.shortfallByn ? " warn" : ""}`}
          style={{ width: `${Math.min(100, Math.max(4, block.coveragePercent))}%` }}
        />
      </div>
      {block.shortfallByn && (
        <p className="obligations-warn">Не хватает {block.shortfallByn} до полного закрытия обязательств.</p>
      )}
      <ul className="obligations-list">
        {block.items.map((item) => (
          <li key={item.id} className={`obligation-row status-${item.status}`}>
            <div className="obligation-main">
              <div className="obligation-top">
                <span className="obligation-cat">{categoryLabels[item.category]}</span>
                <strong>{item.title}</strong>
              </div>
              <span className="muted">{item.counterparty} · до {item.dueDate}</span>
            </div>
            <div className="obligation-side">
              <strong>{item.amountByn}</strong>
              <span className={`obligation-status ${item.status}`}>{statusLabels[item.status]}</span>
              {onPrepare && (
                <button
                  type="button"
                  className="secondary obligation-draft-btn"
                  disabled={disabled}
                  onClick={() => onPrepare(item.draftPrompt, item.id)}
                >
                  Черновик
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className="calc-trust-badge">Расчёт кодом · без LLM</p>
    </section>
  );
}
