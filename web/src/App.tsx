import { useEffect, useRef, useState } from "react";
import type { AccountBalance, BankDocument } from "@vadarod/shared";
import { attrMap, documentStatusIds } from "@vadarod/shared";
import * as api from "./api";
import { DEMO_CLIENTS } from "./clients";
import { ChatSheet } from "./ChatSheet";
import { AiLogo } from "./AiLogo";
import { HomeIcon } from "./HomeIcon";
import { nextUiLang, readUiLang, saveUiLang, t, UI_LANGS, type UiLang } from "./i18n";
import { paymentRehearsalLink, paymentRehearsalPrompt } from "./paymentRehearsal";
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
  { id: "home", label: "Главная", icon: "home", className: "" },
  { id: "documents", label: "Документы", icon: "document", className: "" },
  { id: "payments", label: "Платежи", icon: "plus", className: "nav-create" },
  { id: "products", label: "Продукты", icon: "grid", className: "" },
  { id: "info", label: "Инфо", icon: "info", className: "" },
] as const;

const promoStories = [
  { title: "Канал для бизнеса", icon: "chat", prompt: "Какие важные бизнес-новости и налоги на ближайшую неделю?" },
  { title: "Реферальная программа", icon: "user", prompt: "Как работает реферальная программа?" },
  { title: "ДМС для бизнеса", icon: "plus", prompt: "Как подключить ДМС для бизнеса?" },
  { title: "Онлайн-овердрафт", icon: "wallet", prompt: "Проверь, хватает ли кэша или нужен овердрафт" },
  { title: "Эквайринг для бизнеса", icon: "details", prompt: "Какие условия по эквайрингу?" },
] as const;

