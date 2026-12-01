import { useCallback, useEffect, useMemo, useState } from "react";
import type { Client } from "@vadarod/shared";
import { formatByn } from "@vadarod/shared";
import * as api from "./api";
import { DEMO_CLIENTS, shortName } from "./clients";
import { ChatSheet } from "./ChatSheet";

export function App() {
  const [clientId, setClientId] = useState(2000000020);
  const [token, setToken] = useState<string | null>(null);
  const [client, setClient] = useState<Client | null>(null);
  const [balance, setBalance] = useState<string | null>(null);
  const [iban, setIban] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [tab, setTab] = useState<"all" | "in" | "out">("all");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (id: number) => {
    setError(null);
    try {
      const { token: t, client: c } = await api.authDemo(id);
      setToken(t);
      setClient(c);
      const account = c.accounts[0] ?? null;
      setIban(account);
      if (account) {
        const b = await api.getBalance(t, account);
        setBalance(b.balance);
      } else {
        setBalance(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить клиента");
      setToken(null);
      setClient(null);
    }
  }, []);

  useEffect(() => {
    void load(clientId);
  }, [clientId, load]);

  const title = useMemo(
    () => shortName(client?.name ?? DEMO_CLIENTS.find((c) => c.id === clientId)?.name ?? "DEMO"),
    [client, clientId],
  );

  return (
    <div className="phone">
      <div className="scroll">
        <div className="topbar">
          <div className="avatar">☺</div>
          <button className="switcher" type="button" onClick={() => setMenuOpen((v) => !v)}>
            DEMO {title} ▾
          </button>
          <button className="icon-btn" type="button" aria-label="Настройки">
            ⚙
          </button>
          <button className="icon-btn" type="button" aria-label="Уведомления">
            🔔
          </button>
        </div>

        {menuOpen && (
          <div className="menu">
            {DEMO_CLIENTS.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setClientId(c.id);
                  setMenuOpen(false);
                  setChatOpen(false);
                }}
              >
                {c.name}
              </button>
            ))}
          </div>
        )}

        {error && <div className="error">{error}</div>}

        <div className="card account-card">
          <div className="muted">Текущий (расчетный) счет</div>
          <div style={{ fontWeight: 700, marginTop: 4 }}>основной</div>
          <div className="iban" style={{ marginTop: 8 }}>
            <span>{iban ?? "—"}</span>
            <button
              className="ghost-btn"
              type="button"
              style={{ padding: "4px 8px", flex: "0 0 auto" }}
              onClick={() => iban && navigator.clipboard?.writeText(iban)}
            >
              ⎘
            </button>
          </div>
          <div className="balance">{balance != null ? formatByn(balance) : "—"}</div>
          <div className="row">
            <button className="ghost-btn" type="button">
              ↗ Реквизиты
            </button>
            <button className="ghost-btn" type="button">
              ☰ Выписка
            </button>
          </div>
          <div className="dots">
            <span className="dot active" />
            <span className="dot" />
          </div>
        </div>

        <div className="row quick">
          <div className="quick-card">
            <div style={{ color: "var(--teal)", fontWeight: 700 }}>✎ На подпись</div>
            <div className="muted">Новых: 0</div>
          </div>
          <div className="quick-card">
            <div style={{ color: "var(--teal)", fontWeight: 700 }}>✉ Переписка</div>
            <div className="muted">Заглушка</div>
          </div>
        </div>

        <div className="tiles">
          <div className="tile">Узнать кредитные возможности</div>
          <div className="tile">Депозиты</div>
          <div className="tile">Пакет услуг</div>
        </div>

        <div className="section-title">
          <span>ОПЕРАЦИИ ПО СЧЕТАМ</span>
          <span>⚙</span>
        </div>
        <div className="muted">За все время</div>
        <div className="tabs">
          <button className={`tab ${tab === "all" ? "active" : ""}`} type="button" onClick={() => setTab("all")}>
            Все
          </button>
          <button className={`tab ${tab === "in" ? "active" : ""}`} type="button" onClick={() => setTab("in")}>
            Поступления
          </button>
          <button className={`tab ${tab === "out" ? "active" : ""}`} type="button" onClick={() => setTab("out")}>
            Списания
          </button>
        </div>
        <div className="empty">
          <div style={{ fontSize: 42, marginBottom: 8 }}>🗂️</div>
          Операции на главной — заглушка.
          <div className="muted">Откройте чат (FAB), чтобы найти платежи через агента.</div>
        </div>
      </div>

      <button className="fab" type="button" aria-label="Чат" onClick={() => setChatOpen(true)}>
        💬
      </button>

      <nav className="bottom-nav">
        <button className="nav-item active" type="button">
          <span className="nav-ico">⌂</span>
          Главная
        </button>
        <button className="nav-item" type="button">
          <span className="nav-ico">▤</span>
          Документы
        </button>
        <button className="nav-item nav-create" type="button">
          <span className="nav-ico">+</span>
          Создать
        </button>
        <button className="nav-item" type="button">
          <span className="nav-ico">▦</span>
          Продукты
        </button>
        <button className="nav-item" type="button">
          <span className="nav-ico">ℹ</span>
          Инфо
        </button>
      </nav>

      {chatOpen && token && <ChatSheet token={token} onClose={() => setChatOpen(false)} />}
    </div>
  );
}
