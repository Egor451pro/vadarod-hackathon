import { useState } from "react";
import { documentStatusIds, formatByn, type AgentUiBlock } from "@vadarod/shared";

type Props = {
  blocks: AgentUiBlock[];
  disabled?: boolean;
  onConfirm?: () => void;
  onCancel?: () => void;
  onOtp?: (code: string) => void;
};

export function Blocks({ blocks, disabled, onConfirm, onCancel, onOtp }: Props) {
  const hasConfirmPrompt = blocks.some((block) => block.type === "confirm_prompt");
  const cancel = onCancel && (
    <button className="secondary" type="button" onClick={onCancel} disabled={disabled}>Отменить платёж</button>
  );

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
            {block.needsConfirmation && !hasConfirmPrompt && onConfirm && (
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
            <div className="chat-actions">
              <button className="primary" type="button" onClick={onConfirm} disabled={disabled}>Подтвердить платёж</button>
              {cancel}
            </div>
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
      case "counterparties":
        return (
          <section className="block" key={key}>
            <h3>Уточните счёт получателя</h3>
            <ul>{block.items.map((item) => (
              <li key={`${item.counterparty_id}-${item.account}`}>{item.name} ({item.unp}) — {item.account}</li>
            ))}</ul>
          </section>
        );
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
    }
  });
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
