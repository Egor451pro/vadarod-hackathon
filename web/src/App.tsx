import { useEffect, useRef, useState } from "react";
import type { AccountBalance, BankDocument } from "@vadarod/shared";
import { attrMap } from "@vadarod/shared";
import * as api from "./api";
import { DEMO_CLIENTS } from "./clients";
import { ChatSheet } from "./ChatSheet";
import { HomeIcon } from "./HomeIcon";
import {
  AccountsView,
  DocumentsView,
  HelpView,
  InfoView,
  NotificationsView,
  PaymentsView,
  ProductsView,
  formatIban,
  money,
} from "./BankViews";

type LoadResult<T> = { value: T; error?: never } | { error: string; value?: never };
type OperationFilter = "all" | "in" | "out";

const operationFilters = [
  { id: "all", label: "Все" },
  { id: "in", label: "Поступления" },
  { id: "out", label: "Списания" },
] as const;

const tabs = [
  { id: "home", label: "Главная", icon: "home" },
  { id: "documents", label: "Документы", icon: "document" },
  { id: "payments", label: "Платежи", icon: "plus" },
  { id: "products", label: "Продукты", icon: "grid" },
  { id: "info", label: "Инфо", icon: "info" },
] as const;

const titles = {
  documents: "Документы",
  payments: "Платежи",
  products: "Продукты и услуги",
  info: "О банке",
  accounts: "Настройка счетов",
  notifications: "Уведомления",
  help: "Работа со счетами",
} as const;

type Screen = "home" | keyof typeof titles;

