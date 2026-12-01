import { useEffect, useRef, useState } from "react";
import type { AccountBalance, BankDocument } from "@vadarod/shared";
import { attrMap } from "@vadarod/shared";
import * as api from "./api";
import { DEMO_CLIENTS } from "./clients";
import { ChatSheet } from "./ChatSheet";
import { HomeIcon } from "./HomeIcon";

type LoadResult<T> = { value: T; error?: never } | { error: string; value?: never };
type OperationFilter = "all" | "in" | "out";

const operationFilters = [
  { id: "all", label: "Все" },
  { id: "in", label: "Поступления" },
  { id: "out", label: "Списания" },
] as const;

const balanceFormat = new Intl.NumberFormat("ru-BY", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function App() {
  const [clientId, setClientId] = useState<number>(DEMO_CLIENTS[0].id);
  const [retry, setRetry] = useState(0);
  const [profile, setProfile] = useState<LoadResult<Awaited<ReturnType<typeof api.authDemo>>> | null>(null);
  const [selectedAccount, setSelectedAccount] = useState<string>();
  const [balance, setBalance] = useState<LoadResult<AccountBalance> | null>(null);
  const [documents, setDocuments] = useState<LoadResult<BankDocument[]> | null>(null);
  const [operationsReload, setOperationsReload] = useState(0);
  const [filter, setFilter] = useState<OperationFilter>("all");
  const [chatOpen, setChatOpen] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const activeRequest = useRef<AbortController>(null);
  const balanceRequest = useRef<AbortController>(null);
  const chatButton = useRef<HTMLButtonElement>(null);
  const token = profile?.value?.token;
  const accounts = profile?.value?.client.accounts ?? [];
  const accountNumber = accounts.find((account) => account === selectedAccount) ?? accounts[0];

  useEffect(() => {
    const controller = new AbortController();
    activeRequest.current = controller;
    const { signal } = controller;

    async function load() {
      try {
        const session = await api.authDemo(clientId, signal);
        if (signal.aborted) return;
        setProfile({ value: session });

      } catch {
        if (!signal.aborted) setProfile({ error: "Не удалось загрузить демо-клиента." });
      }
    }

    void load();
    return () => controller.abort();
  }, [clientId, retry]);

  useEffect(() => {
    if (!token || !accountNumber) return;
    const controller = new AbortController();
    balanceRequest.current = controller;
    const { signal } = controller;

    void api.getBalance(token, accountNumber, signal).then((value) => {
      if (!signal.aborted) setBalance({ value });
    }, () => {
      if (!signal.aborted) setBalance({ error: "Не удалось загрузить баланс." });
    });

    return () => controller.abort();
  }, [accountNumber, token]);

  useEffect(() => {
    if (!token) return;
    const request = new AbortController();
    const clientRequest = activeRequest.current;
    const { signal } = request;

    void api.listDocuments(token, clientId, signal).then((value) => {
      if (signal.aborted || clientRequest?.signal.aborted) return;
      setDocuments({ value });
    }, () => {
      if (!signal.aborted && !clientRequest?.signal.aborted) setDocuments({ error: "Не удалось загрузить операции." });
    });

    return () => request.abort();
  }, [clientId, operationsReload, token]);

  function resetClientData() {
    activeRequest.current?.abort();
    balanceRequest.current?.abort();
    setProfile(null);
    setBalance(null);
    setDocuments(null);
    setChatOpen(false);
    setCopyStatus("");
  }

  const amount = balance?.value;
  // The mock exposes outgoing payment orders (PAYDOCBY).
  const visibleOperations = filter === "in" ? [] : documents?.value ?? [];

  async function copyIban() {
    if (!accountNumber) return;
    const signal = balanceRequest.current?.signal;
    try {
      await navigator.clipboard.writeText(accountNumber);
      if (!signal?.aborted) setCopyStatus("IBAN скопирован.");
    } catch {
      if (!signal?.aborted) setCopyStatus("Не удалось скопировать IBAN.");
    }
  }

  return (
    <div className="phone">
      <div className="home" inert={chatOpen}>
        <header className="topbar">
          <span className="avatar"><HomeIcon name="user" /></span>
          <label className="client-picker">
            <span>Демо-клиент</span>
            <select
              value={clientId}
              onChange={(event) => {
                resetClientData();
                setClientId(Number(event.target.value));
                setSelectedAccount(undefined);
                setFilter("all");
              }}
            >
              {DEMO_CLIENTS.map((client) => (
                <option key={client.id} value={client.id}>{client.name}</option>
              ))}
            </select>
            <HomeIcon name="chevron" />
          </label>
          <button className="icon-btn" type="button" aria-label="Настройки" disabled>
            <HomeIcon name="settings" />
          </button>
          <button className="icon-btn" type="button" aria-label="Уведомления" disabled>
            <HomeIcon name="bell" />
          </button>
        </header>

        <main className="scroll">
          <section className="account-card" aria-labelledby="account-heading">
            <div className="account-heading">
              <div>
                <p>Текущий расчётный счёт</p>
                <h1 id="account-heading">{accounts.length > 1 ? "Мои счета" : "Основной"}</h1>
              </div>
              {accounts.length > 1 ? (
                <select
                  className="account-picker"
                  aria-label="Выбрать счёт"
                  value={accountNumber}
                  onChange={(event) => {
                    balanceRequest.current?.abort();
                    setBalance(null);
                    setCopyStatus("");
                    setSelectedAccount(event.target.value);
                  }}
                >
                  {accounts.map((account, index) => (
                    <option key={account} value={account}>
                      {index === 0 ? "Основной" : `Счёт ${index + 1}`} · {account.slice(-4)}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="account-icon"><HomeIcon name="wallet" /></span>
              )}
            </div>

            <div className="account-details" aria-live="polite">
              <div className="iban-row">
                <p className="iban"><span>IBAN</span> {accountNumber ?? "—"}</p>
                {accountNumber && (
                  <button className="copy-iban" type="button" aria-label="Скопировать IBAN" onClick={copyIban}>
                    <HomeIcon name="copy" />
                  </button>
                )}
              </div>
              <div className="balance">
                {amount ? (
                  <>{balanceFormat.format(Number(amount.balance))} <small>{amount.currency.alphaCode}</small></>
                ) : "—"}
              </div>
              {!profile || (accountNumber && !balance) ? <p className="account-status">Загружаем данные счёта…</p> : null}
              {profile?.value && !accountNumber && <p className="account-status">У клиента нет счетов.</p>}
              {balance?.error && <p className="account-status">{balance.error}</p>}
              {profile?.error && <p className="account-status">{profile.error}</p>}
              {copyStatus && <p className="account-status">{copyStatus}</p>}
            </div>

            <div className="account-actions">
              <button type="button" disabled><HomeIcon name="details" /> Реквизиты</button>
              <button type="button" disabled><HomeIcon name="document" /> Выписка</button>
            </div>
          </section>

          {(profile?.error || balance?.error || documents?.error) && (
            <button
              className="retry-btn"
              type="button"
              onClick={() => {
                resetClientData();
                setRetry((value) => value + 1);
              }}
            >
              Обновить данные
            </button>
          )}

          <div className="quick">
            <button type="button" disabled><HomeIcon name="pen" /> На подпись</button>
            <button type="button" disabled><HomeIcon name="chat" /> Переписка</button>
          </div>

          <ul className="promo-strip" aria-label="Предложения для бизнеса" tabIndex={0}>
            <li className="promo-card">
              Канал для бизнеса
              <HomeIcon name="chat" />
            </li>
            <li className="promo-card">
              Реферальная программа
              <HomeIcon name="user" />
            </li>
            <li className="promo-card">
              ДМС для бизнеса
              <HomeIcon name="plus" />
            </li>
          </ul>

          <section className="operations" aria-labelledby="operations-heading">
            <div className="operations-heading">
              <h2 id="operations-heading">Операции по счетам</h2>
              <span>По всем счетам</span>
              <span className="operations-demo-note">В демо доступны только исходящие платежи.</span>
            </div>
            <div className="tabs" role="group" aria-label="Тип операций">
              {operationFilters.map(({ id, label }) => (
                <button
                  key={id}
                  className="tab"
                  type="button"
                  aria-pressed={filter === id}
                  onClick={() => setFilter(id)}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="operations-content" aria-live="polite">
              {profile?.error || documents?.error ? (
                <p className="empty">{documents?.error ?? "Операции недоступны."}</p>
              ) : !documents ? (
                <p className="empty">Загружаем операции…</p>
              ) : visibleOperations.length ? (
                <ul className="operation-list">
                  {visibleOperations.map((document) => {
                    const attributes = attrMap(document.attributes);
                    const operationAmount = attributes.COMMON_COLUMNS_AMOUNT;
                    return (
                      <li key={document.id} className="operation">
                        <span className="operation-icon"><HomeIcon name="outgoing" /></span>
                        <div className="operation-details">
                          <strong>{attributes.COMMON_COLUMNS_CONTRAGENT || "Платёж"}</strong>
                          {attributes.PAYMENT_PURPOSE && <p>{attributes.PAYMENT_PURPOSE}</p>}
                        </div>
                        <div className="operation-amount">
                          <strong>{operationAmount ? `−${balanceFormat.format(Number(operationAmount))} BYN` : "—"}</strong>
                          <p>{attributes.COMMON_COLUMNS_DOC_DATE}</p>
                          <p>{document.status.name}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="empty">{filter === "in" ? "В демо нет входящих операций." : "Операций пока нет."}</p>
              )}
            </div>
          </section>
        </main>

        <button
          className="fab"
          type="button"
          aria-label="ИИ агент"
          title="ИИ агент"
          aria-haspopup="dialog"
          ref={chatButton}
          disabled={!token}
          onClick={() => setChatOpen(true)}
        >
          <HomeIcon name="chat" />
          <span className="fab-label">ИИ агент</span>
        </button>

        <nav className="bottom-nav" aria-label="Основное меню">
          <button className="nav-item" type="button" aria-current="page"><HomeIcon name="home" />Главная</button>
          <button className="nav-item" type="button" disabled><HomeIcon name="document" />Документы</button>
          <button className="nav-item nav-create" type="button" disabled><HomeIcon name="plus" />Создать</button>
          <button className="nav-item" type="button" disabled><HomeIcon name="grid" />Продукты</button>
          <button className="nav-item" type="button" disabled><HomeIcon name="info" />Инфо</button>
        </nav>
      </div>

      {chatOpen && token && (
        <ChatSheet
          token={token}
          onClose={() => {
            setChatOpen(false);
            setOperationsReload((value) => value + 1);
            requestAnimationFrame(() => chatButton.current?.focus());
          }}
        />
      )}
    </div>
  );
}
