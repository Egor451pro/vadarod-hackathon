import { useState } from "react";
import {
  documentStatusIds,
  formatByn,
  type AgentAction,
  type AgentUiBlock,
  type AgentUiButton,
  type CashflowDay,
} from "@vadarod/shared";

export type UiActionEvent = {
  actionId: string;
  action: AgentAction;
  payload?: Record<string, unknown>;
};

type Props = {
  blocks: AgentUiBlock[];
  disabled?: boolean;
  onConfirm?: () => void;
  onCancel?: () => void;
  onOtp?: (code: string) => void;
  activeRecipientSelection?: string;
  onCancelRecipientSelection?: () => void;
  onUiAction?: (event: UiActionEvent) => void;
};

export function Blocks({
  blocks, disabled, onConfirm, onCancel, onOtp, onUiAction, activeRecipientSelection, onCancelRecipientSelection,
}: Props) {
  const calendar = blocks.find((block) => block.type === "calendar_cashflow");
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

  return blocks.map((block, index) => {
    const key = `${block.type}-${index}`;
    switch (block.type) {
      case "text":
        return <div className="block" key={key}>{block.text}</div>;
      case "operations":
        return (
          <section className="block" key={key}>
            <h3>{block.title || "Найденные операции"}</h3>
            {block.items.length === 0 ? <p>Операции не найдены.</p> : (
              <ul className="chat-operations">
                {block.items.map((item) => (
                  <li key={item.id}>
                    <strong>{item.counterparty || "Платёж"}</strong>
                    {item.amount && <span className="chat-amount">{formatByn(item.amount)}</span>}
                    <div className="muted">Операция №{item.id}{item.date ? ` · ${item.date}` : ""}</div>
                    {item.purpose && <div>{item.purpose}</div>}
                    {item.source && <small className="muted">Источник — {item.source === "bank.mock/documents" ? "Демо-банк" : item.source}</small>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      case "payment_draft":
        return (
          <section className="block" key={key}>
            <h3>Черновик платежа</h3>
            {block.sourceOperation && (
              <p className="chat-source">
                <strong>Исходная операция №{block.sourceOperation.id}</strong>
                {block.sourceOperation.date && <span>от {block.sourceOperation.date}</span>}
              </p>
            )}
            <dl className="chat-requisites">
              {Object.entries(block.requisites).map(([label, value]) => (
                <div key={label}>
                  <dt className="muted">{label}</dt>
                  <dd>{value || "—"}</dd>
                </div>
              ))}
            </dl>
            {block.needsConfirmation && !hasConfirmPrompt && !hasActionsConfirm && onConfirm && (
              <div className="chat-actions">
                <button className="primary" type="button" onClick={onConfirm} disabled={disabled}>Подтвердить платёж</button>
                {cancel}
              </div>
            )}
          </section>
        );
      case "balance":
        return (
          <section className="block" key={key}>
            <h3>Баланс счетов</h3>
            {block.accounts.length === 0 ? <p>Счета не найдены.</p> : (
              <ul>{block.accounts.map((account) => (
                <li key={account.accountNumber}>
                  {account.accountNumber.slice(-8)} — {account.currency.alphaCode === "BYN"
                    ? formatByn(account.balance) : `${account.balance} ${account.currency.alphaCode}`}
                </li>
              ))}</ul>
            )}
          </section>
        );
      case "forecast":
        return (
          <section className="block" key={key}>
            <h3>Прогноз на {block.horizonDays} дн.</h3>
            <strong className="chat-amount">{formatByn(block.projectedBalance)}</strong>
            <p>{block.rationale}</p>
            <ExplanationDetails facts={block.facts} assumptions={block.assumptions} />
          </section>
        );
      case "confirm_prompt":
        return onConfirm ? (
          <section className="block" key={key}>
            <h3>Ожидает подтверждения</h3>
            <p>{block.message}</p>
            {!hasActionsConfirm && (
              <div className="chat-actions">
                <button className="primary" type="button" onClick={onConfirm} disabled={disabled}>Подтвердить платёж</button>
                {cancel}
              </div>
            )}
          </section>
        ) : null;
      case "otp_prompt":
        return onOtp ? (
          <OtpBlock key={key} message={block.message} onOtp={onOtp} disabled={disabled} cancel={cancel} />
        ) : null;
      case "explain":
        return (
          <section className="block" key={key}>
            <h3>Почему такой результат</h3>
            {block.steps.length > 0 && (
              <ol className="chat-steps" aria-label="Шаги агента">
                {block.steps.map((step, i) => <li key={i}>{step}</li>)}
              </ol>
            )}
            <ExplanationDetails facts={block.facts} assumptions={block.assumptions} />
          </section>
        );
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
      case "document":
        return (
          <section className="block" key={key}>
            <h3>Платёж №{block.document.id}</h3>
            <p className="muted">Статус банка</p>
            <strong
              className="chat-bank-status"
              data-executed={block.document.status.id === documentStatusIds.executed}
              role="status"
            >
              {block.document.status.name}
            </strong>
          </section>
        );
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
      case "chart":
        return <ChartBlock key={key} title={block.title} kind={block.kind} series={block.series} unit={block.unit} />;
      case "calendar_cashflow":
        return (
          <CalendarCashflowBlock
            key={key}
            title={block.title}
            month={block.month}
            summary={block.summary}
            days={block.days}
          />
        );
      case "rehearsal_controls":
        return (
          <RehearsalControls
            key={key}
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
          />
        );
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
    }
  });
}

function buttonStyleClass(style: AgentUiButton["style"]) {
  if (style === "primary") return "primary";
  if (style === "danger") return "danger";
  return "secondary";
}

function ExplanationDetails({ facts, assumptions }: { facts: string[]; assumptions: string[] }) {
  return (
    <>
      <strong>Факты</strong>
      {facts.length ? <ul>{facts.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p>Нет данных.</p>}
      <strong>Допущения</strong>
      {assumptions.length ? <ul>{assumptions.map((item, index) => <li key={index}>{item}</li>)}</ul> : <p>Нет допущений.</p>}
    </>
  );
}

function OtpBlock({ message, onOtp, disabled, cancel }: {
  message: string;
  onOtp: (code: string) => void;
  disabled?: boolean;
  cancel?: React.ReactNode;
}) {
  const [code, setCode] = useState("");
  const valid = /^\d{6}$/.test(code);

  return (
    <form className="block chat-otp" onSubmit={(event) => {
      event.preventDefault();
      if (valid && !disabled) onOtp(code);
    }}>
      <h3>Ожидает одноразовый код</h3>
      <label>
        <span>{message}</span>
        <input
          aria-label="Одноразовый код"
          autoComplete="one-time-code"
          inputMode="numeric"
          maxLength={6}
          value={code}
          disabled={disabled}
          onChange={(event) => setCode(event.target.value)}
        />
      </label>
      <div className="chat-actions">
        <button className="primary" type="submit" disabled={disabled || !valid}>Отправить код</button>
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
  const height = 120;
  const pad = 16;

  return (
    <section className="block chart-block">
      <h3>{title}</h3>
      {unit && <p className="muted">{unit}</p>}
      {series.length === 0 ? <p>Нет данных для диаграммы.</p> : kind === "bar" ? (
        <div className="chart-bars" role="img" aria-label={title}>
          {series.map((item) => (
            <div key={item.label} className="chart-bar-col">
              <div className="chart-bar-track">
                <div
                  className="chart-bar-fill"
                  style={{ height: `${Math.max(6, (Math.abs(item.value) / max) * 100)}%` }}
                  title={`${item.label}: ${item.value}`}
                />
              </div>
              <span className="chart-bar-label">{item.label}</span>
              <span className="chart-bar-value">{item.value.toFixed(0)}</span>
            </div>
          ))}
        </div>
      ) : (
        <svg viewBox={`0 0 ${width} ${height}`} className="chart-line" role="img" aria-label={title}>
          <polyline
            fill="none"
            stroke="#1f8a7e"
            strokeWidth="2.5"
            points={series.map((item, index) => {
              const x = pad + (index * (width - pad * 2)) / Math.max(series.length - 1, 1);
              const y = height - pad - (Math.abs(item.value) / max) * (height - pad * 2);
              return `${x},${y}`;
            }).join(" ")}
          />
          {series.map((item, index) => {
            const x = pad + (index * (width - pad * 2)) / Math.max(series.length - 1, 1);
            const y = height - pad - (Math.abs(item.value) / max) * (height - pad * 2);
            return <circle key={item.label} cx={x} cy={y} r="3.5" fill="#1f8a7e" />;
          })}
        </svg>
      )}
    </section>
  );
}

function CalendarCashflowBlock({
  title,
  month,
  summary,
  days,
}: {
  title?: string;
  month: string;
  summary?: string;
  days: CashflowDay[];
}) {
  const [openDate, setOpenDate] = useState<string | null>(days.find((day) => day.risk)?.date ?? null);

  return (
    <section className="block calendar-block">
      <h3>{title || `Календарь кэша · ${month}`}</h3>
      {summary && <p>{summary}</p>}
      <div className="calendar-days">
        {days.map((day) => {
          const open = openDate === day.date;
          return (
            <div key={day.date} className={`calendar-day${day.risk ? " risk" : ""}`}>
              <button
                type="button"
                className="calendar-day-toggle"
                aria-expanded={open}
                onClick={() => setOpenDate(open ? null : day.date)}
              >
                <strong>{day.date.slice(8)}</strong>
                <span className="muted">{formatByn(day.closing)}</span>
                {day.risk && <span className="risk-flag">риск</span>}
              </button>
              {open && day.expandable && (
                <div className="calendar-day-body">
                  <div className="muted">Открытие {formatByn(day.opening)} → закрытие {formatByn(day.closing)}</div>
                  {day.events.length === 0 ? <p>Событий нет</p> : (
                    <ul>
                      {day.events.map((event, index) => (
                        <li key={`${event.title}-${index}`}>
                          {event.type === "inflow" ? "+" : "−"}{formatByn(event.amount)} · {event.title}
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

  return (
    <section className="block rehearsal-block">
      <h3>{title || "Репетиция платежа"}</h3>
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
        <span>Сумма (слайдер)</span>
        <input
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
        <span>Дата</span>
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
          className="primary"
          type="button"
          disabled={disabled || !validAmount || !validDate}
          onClick={() => onApply({ amount: numericAmount, date: when })}
        >
          Пересчитать
        </button>
      </div>
    </section>
  );
}
