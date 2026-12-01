import { useEffect, useState } from "react";
import type { AccountBalance, BankDocument } from "@vadarod/shared";
import { attrMap, documentStatusIds } from "@vadarod/shared";
import { getBalance } from "./api";
import { HomeIcon } from "./HomeIcon";

export const money = new Intl.NumberFormat("ru-BY", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatIban(iban: string) {
  return iban.replace(/(.{4})(?=.)/g, "$1 ");
}

const documentFilters = ["Все", "На подпись", "Исполненные"] as const;
type DocumentFilter = typeof documentFilters[number];

export function DocumentsView({ documents, error, initialFilter, onRetry }: {
  documents?: BankDocument[];
  error?: string;
  initialFilter: DocumentFilter;
  onRetry: () => void;
}) {
  const [filter, setFilter] = useState(initialFilter);
  const items = documents?.filter(({ status }) => {
    if (filter === "На подпись") {
      return status.id === documentStatusIds.readyToSign || status.id === documentStatusIds.awaitingSecondSign;
    }
    return filter === "Все" || status.id === documentStatusIds.executed;
  });

  return (
    <>
      <div className="tabs" role="group" aria-label="Статус документа">
        {documentFilters.map((label) => (
          <button key={label} type="button" className="tab" aria-pressed={filter === label} onClick={() => setFilter(label)}>
            {label}
          </button>
        ))}
      </div>
      {items?.length ? (
        <ul className="bank-list document-list">
          {items.map((document) => {
            const fields = attrMap(document.attributes);
            const amount = fields.COMMON_COLUMNS_AMOUNT;
            return (
              <li key={document.id} className="bank-row document-row">
                <span className="bank-row-icon"><HomeIcon name="document" /></span>
                <div className="document-details">
                  <span>{fields.COMMON_COLUMNS_CONTRAGENT || "Платёжное поручение"}</span>
                  <small>{document.status.name} · {fields.COMMON_COLUMNS_DOC_DATE || "Без даты"}</small>
                </div>
                {amount && <strong>{money.format(Number(amount))} BYN</strong>}
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="bank-empty notice-empty" aria-live="polite">
          <HomeIcon name="document" />
          <p>{error ?? (documents ? "В этой категории пока нет документов." : "Загрузка документов…")}</p>
          {error && <button className="inline-link" type="button" onClick={onRetry}>Повторить</button>}
        </div>
      )}
    </>
  );
}

const payments = [
  ["Внутри страны", "Платёж в белорусских рублях", "wallet"],
  ["Между счетами", "Перевод между своими счетами", "outgoing"],
  ["Мгновенный платёж", "Круглосуточные переводы", "flash"],
  ["ЕРИП", "Оплата услуг и пошлин", "details"],
  ["Зарплата", "Выплаты сотрудникам", "user"],
  ["На карту", "Перевод на корпоративную карту", "creditCard"],
] as const;

export function PaymentsView() {
  return (
    <ul className="bank-list">
      {payments.map(([name, description, icon]) => (
        <li className="bank-row" key={name}>
          <HomeIcon name={icon} />
          <div>{name}<small>{description}</small></div>
        </li>
      ))}
    </ul>
  );
}

const products = [
  { title: "Финансы", items: [
    ["Депозиты", "wallet"],
    ["Кредиты", "outgoing"],
    ["Карты", "creditCard"],
    ["Кредитный лимит", "chart"],
  ] },
  { title: "Обслуживание", items: [
    ["Открыть счёт", "plus"],
    ["Пакеты услуг", "briefcase"],
    ["Справки", "document"],
  ] },
  { title: "Для бизнеса", items: [
    ["Проверка контрагента", "search"],
    ["Зарплатный проект", "user"],
    ["Эквайринг", "creditCard"],
  ] },
] as const;

export function ProductsView() {
  return (
    <div className="bank-sections">
      {products.map(({ title, items }) => (
        <section className="bank-section" key={title}>
          <h2>{title}</h2>
          <ul className="product-list">
            {items.map(([name, icon]) => (
              <li key={name}><span className="bank-row-icon"><HomeIcon name={icon} /></span><span>{name}</span></li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function InfoView({ onAccounts, onNotifications, onHelp, onChat, hasSession }: {
  onAccounts: () => void;
  onNotifications: () => void;
  onHelp: () => void;
  onChat: (button: HTMLButtonElement) => void;
  hasSession: boolean;
}) {
  return (
    <div className="bank-sections">
      <section className="bank-section">
        <h2>Управление</h2>
        <button className="bank-link info-link" type="button" onClick={onAccounts}>
          <span className="bank-row-icon"><HomeIcon name="settings" /></span><span>Настройка счетов</span><HomeIcon name="chevronRight" />
        </button>
        <button className="bank-link info-link" type="button" onClick={onNotifications}>
          <span className="bank-row-icon"><HomeIcon name="bell" /></span><span>Уведомления</span><HomeIcon name="chevronRight" />
        </button>
      </section>
      <section className="bank-section">
        <h2>Помощь</h2>
        <button className="bank-link info-link" type="button" disabled={!hasSession} onClick={(event) => onChat(event.currentTarget)}>
          <span className="bank-row-icon"><HomeIcon name="chat" /></span><span>Написать в чат</span><HomeIcon name="chevronRight" />
        </button>
        <button className="bank-link info-link" type="button" onClick={onHelp}>
          <span className="bank-row-icon"><HomeIcon name="info" /></span><span>Как пользоваться</span><HomeIcon name="chevronRight" />
        </button>
      </section>
    </div>
  );
}

export function AccountsView({ accounts, token, activeAccount, onSelect, onHelp }: {
  accounts: readonly string[];
  token?: string;
  activeAccount?: string;
  onSelect: (account: string) => void;
  onHelp: () => void;
}) {
  const [balances, setBalances] = useState<Record<string, AccountBalance | null>>({});

  useEffect(() => {
    if (!token || !accounts.length) return;
    const controller = new AbortController();
    const { signal } = controller;

    for (const account of accounts) {
      void getBalance(token, account, signal).then((balance) => {
        if (!signal.aborted) setBalances((current) => ({ ...current, [account]: balance }));
      }, () => {
        if (!signal.aborted) setBalances((current) => ({ ...current, [account]: null }));
      });
    }

    return () => controller.abort();
  }, [accounts, token]);

  return (
    <>
      <p className="bank-intro">Выберите счёт, который будет открыт на главной.</p>
      {accounts.length ? (
        <ul className="bank-list">
          {accounts.map((account) => {
            const balance = balances[account];
            return (
              <li key={account}>
                <button className="bank-link account-choice" type="button" aria-pressed={account === activeAccount}
                  onClick={() => onSelect(account)}>
                  <HomeIcon name="wallet" />
                  <span>
                    <strong>{balance ? `${money.format(Number(balance.balance))} ${balance.currency.alphaCode}` : balance === null ? "Баланс недоступен" : "Загрузка баланса…"}</strong>
                    <small>{formatIban(account)}</small>
                  </span>
                  {account === activeAccount && <HomeIcon name="check" />}
                </button>
              </li>
            );
          })}
        </ul>
      ) : <p className="bank-empty">{token ? "Счетов нет" : "Счета недоступны"}</p>}
      <button className="inline-link" type="button" onClick={onHelp}>Как сменить счёт</button>
    </>
  );
}

export function NotificationsView() {
  const [filter, setFilter] = useState("Все");
  return (
    <>
      <div className="tabs" role="group" aria-label="Тип уведомлений">
        {["Все", "Операции", "Предложения"].map((item) => (
          <button key={item} className="tab" type="button" aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>
        ))}
      </div>
      <div className="bank-empty notice-empty" aria-live="polite">
        <HomeIcon name="bell" />
        <p>{filter === "Операции" ? "Уведомлений об операциях нет" : filter === "Предложения" ? "Новых предложений нет" : "Уведомлений пока нет"}</p>
      </div>
    </>
  );
}

const helpSteps = [
  ["Выберите счёт", "На главной нажмите на кнопку с последними цифрами счёта. Баланс и IBAN обновятся после выбора.", "wallet"],
  ["Скопируйте реквизиты", "Нажмите на значок рядом с IBAN, чтобы скопировать номер счёта.", "copy"],
  ["Найдите операцию", "Используйте вкладки под заголовком «Операции».", "document"],
] as const;

export function HelpView({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [title, description, icon] = helpSteps[step]!;
  const last = step === helpSteps.length - 1;
  return (
    <section className="bank-section help-card">
      <HomeIcon name={icon} />
      <h2>{title}</h2>
      <p>{description}</p>
      <div className="help-action">
        <span>{step + 1} из {helpSteps.length}</span>
        <button className="primary" type="button" onClick={last ? onDone : () => setStep(step + 1)}>{last ? "Готово" : "Далее"}</button>
      </div>
    </section>
  );
}