const titles = {
  documents: "Документы",
  payments: "Платежи",
  products: "Продукты и услуги",
  info: "Инфо",
  accounts: "Выбор счёта",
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
  const [openRehearsal] = useState(() => new URLSearchParams(location.search).get("demo") === paymentRehearsalLink);
  const [chatOpen, setChatOpen] = useState(openRehearsal);
  const [chatPrompt, setChatPrompt] = useState<string | undefined>(openRehearsal ? paymentRehearsalPrompt : undefined);
  const [chatAutoVoice, setChatAutoVoice] = useState(false);
  const [insightDismissed, setInsightDismissed] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      return localStorage.getItem("rakhunak-theme") === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  });
  const [slideIndex, setSlideIndex] = useState(0);
  const [slideDir, setSlideDir] = useState<"next" | "prev">("next");
  const [copyStatus, setCopyStatus] = useState("");
  const [lang, setLang] = useState<UiLang>(readUiLang);
  const [demoAuthed, setDemoAuthed] = useState(() => {
    try {
      return sessionStorage.getItem("rakhunak-demo-auth") === "1";
    } catch {
      return true;
    }
  });
  const [demoKey, setDemoKey] = useState("DEMO-2026");
  const copy = t(lang);
  const swipeStartX = useRef<number | null>(null);
  const fabHoldTimer = useRef<number | null>(null);
  const fabLongPressed = useRef(false);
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
  const accountSlides: (string | undefined)[] = accounts.length ? accounts : [undefined];
  const totalSlides = accountSlides.length + 1;
  const activeSlide = Math.min(slideIndex, totalSlides - 1);
  const isSummarySlide = activeSlide === accountSlides.length;
  const pendingCount = documents?.value?.filter(({ status }) =>
    status.id === documentStatusIds.readyToSign || status.id === documentStatusIds.awaitingSecondSign,
  ).length ?? 0;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("rakhunak-theme", theme);
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
    saveUiLang(lang);
  }, [lang]);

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
    setSlideIndex(0);
    setFilter("all");
  }

  function changeAccount(account: string) {
    const index = accounts.indexOf(account);
    if (index >= 0) setSlideIndex(index);
    if (account === accountNumber) return;
    balanceRequest.current?.abort();
    setBalance(null);
    setCopyStatus("");
    setSelectedAccount(account);
  }

  function goToSlide(nextIndex: number) {
    const normalized = ((nextIndex % totalSlides) + totalSlides) % totalSlides;
    if (normalized === activeSlide) return;
    const forwardDist = (normalized - activeSlide + totalSlides) % totalSlides;
    const backwardDist = (activeSlide - normalized + totalSlides) % totalSlides;
    setSlideDir(forwardDist <= backwardDist ? "next" : "prev");
    setSlideIndex(normalized);
    const targetAccount = accountSlides[normalized];
    if (targetAccount && targetAccount !== accountNumber) {
      balanceRequest.current?.abort();
      setBalance(null);
      setCopyStatus("");
      setSelectedAccount(targetAccount);
    }
  }

  function clearFabHold() {
    if (fabHoldTimer.current !== null) {
      window.clearTimeout(fabHoldTimer.current);
      fabHoldTimer.current = null;
    }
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

  function openChat(source?: HTMLButtonElement | string, startVoice = false) {
    if (source instanceof HTMLButtonElement) chatTrigger.current = source;
    setChatPrompt(typeof source === "string" ? source : undefined);
    setChatAutoVoice(startVoice);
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

  function enterDemo(event: React.FormEvent) {
    event.preventDefault();
    if (!demoKey.trim()) return;
    try {
      sessionStorage.setItem("rakhunak-demo-auth", "1");
    } catch {
      // Ignore sessionStorage restrictions.
    }
    setDemoAuthed(true);
  }

  if (!demoAuthed) {
    return (
      <div className="phone">
        <main className="demo-login-screen">
          <form className="demo-login-card" onSubmit={enterDemo}>
            <div className="demo-login-brand">
              <AiLogo size={54} />
              <h1>{copy.loginTitle}</h1>
              <p className="muted">{copy.loginSub}</p>
            </div>
            <div className="lang-pills" role="group" aria-label={copy.langTitle}>
              {UI_LANGS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`lang-pill${lang === item.id ? " active" : ""}`}
                  aria-pressed={lang === item.id}
                  onClick={() => setLang(item.id)}
                >
                  {item.code} · {item.label}
                </button>
              ))}
            </div>
            <label className="demo-login-field">
              <span>{copy.loginClient}</span>
              <select
                value={clientId}
                onChange={(event) => {
                  resetClientData();
                  setClientId(Number(event.target.value));
                  setSelectedAccount(undefined);
                }}
              >
                {DEMO_CLIENTS.map((client) => (
                  <option key={client.id} value={client.id}>{client.name}</option>
                ))}
              </select>
            </label>
            <label className="demo-login-field">
              <span>{copy.loginKey}</span>
              <input
                type="password"
                value={demoKey}
                onChange={(event) => setDemoKey(event.target.value)}
                required
              />
            </label>
            <button type="submit" className="primary full-btn">{copy.loginBtn}</button>
          </form>
        </main>
      </div>
    );
  }

  return (
    <div className="phone">
      <div className={screen === "home" ? "home" : "home has-screen-header"} inert={chatOpen}>
        {screen !== "home" && (
          <header className="screen-header">
            {navigation.length > 1 && (
              <button type="button" className="icon-btn" aria-label="Назад" onClick={goBack}><HomeIcon name="back" /></button>
            )}
            <h1>{titles[screen]}</h1>
          </header>
        )}

        {screen === "home" ? (
          <main className="scroll" key="home">
            <div className="tab-view">
              <div
                className="hero-surface"
                data-slide-theme={isSummarySlide ? "teal" : activeSlide % 2 === 1 ? "emerald" : "graphite"}
              >
                <header className="topbar">
                  <span className="avatar"><HomeIcon name="user" /></span>
                  <button
                    type="button"
                    className="client-picker"
                    aria-haspopup="dialog"
                    aria-label={`Выбрать организацию. Сейчас: ${clientName}`}
                    onClick={() => organizationDialog.current?.showModal()}
                  >
                    <span className="client-picker-label">{copy.organization}</span>
                    <span className="client-picker-value">
                      <span className="client-picker-name">{clientName}</span>
                      <HomeIcon name="chevron" />
                    </span>
                  </button>
                  <button
                    className="icon-btn lang-btn"
                    type="button"
                    aria-label={copy.langTitle}
                    title={copy.langTitle}
                    onClick={() => setLang((cur) => nextUiLang(cur))}
                  >
                    {lang.toUpperCase()}
                  </button>
                  <button
                    className="icon-btn theme-btn"
                    type="button"
                    aria-label={theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему"}
                    title={theme === "dark" ? "Светлая тема" : "Тёмная тема"}
                    onClick={() => setTheme((cur) => (cur === "dark" ? "light" : "dark"))}
                  >
                    <HomeIcon name={theme === "dark" ? "sun" : "moon"} />
                  </button>
                  <button className="icon-btn" type="button" aria-label="Настройка счетов" onClick={() => openScreen("accounts")}>
                    <HomeIcon name="settings" />
                  </button>
                  <button className="icon-btn" type="button" aria-label="Уведомления" onClick={() => openScreen("notifications")}>
                    <HomeIcon name="bell" />
                  </button>
                </header>

                <section
                  className="account-card"
                  aria-labelledby="account-heading"
                  onPointerDown={(event) => {
                    if (event.button !== 0 && event.pointerType === "mouse") return;
                    const target = event.target as HTMLElement;
                    if (target.closest("button, select, input")) return;
                    swipeStartX.current = event.clientX;
                  }}
                  onPointerUp={(event) => {
                    if (swipeStartX.current === null) return;
                    const deltaX = event.clientX - swipeStartX.current;
                    swipeStartX.current = null;
                    if (Math.abs(deltaX) > 36) goToSlide(activeSlide + (deltaX < 0 ? 1 : -1));
                  }}
                  onPointerCancel={() => {
                    swipeStartX.current = null;
                  }}
                >
                  <div
                    key={isSummarySlide ? "summary" : (accountNumber ?? `slide-${activeSlide}`)}
                    className={`account-slide slide-${slideDir}`}
                  >
                    {isSummarySlide ? (
                      <div className="account-summary-box" aria-live="polite">
                        <h1 id="account-heading" className="account-summary-title">{copy.totalAvailable}</h1>
                        <ul className="account-summary-list">
                          {amount ? (
                            <li>
                              <strong>{money.format(Number(amount.balance))}</strong>{" "}
                              <span>{amount.currency.alphaCode}</span>
                            </li>
                          ) : (
                            <li><strong>—</strong> <span>BYN</span></li>
                          )}
                          {accounts.slice(1).map((acc) => (
                            <li key={acc} className="account-summary-sub">
                              <span>Счёт · {acc.slice(-4)}</span>
                            </li>
                          ))}
                        </ul>
                        {!profile && <p className="account-status">Загружаем счета…</p>}
                        {profile?.error && <p className="account-status">{profile.error}</p>}
                      </div>
                    ) : (
                      <>
                        <div className="account-heading">
                          <h1 id="account-heading">{copy.checkingAccount}</h1>
                          {accounts.length > 1 ? (
                            <button
                              type="button"
                              className="account-picker"
                              aria-label={`Выбрать счёт. Сейчас: •••• ${accountNumber?.slice(-4)}`}
                              onClick={() => openScreen("accounts")}
                            >
                              <span>•••• {accountNumber?.slice(-4)}</span>
                              <HomeIcon name="chevron" />
                            </button>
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
                          <button type="button" onClick={() => openChat("Покажи информацию по картам и лимитам")}>
                            <HomeIcon name="wallet" /> {copy.cards}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (accountNumber) void copyIban();
                              else openScreen("accounts");
                            }}
                          >
                            <HomeIcon name="details" /> {copy.requisites}
                          </button>
                          <button type="button" onClick={() => openDocuments("Все")}>
                            <HomeIcon name="document" /> {copy.statement}
                          </button>
                          <button type="button" onClick={() => openChat("Есть ли ограничения по счетам?")}>
                            <HomeIcon name="info" /> {copy.limits}
                          </button>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="account-dots" role="tablist" aria-label="Счета и сводка">
                    {Array.from({ length: totalSlides }, (_, index) => {
                      const active = index === activeSlide;
                      const label = index === accountSlides.length
                        ? "Всего доступно на счетах"
                        : index === 0
                          ? "Основной счёт"
                          : `Счёт ${index + 1}`;
                      return (
                        <button
                          key={label}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          aria-label={label}
                          className={active ? "dot active" : "dot"}
                          onClick={() => goToSlide(index)}
                        />
                      );
                    })}
                  </div>
                </section>
              </div>

              <div className="home-sheet">
                <div className="quick">
                  <button type="button" onClick={() => openDocuments("На подпись")}>
                    <span className="quick-ico"><HomeIcon name="pen" /></span>
                    <span className="quick-text">
                      <strong>{copy.toSign}</strong>
                      <span>{copy.newDocs}: {pendingCount}</span>
                    </span>
                  </button>
                  <button type="button" onClick={(event) => openChat(event.currentTarget)}>
                    <span className="quick-ico"><HomeIcon name="chat" /></span>
                    <span className="quick-text">
                      <strong>{copy.correspondence}</strong>
                      <span>{copy.aiChat}</span>
                    </span>
                  </button>
                </div>

                <ul className="promo-strip" aria-label="Предложения для бизнеса" tabIndex={0}>
                  {promoStories.map(({ title, icon, prompt }) => (
                    <li className="promo-card" key={title}>
                      <button type="button" className="promo-inner" onClick={() => openChat(prompt)}>
                        <span>{title}</span>
                        <span className="promo-badge"><HomeIcon name={icon} /></span>
                      </button>
                    </li>
                  ))}
                </ul>

                <section className="operations" aria-labelledby="operations-heading">
                  <div className="operations-heading">
                    <div>
                      <h2 id="operations-heading">{copy.operations}</h2>
                      <span>{copy.allAccounts}</span>
                    </div>
                  </div>
                  <div className="tabs" role="group" aria-label="Тип операций">
                    {operationFilters.map(({ id }) => (
                      <button
                        key={id}
                        className="tab"
                        type="button"
                        aria-pressed={filter === id}
                        onClick={() => setFilter(id)}
                      >
                        {id === "all" ? copy.filterAll : id === "in" ? copy.filterIn : copy.filterOut}
                      </button>
                    ))}
                  </div>
                  <div className="operations-content" aria-live="polite">
                    {profile?.error || documents?.error ? (
                      <div className="empty-retry-wrap">
                        <p className="empty">{documents?.error ?? "Операции недоступны."}</p>
                        <button
                          className="inline-retry-btn"
                          type="button"
                          onClick={() => {
                            resetClientData();
                            setRetry((value) => value + 1);
                          }}
                        >
                          Повторить
                        </button>
                      </div>
                    ) : !documents ? (
                      <p className="empty">Загрузка операций…</p>
                    ) : visibleOperations.length ? (
                      <ul className="operation-list" key={filter}>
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
              </div>
            </div>
          </main>
        ) : (
          <main className="scroll bank-screen" key={screen}>
            {screen === "documents" && (
              <DocumentsView key={documentFilter} documents={documents?.value}
                error={documents?.error ?? profile?.error} initialFilter={documentFilter}
                onRetry={() => {
                  if (profile?.error) {
                    resetClientData();
                    setRetry((value) => value + 1);
                  } else {
                    setDocuments(null);
                    setOperationsReload((value) => value + 1);
                  }
                }} />
            )}
            {screen === "payments" && <PaymentsView />}
            {screen === "products" && <ProductsView />}
            {screen === "info" && (
              <InfoView onAccounts={() => openScreen("accounts")} onNotifications={() => openScreen("notifications")}
                onHelp={() => openScreen("help")} onChat={openChat} hasSession />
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

        {screen === "home" && !insightDismissed && !chatOpen && (
          <div className="proactive-toast" role="status">
            <button
              type="button"
              className="proactive-toast-main"
              onClick={() => {
                setInsightDismissed(true);
                openChat(paymentRehearsalPrompt);
              }}
            >
              <span className="proactive-toast-copy">
                <strong>18 дек. остаток упадёт до 1 400 BYN</strong>
                <span>{paymentRehearsalPrompt}</span>
              </span>
            </button>
            <button
              type="button"
              className="proactive-toast-close"
              aria-label="Скрыть подсказку"
              onClick={() => setInsightDismissed(true)}
            >
              <HomeIcon name="close" />
            </button>
          </div>
        )}

        {screen === "home" && !chatOpen && (
          <button
            className="fab"
            type="button"
            aria-label="ИИ-ассистент"
            title="ИИ-ассистент (удерживайте для голосового запуска)"
            aria-haspopup="dialog"
            onPointerDown={(event) => {
              if (event.pointerType === "mouse" && event.button !== 0) return;
              fabLongPressed.current = false;
              clearFabHold();
              const button = event.currentTarget;
              fabHoldTimer.current = window.setTimeout(() => {
                fabHoldTimer.current = null;
                fabLongPressed.current = true;
                setInsightDismissed(true);
                chatTrigger.current = button;
                openChat(undefined, true);
              }, 320);
            }}
            onPointerUp={clearFabHold}
            onPointerLeave={clearFabHold}
            onPointerCancel={clearFabHold}
            onContextMenu={(event) => event.preventDefault()}
            onClick={(event) => {
              clearFabHold();
              if (fabLongPressed.current) {
                fabLongPressed.current = false;
                return;
              }
              setInsightDismissed(true);
              openChat(event.currentTarget, false);
            }}
          >
            <AiLogo size={32} />
            {!insightDismissed && (
              <span className="fab-badge" aria-label="Есть новый инсайт">{pendingCount + 1}</span>
            )}
          </button>
        )}

        <nav className="bottom-nav" aria-label="Основное меню">
          {tabs.map(({ id, icon, className }) => {
            const label = id === "home"
              ? copy.navHome
              : id === "documents"
                ? copy.navDocs
                : id === "payments"
                  ? copy.navPayments
                  : id === "products"
                    ? copy.navProducts
                    : copy.navInfo;
            return (
              <button className={`nav-item${className ? ` ${className}` : ""}`} type="button" key={id}
                aria-current={activeTab === id ? "page" : undefined}
                onClick={() => id === "documents" ? openDocuments("Все") : setNavigation([id])}>
                <HomeIcon name={icon} />{label}
              </button>
            );
          })}
        </nav>

        <dialog ref={organizationDialog} className="organization-dialog" aria-labelledby="organization-heading"
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
              event.currentTarget.close();
            }
          }}>
          <div className="organization-header">
            <h2 id="organization-heading">Выбор организации</h2>
            <button type="button" className="organization-close" aria-label="Закрыть выбор организации"
              onClick={() => organizationDialog.current?.close()}><HomeIcon name="close" /></button>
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

      {chatOpen && (
        <ChatSheet
          loadingProfile={!profile}
          token={token}
          initialPrompt={chatPrompt}
          autoStartVoice={chatAutoVoice}
          accountBalanceByn={amount ? Number(amount.balance) : undefined}
          pendingDocsCount={pendingCount}
          activeAccountNumber={accountNumber}
          lang={lang}
          onLangChange={setLang}
          onClose={() => {
            setChatOpen(false);
            setChatPrompt(undefined);
            setChatAutoVoice(false);
            setOperationsReload((value) => value + 1);
            requestAnimationFrame(() => chatTrigger.current?.focus());
          }}
        />
      )}
    </div>
  );
}
