import { useEffect, useRef, useState } from "react";
import type { AccountBalance, BankDocument } from "@vadarod/shared";
import { attrMap } from "@vadarod/shared";
import * as api from "./api";
import { DEMO_CLIENTS } from "./clients";
import { ChatSheet } from "./ChatSheet";
import { AiLogo } from "./AiLogo";
import { HomeIcon } from "./HomeIcon";

type LoadResult<T> = { value: T; error?: never } | { error: string; value?: never };
type OperationFilter = "all" | "in" | "out";
type NavTab = "home" | "documents" | "create" | "products" | "info";
type DocsFilter = "all" | "pending" | "executed";
type DemoFault = "none" | "bank_500" | "ambiguous" | "empty";

const operationFilters = [
  { id: "all", label: "Все" },
  { id: "in", label: "Поступления" },
  { id: "out", label: "Списания" },
] as const;

const navTabs: Array<{ id: NavTab; label: string; icon: "home" | "document" | "plus" | "grid" | "info"; className?: string }> = [
  { id: "home", label: "Главная", icon: "home" },
  { id: "documents", label: "Документы", icon: "document" },
  { id: "create", label: "Создать", icon: "plus", className: "nav-create" },
  { id: "products", label: "Продукты", icon: "grid" },
  { id: "info", label: "Инфо", icon: "info" },
];