export function App() {
  const [clientId, setClientId] = useState<number>(DEMO_CLIENTS[0].id);
  const [navigation, setNavigation] = useState<Screen[]>(["home"]);
  const [documentFilter, setDocumentFilter] = useState<"Все" | "На подпись">("Все");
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
  const chatTrigger = useRef<HTMLButtonElement>(null);
  const organizationDialog = useRef<HTMLDialogElement>(null);
  const screen = navigation[navigation.length - 1]!;
  const activeTab = navigation[0]!;
  const clientName = DEMO_CLIENTS.find(({ id }) => id === clientId)?.name;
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
        if (!signal.aborted) setProfile({ error: "Не удалось открыть счета." });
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
      if (!signal.aborted && !clientRequest?.signal.aborted) setDocuments({ error: "Операции недоступны." });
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

  function changeClient(id: number) {
    organizationDialog.current?.close();
    if (id === clientId) return;
    resetClientData();
    setClientId(id);
    setSelectedAccount(undefined);
    setFilter("all");
  }

  function changeAccount(account: string) {
    if (account === accountNumber) return;
    balanceRequest.current?.abort();
    setBalance(null);
    setCopyStatus("");
    setSelectedAccount(account);
  }

  function openScreen(next: Screen) {
    setNavigation((current) => [...current, next]);
  }

  function goBack() {
    setNavigation((current) => current.slice(0, -1));
  }

  function openDocuments(filter: "Все" | "На подпись") {
    setDocumentFilter(filter);
    setNavigation(["documents"]);
  }

  function openChat(button: HTMLButtonElement) {
    chatTrigger.current = button;
    setChatOpen(true);
  }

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
        {screen === "home" ? (
          <header className="topbar">
            <button type="button" className="client-picker" aria-haspopup="dialog"
              aria-label={`Выбрать организацию. Сейчас: ${clientName}`}
              onClick={() => organizationDialog.current?.showModal()}>
              <span className="avatar"><HomeIcon name="user" /></span>
              <span className="client-name">{clientName}</span>
              <HomeIcon name="chevron" />
            </button>
            <button className="icon-btn" type="button" aria-label="Настройка счетов" onClick={() => openScreen("accounts")}>
              <HomeIcon name="settings" />
            </button>
            <button className="icon-btn" type="button" aria-label="Уведомления" onClick={() => openScreen("notifications")}>
              <HomeIcon name="bell" />
            </button>
          </header>
        ) : (
          <header className="screen-header">
            {navigation.length > 1 && (
              <button type="button" className="icon-btn" aria-label="Назад" onClick={goBack}><HomeIcon name="back" /></button>
            )}
            <h1>{titles[screen]}</h1>
          </header>
        )}

        {screen === "home" ? (
        <main className="scroll" key="home">
            <section className="account-card" aria-labelledby="account-heading">
              <div className="account-heading">
                <h1 id="account-heading">Расчётный счёт</h1>
                {accounts.length > 1 ? (
                  <select
                    className="account-picker"
                    aria-label="Выбрать счёт"
                    value={accountNumber}
                    onChange={(event) => changeAccount(event.target.value)}
                  >
                    {accounts.map((account, index) => (
                      <option key={account} value={account}>
                        {index === 0 ? "Основной" : `Счёт ${index + 1}`} · {account.slice(-4)}
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>

              <div className="account-details" aria-live="polite">
                <div className="iban-row">
                  <p className="iban"><span>IBAN</span> {accountNumber ? formatIban(accountNumber) : "—"}</p>
                  {accountNumber && (
                    <button className="copy-iban" type="button" aria-label="Скопировать IBAN" onClick={copyIban}>
                      <HomeIcon name="copy" />
                    </button>
                  )}
                </div>
                <div className="balance">
                  {amount ? (
                    <>{money.format(Number(amount.balance))} <small>{amount.currency.alphaCode}</small></>
                  ) : "—"}
                </div>
                {!profile || (accountNumber && !balance) ? <p className="account-status">Загрузка счёта…</p> : null}
                {profile?.value && !accountNumber && <p className="account-status">Счетов нет.</p>}
                {balance?.error && <p className="account-status">{balance.error}</p>}
                {profile?.error && <p className="account-status">{profile.error}</p>}
                {copyStatus && <p className="account-status">{copyStatus}</p>}
              </div>

              <div className="account-actions">
                <button type="button" disabled><HomeIcon name="wallet" /> Карты</button>
                <button type="button" disabled><HomeIcon name="details" /> Реквизиты</button>
                <button type="button" disabled><HomeIcon name="document" /> Выписка</button>
                <button type="button" disabled><HomeIcon name="info" /> Ограничения</button>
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
              <button type="button" onClick={() => openDocuments("На подпись")}><HomeIcon name="pen" /> На подпись</button>
              <button type="button" disabled={!token} onClick={(event) => openChat(event.currentTarget)}><HomeIcon name="chat" /> Переписка</button>
            </div>

            <ul className="promo-strip" aria-label="Предложения для бизнеса" tabIndex={0}>
              <li className="promo-card">
                Кредитный лимит
                <HomeIcon name="chart" />
              </li>
              <li className="promo-card">
                Депозиты
                <HomeIcon name="wallet" />
              </li>
              <li className="promo-card">
                Пакеты услуг
                <HomeIcon name="briefcase" />
              </li>
            </ul>

            <section className="operations" aria-labelledby="operations-heading">
              <div className="operations-heading">
                <h2 id="operations-heading">Операции</h2>
                <span>По всем счетам</span>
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
                  <p className="empty">Загрузка операций…</p>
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
                            <strong>{operationAmount ? `−${money.format(Number(operationAmount))} BYN` : "—"}</strong>
                            <p>{attributes.COMMON_COLUMNS_DOC_DATE}</p>
                            <p>{document.status.name}</p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="empty">{filter === "in" ? "Поступлений нет." : "Операций нет."}</p>
                )}
              </div>
            </section>
          </main>
        ) : (
          <main className="scroll bank-screen" key={screen}>
            {screen === "documents" && (
              <DocumentsView key={documentFilter} documents={documents?.value}
                error={documents?.error ?? profile?.error} initialFilter={documentFilter} />
            )}
            {screen === "payments" && <PaymentsView />}
            {screen === "products" && <ProductsView />}
            {screen === "info" && (
              <InfoView onAccounts={() => openScreen("accounts")} onNotifications={() => openScreen("notifications")}
                onHelp={() => openScreen("help")} onChat={openChat} hasSession={Boolean(token)} />
            )}
            {screen === "accounts" && (
              <AccountsView accounts={accounts} token={token} activeAccount={accountNumber}
                onSelect={(account) => { changeAccount(account); setNavigation(["home"]); }}
                onHelp={() => openScreen("help")} />
            )}
            {screen === "notifications" && <NotificationsView />}
            {screen === "help" && <HelpView onDone={goBack} />}
          </main>
        )}

        {screen === "home" && (
          <button className="fab" type="button" aria-label="Чат" title="Чат" aria-haspopup="dialog"
            disabled={!token} onClick={(event) => openChat(event.currentTarget)}>
            <HomeIcon name="chat" />
          </button>
        )}

        <nav className="bottom-nav" aria-label="Основное меню">
          {tabs.map(({ id, label, icon }) => (
            <button className="nav-item" type="button" key={id}
              aria-current={activeTab === id ? "page" : undefined}
              onClick={() => id === "documents" ? openDocuments("Все") : setNavigation([id])}>
              <HomeIcon name={icon} />{label}
            </button>
          ))}
        </nav>

        <dialog ref={organizationDialog} className="organization-dialog" aria-labelledby="organization-heading">
          <div className="organization-header">
            <h2 id="organization-heading">Выбор организации</h2>
            <button type="button" className="inline-link" onClick={() => organizationDialog.current?.close()}>Закрыть</button>
          </div>
          <ul className="bank-list">
            {DEMO_CLIENTS.map(({ id, name }) => (
              <li key={id}>
                <button type="button" className="bank-link account-choice" aria-pressed={id === clientId}
                  onClick={() => changeClient(id)}>
                  <HomeIcon name="user" /><span>{name}</span>{id === clientId && <HomeIcon name="check" />}
                </button>
              </li>
            ))}
          </ul>
        </dialog>
      </div>

      {chatOpen && token && (
        <ChatSheet
          token={token}
          onClose={() => {
            setChatOpen(false);
            setOperationsReload((value) => value + 1);
            requestAnimationFrame(() => chatTrigger.current?.focus());
          }}
        />
      )}
    </div>
  );
}