const businessProducts = [
  {
    id: "cards",
    title: "Корпоративные карты",
    desc: "Мгновенный выпуск виртуальных и пластиковых карт с лимитами по сотрудникам",
    badge: "0 BYN / 3 мес",
    prompt: "Расскажи про корпоративные карты и лимиты",
  },
  {
    id: "acquiring",
    title: "Торговый и интернет-эквайринг",
    desc: "Приём платежей по картам и QR с зачислением выручки день в день",
    badge: "от 1.5%",
    prompt: "Какие условия по эквайрингу для моего бизнеса?",
  },
  {
    id: "dms",
    title: "ДМС для бизнеса",
    desc: "Медицинское страхование команды с подключением онлайн за 1 день",
    badge: "Для команд от 3 чел.",
    prompt: "Как подключить ДМС для сотрудников?",
  },
  {
    id: "overdraft",
    title: "Онлайн-овердрафт",
    desc: "Покрытие кассовых разрывов без залога и визита в отделение",
    badge: "Решение за 5 мин",
    prompt: "Проверь, хватает ли кэша или нужен ли овердрафт",
  },
  {
    id: "channel",
    title: "Канал для бизнеса",
    desc: "Разборы законов, налоговых сроков и банковских лайфхаков",
    badge: "Дайджест",
    prompt: "Какие важные бизнес-новости и налоги на ближайшую неделю?",
  },
  {
    id: "referral",
    title: "Реферальная программа",
    desc: "Бонус на расчётный счёт за каждого приведённого партнёра",
    badge: "Бонус 150 BYN",
    prompt: "Как работает реферальная программа?",
  },
];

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
  const [activeTab, setActiveTab] = useState<NavTab>("home");
  const [docsFilter, setDocsFilter] = useState<DocsFilter>("all");
  const [chatOpen, setChatOpen] = useState(false);
  const [chatPrompt, setChatPrompt] = useState<string | undefined>(undefined);
  const [chatAutoVoice, setChatAutoVoice] = useState(false);
  const fabHoldTimer = useRef<number | null>(null);
  const fabLongPressed = useRef(false);
  const [insightDismissed, setInsightDismissed] = useState(false);
  const [demoFault, setDemoFault] = useState<DemoFault>("none");
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    try {
      return localStorage.getItem("rakhunak-theme") === "dark" ? "dark" : "light";
    } catch {
      return "light";
    }
  });
  const [copyStatus, setCopyStatus] = useState("");
  const [slideIndex, setSlideIndex] = useState(0);
  const [slideDir, setSlideDir] = useState<"next" | "prev">("next");
  const swipeStartX = useRef<number | null>(null);
  const activeRequest = useRef<AbortController>(null);
  const balanceRequest = useRef<AbortController>(null);
  const chatButton = useRef<HTMLButtonElement>(null);
  const token = profile?.value?.token;
  const accounts = profile?.value?.client.accounts ?? [];
  const accountNumber = accounts.find((account) => account === selectedAccount) ?? accounts[0];
  const accountSlides: (string | undefined)[] = accounts.length ? accounts : [undefined];
  const totalSlides = accountSlides.length + 1;
  const activeSlide = Math.min(slideIndex, totalSlides - 1);
  const isSummarySlide = activeSlide === accountSlides.length;
  const currentClient = DEMO_CLIENTS.find((c) => c.id === clientId) ?? DEMO_CLIENTS[0];

  function openChat(prompt?: string, startVoice = false) {
    setChatPrompt(prompt);
    setChatAutoVoice(startVoice);
    setChatOpen(true);
  }

  function clearFabHold() {
    if (fabHoldTimer.current !== null) {
      window.clearTimeout(fabHoldTimer.current);
      fabHoldTimer.current = null;
    }
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("rakhunak-theme", theme);
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }, [theme]);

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
  const allDocuments = documents?.value ?? [];
  const pendingCount = allDocuments.filter((d) => d.status.id === 17010).length;
  const filteredDocuments = docsFilter === "pending"
    ? allDocuments.filter((d) => d.status.id === 17010)
    : docsFilter === "executed"
      ? allDocuments.filter((d) => d.status.id !== 17010)
      : allDocuments;

  async function copyIban(value = accountNumber) {
    if (!value) return;
    const signal = balanceRequest.current?.signal;
    try {
      await navigator.clipboard.writeText(value);
      if (!signal?.aborted) setCopyStatus("IBAN скопирован.");
    } catch {
      if (!signal?.aborted) setCopyStatus("Не удалось скопировать IBAN.");
    }
  }

  return (
    <div className="phone">
      <div className="home" inert={chatOpen}>
        <main className="scroll">
          {activeTab === "home" && (
            <div className="tab-view" key="home">
              <div className="hero-surface">
                <header className="topbar">
                  <span className="avatar"><HomeIcon name="user" /></span>
                  <label className="client-picker">
                    <span className="client-picker-label">Демо-клиент</span>
                    <span className="client-picker-value" aria-hidden="true">
                      <span className="client-picker-name">{currentClient.name}</span>
                      <HomeIcon name="chevron" />
                    </span>
                    <select
                      aria-label="Демо-клиент"
                      value={clientId}
                      onChange={(event) => {
                        resetClientData();
                        setClientId(Number(event.target.value));
                        setSelectedAccount(undefined);
                        setSlideIndex(0);
                        setFilter("all");
                      }}
                    >
                      {DEMO_CLIENTS.map((client) => (
                        <option key={client.id} value={client.id}>{client.name}</option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="icon-btn theme-btn"
                    type="button"
                    aria-label={theme === "dark" ? "Включить светлую тему" : "Включить тёмную тему"}
                    title={theme === "dark" ? "Светлая тема" : "Тёмная тема"}
                    onClick={() => setTheme((cur) => (cur === "dark" ? "light" : "dark"))}
                  >
                    <HomeIcon name={theme === "dark" ? "sun" : "moon"} />
                  </button>
                  <button
                    className="icon-btn"
                    type="button"
                    aria-label="Настройки и информация"
                    onClick={() => setActiveTab("info")}
                  >
                    <HomeIcon name="settings" />
                  </button>
                  <button
                    className="icon-btn"
                    type="button"
                    aria-label="Уведомления и документы"
                    onClick={() => {
                      setDocsFilter("pending");
                      setActiveTab("documents");
                    }}
                  >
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
                    if (Math.abs(deltaX) > 36) {
                      goToSlide(activeSlide + (deltaX < 0 ? 1 : -1));
                    }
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
                        <h1 id="account-heading" className="account-summary-title">Всего доступно на счетах:</h1>
                        <ul className="account-summary-list">
                          {amount ? (
                            <li>
                              <strong>{balanceFormat.format(Number(amount.balance))}</strong>{" "}
                              <span>{amount.currency.alphaCode}</span>
                            </li>
                          ) : (
                            <li>
                              <strong>—</strong> <span>BYN</span>
                            </li>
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
                          <h1 id="account-heading">Расчётный счёт</h1>
                          {accounts.length > 1 ? (
                            <select
                              className="account-picker"
                              aria-label="Выбрать счёт"
                              value={accountNumber}
                              onChange={(event) => {
                                const idx = accounts.indexOf(event.target.value);
                                if (idx >= 0) {
                                  goToSlide(idx);
                                } else {
                                  balanceRequest.current?.abort();
                                  setBalance(null);
                                  setCopyStatus("");
                                  setSelectedAccount(event.target.value);
                                }
                              }}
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
                            <p className="iban"><span>IBAN</span> {accountNumber ?? "—"}</p>
                            {accountNumber && (
                              <button className="copy-iban" type="button" aria-label="Скопировать IBAN" onClick={() => void copyIban()}>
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
                          <button type="button" onClick={() => openChat("Покажи информацию по картам и лимитам")}>
                            <HomeIcon name="wallet" /> Карты
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (accountNumber) void copyIban();
                              else setActiveTab("info");
                            }}
                          >
                            <HomeIcon name="details" /> Реквизиты
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDocsFilter("all");
                              setActiveTab("documents");
                            }}
                          >
                            <HomeIcon name="document" /> Выписка
                          </button>
                          <button type="button" onClick={() => openChat("Есть ли ограничения по счетам?")}>
                            <HomeIcon name="info" /> Огранич-я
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
                  <button
                    type="button"
                    onClick={() => {
                      setDocsFilter("pending");
                      setActiveTab("documents");
                    }}
                  >
                    <span className="quick-ico"><HomeIcon name="pen" /></span>
                    <span className="quick-text">
                      <strong>На подпись</strong>
                      <span>Новых: {pendingCount}</span>
                    </span>
                  </button>
                  <button type="button" onClick={() => openChat()}>
                    <span className="quick-ico"><HomeIcon name="chat" /></span>
                    <span className="quick-text">
                      <strong>Переписка</strong>
                      <span>ИИ-чат</span>
                    </span>
                  </button>
                </div>

                <ul className="promo-strip" aria-label="Предложения для бизнеса" tabIndex={0}>
                  <li className="promo-card">
                    <button
                      type="button"
                      className="promo-inner"
                      onClick={() => openChat("Какие важные бизнес-новости и налоги на ближайшую неделю?")}
                    >
                      <span>Канал для бизнеса</span>
                      <span className="promo-badge"><HomeIcon name="chat" /></span>
                    </button>
                  </li>
                  <li className="promo-card">
                    <button
                      type="button"
                      className="promo-inner"
                      onClick={() => openChat("Как работает реферальная программа?")}
                    >
                      <span>Реферальная программа</span>
                      <span className="promo-badge"><HomeIcon name="user" /></span>
                    </button>
                  </li>
                  <li className="promo-card">
                    <button
                      type="button"
                      className="promo-inner"
                      onClick={() => openChat("Как подключить ДМС для бизнеса?")}
                    >
                      <span>ДМС для бизнеса</span>
                      <span className="promo-badge"><HomeIcon name="plus" /></span>
                    </button>
                  </li>
                  <li className="promo-card">
                    <button
                      type="button"
                      className="promo-inner"
                      onClick={() => openChat("Проверь, хватает ли кэша или нужен овердрафт")}
                    >
                      <span>Онлайн-овердрафт</span>
                      <span className="promo-badge"><HomeIcon name="wallet" /></span>
                    </button>
                  </li>
                  <li className="promo-card">
                    <button
                      type="button"
                      className="promo-inner"
                      onClick={() => openChat("Какие условия по эквайрингу?")}
                    >
                      <span>Эквайринг для бизнеса</span>
                      <span className="promo-badge"><HomeIcon name="details" /></span>
                    </button>
                  </li>
                </ul>

                <section className="operations" aria-labelledby="operations-heading">
                  <div className="operations-heading">
                    <div>
                      <h2 id="operations-heading">ОПЕРАЦИИ ПО СЧЕТАМ</h2>
                      <span>За все время</span>
                    </div>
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
                      <p className="empty">Загружаем операции…</p>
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
              </div>
            </div>
          )}

          {activeTab === "documents" && (
            <div className="tab-view" key="documents">
              <div className="hero-surface hero-compact">
                <h1>Документы</h1>
                <p>Платёжные поручения и статусы банка</p>
              </div>
              <div className="home-sheet tab-sheet">
                <div className="tabs" role="group" aria-label="Фильтр документов">
                  <button className="tab" type="button" aria-pressed={docsFilter === "all"} onClick={() => setDocsFilter("all")}>Все</button>
                  <button className="tab" type="button" aria-pressed={docsFilter === "pending"} onClick={() => setDocsFilter("pending")}>
                    На подпись ({pendingCount})
                  </button>
                  <button className="tab" type="button" aria-pressed={docsFilter === "executed"} onClick={() => setDocsFilter("executed")}>Исполнены</button>
                </div>

                {profile?.error || documents?.error ? (
                  <div className="tab-card">
                    <p className="empty">{documents?.error ?? "Документы недоступны."}</p>
                    <button
                      className="retry-btn"
                      type="button"
                      onClick={() => {
                        resetClientData();
                        setRetry((v) => v + 1);
                      }}
                    >
                      Обновить данные
                    </button>
                  </div>
                ) : !documents ? (
                  <p className="empty">Загружаем документы…</p>
                ) : filteredDocuments.length ? (
                  <ul className="operation-list tab-card-list" key={docsFilter}>
                    {filteredDocuments.map((doc) => {
                      const attributes = attrMap(doc.attributes);
                      const operationAmount = attributes.COMMON_COLUMNS_AMOUNT;
                      return (
                        <li key={doc.id} className="operation tab-card">
                          <span className="operation-icon"><HomeIcon name="document" /></span>
                          <div className="operation-details">
                            <strong>{attributes.COMMON_COLUMNS_CONTRAGENT || `Документ №${doc.id}`}</strong>
                            {attributes.PAYMENT_PURPOSE && <p>{attributes.PAYMENT_PURPOSE}</p>}
                            <button
                              type="button"
                              className="inline-ai-btn"
                              onClick={() => openChat(`Разбери платёж №${doc.id}`)}
                            >
                              Разобрать с ИИ
                            </button>
                          </div>
                          <div className="operation-amount">
                            <strong>{operationAmount ? `−${balanceFormat.format(Number(operationAmount))} BYN` : "—"}</strong>
                            <p>{attributes.COMMON_COLUMNS_DOC_DATE}</p>
                            <p>{doc.status.name}</p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="tab-card">
                    <p className="empty">Нет документов по выбранному фильтру.</p>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "create" && (
            <div className="tab-view" key="create">
              <div className="hero-surface hero-compact">
                <h1>Создать</h1>
                <p>Быстрые платежи и сценарии с ИИ-ассистентом</p>
              </div>
              <div className="home-sheet tab-sheet">
                <div className="action-grid">
                  <button type="button" className="action-tile" onClick={() => openChat("Помоги создать платёж контрагенту")}>
                    <span className="action-tile-ico"><HomeIcon name="pen" /></span>
                    <div>
                      <strong>Платёж контрагенту</strong>
                      <span>Черновик с проверкой реквизитов</span>
                    </div>
                  </button>
                  <button type="button" className="action-tile" onClick={() => openChat("Повтори последний платёж")}>
                    <span className="action-tile-ico"><HomeIcon name="outgoing" /></span>
                    <div>
                      <strong>Повторить платёж</strong>
                      <span>На основе недавних списаний</span>
                    </div>
                  </button>
                  <button type="button" className="action-tile" onClick={() => openChat("Покажи календарь кэша")}>
                    <span className="action-tile-ico"><HomeIcon name="spark" /></span>
                    <div>
                      <strong>Календарь кэша</strong>
                      <span>Проверка кассовых разрывов по дням</span>
                    </div>
                  </button>
                  <button type="button" className="action-tile" onClick={() => openChat("Сделай прогноз баланса на 14 дней")}>
                    <span className="action-tile-ico"><HomeIcon name="details" /></span>
                    <div>
                      <strong>Прогноз остатка</strong>
                      <span>Расчёт приходов, списаний и рисков</span>
                    </div>
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === "products" && (
            <div className="tab-view" key="products">
              <div className="hero-surface hero-compact">
                <h1>Продукты</h1>
                <p>Сервисы для роста и расчётов бизнеса</p>
              </div>
              <div className="home-sheet tab-sheet">
                <div className="product-list">
                  {businessProducts.map((product) => (
                    <article key={product.id} className="tab-card product-card">
                      <div className="product-card-top">
                        <strong>{product.title}</strong>
                        <span className="product-badge">{product.badge}</span>
                      </div>
                      <p>{product.desc}</p>
                      <button
                        type="button"
                        className="inline-ai-btn"
                        onClick={() => openChat(product.prompt)}
                      >
                        Узнать у ИИ-ассистента
                      </button>
                    </article>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === "info" && (
            <div className="tab-view" key="info">
              <div className="hero-surface hero-compact">
                <h1>Инфо</h1>
                <p>{currentClient.name}</p>
              </div>
              <div className="home-sheet tab-sheet">
                <section className="tab-card info-card">
                  <h2>Реквизиты и счета</h2>
                  <p className="muted">Демо-профиль клиента (ID {currentClient.id})</p>
                  {accounts.length > 0 ? (
                    <ul className="info-accounts">
                      {accounts.map((acc, idx) => (
                        <li key={acc}>
                          <div>
                            <strong>{idx === 0 ? "Основной счёт" : `Счёт ${idx + 1}`}</strong>
                            <span>{acc}</span>
                          </div>
                          <button type="button" className="secondary" onClick={() => void copyIban(acc)}>
                            Копировать
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted">Счета появятся после подключения к API.</p>
                  )}
                  {copyStatus && <p className="muted">{copyStatus}</p>}
                </section>

                <section className="tab-card info-card">
                  <h2>Оформление</h2>
                  <p className="muted">Переключайте светлую и тёмную тему интерфейса.</p>
                  <div className="fault-pills" role="group" aria-label="Тема приложения">
                    <button
                      type="button"
                      className={`fault-pill${theme === "light" ? " active" : ""}`}
                      aria-pressed={theme === "light"}
                      onClick={() => setTheme("light")}
                    >
                      Светлая
                    </button>
                    <button
                      type="button"
                      className={`fault-pill${theme === "dark" ? " active" : ""}`}
                      aria-pressed={theme === "dark"}
                      onClick={() => setTheme("dark")}
                    >
                      Тёмная
                    </button>
                  </div>
                </section>

                <section className="tab-card info-card">
                  <h2>ИИ-ассистент</h2>
                  <p className="muted">Помощник по платежам, аналитике, прогнозу кэша и голосовому вводу.</p>
                  <button type="button" className="primary" onClick={() => openChat()}>
                    Открыть чат с ассистентом
                  </button>
                </section>

                <details className="tab-card demo-fault-box">
                  <summary>Демо-сценарии сбоев для жюри</summary>
                  <p className="muted">Проверка устойчивости чата: ошибка банка 500, 2 контрагента или пустой ответ.</p>
                  <div className="fault-pills" role="group" aria-label="Режим сбоя">
                    {[
                      { id: "none", label: "Норма" },
                      { id: "bank_500", label: "Сбой банка 500" },
                      { id: "ambiguous", label: "2 контрагента" },
                      { id: "empty", label: "Пусто" },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`fault-pill${demoFault === opt.id ? " active" : ""}`}
                        aria-pressed={demoFault === opt.id}
                        onClick={() => setDemoFault(opt.id as DemoFault)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </details>
              </div>
            </div>
          )}
        </main>

        {activeTab === "home" && !insightDismissed && !chatOpen && (
          <div className="proactive-toast" role="status">
            <button
              type="button"
              className="proactive-toast-main"
              onClick={() => {
                setInsightDismissed(true);
                openChat("Покажи календарь кэша");
              }}
            >
              <span className="proactive-toast-copy">
                <strong>18 дек. остаток упадёт до 1 400 BYN</strong>
                <span>Открыть календарь кэша</span>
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

        {!chatOpen && (
          <button
            className="fab"
            type="button"
            aria-label="ИИ-ассистент"
            title="ИИ-ассистент (удерживайте для голосового запуска)"
            aria-haspopup="dialog"
            ref={chatButton}
            onPointerDown={(event) => {
              if (event.pointerType === "mouse" && event.button !== 0) return;
              fabLongPressed.current = false;
              clearFabHold();
              fabHoldTimer.current = window.setTimeout(() => {
                fabHoldTimer.current = null;
                fabLongPressed.current = true;
                setInsightDismissed(true);
                openChat(undefined, true);
              }, 320);
            }}
            onPointerUp={clearFabHold}
            onPointerLeave={clearFabHold}
            onPointerCancel={clearFabHold}
            onContextMenu={(event) => event.preventDefault()}
            onClick={() => {
              clearFabHold();
              if (fabLongPressed.current) {
                fabLongPressed.current = false;
                return;
              }
              setInsightDismissed(true);
              openChat(undefined, false);
            }}
          >
            <AiLogo size={32} />
            {!insightDismissed && (
              <span className="fab-badge" aria-label="Есть новый инсайт">{pendingCount + 1}</span>
            )}
          </button>
        )}

        <nav className="bottom-nav" aria-label="Основное меню">
          {navTabs.map((tab) => (
            <button
              key={tab.id}
              className={`nav-item${tab.className ? ` ${tab.className}` : ""}`}
              type="button"
              aria-current={activeTab === tab.id ? "page" : undefined}
              onClick={() => setActiveTab(tab.id)}
            >
              <HomeIcon name={tab.icon} />
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {chatOpen && (
        <ChatSheet
          token={token}
          initialPrompt={chatPrompt}
          autoStartVoice={chatAutoVoice}
          demoFault={demoFault}
          onClose={() => {
            setChatOpen(false);
            setChatPrompt(undefined);
            setChatAutoVoice(false);
            setOperationsReload((value) => value + 1);
            requestAnimationFrame(() => chatButton.current?.focus());
          }}
        />
      )}
    </div>
  );
}
