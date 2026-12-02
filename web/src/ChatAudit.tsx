import { useEffect, useRef, useState } from "react";
import type { AuditEvent } from "./api";
import { HomeIcon } from "./HomeIcon";

const actionLabels: Record<string, string> = {
  "auth.demo": "Вход в демо",
  "agent.session.create": "Открыт чат",
  "agent.proactive": "Проверены ближайшие события",
  "agent.message.user": "Сообщение клиента",
  "agent.message.assistant": "Ответ ассистента",
  "agent.ui_action": "Действие в карточке",
  "agent.confirm": "Подтверждение платежа",
  "agent.confirm_rejected_text": "Подтверждение текстом отклонено",
  "agent.confirm_rejected_stale": "Черновик устарел",
  "agent.otp": "Проверка кода подписи",
  "agent.cancel": "Отмена платежа",
  "agent.demo_faults": "Изменён режим тестирования",
  "bank.clients.get": "Проверены сведения о клиенте",
  "bank.documents.list": "Загружены операции",
  "bank.documents.create": "Создан черновик",
  "bank.documents.patch": "Заполнены реквизиты черновика",
  "bank.documents.confirmation": "Получено подтверждение черновика",
  "bank.documents.sign": "Подписание платежа",
  "bank.accounts.balance": "Проверен остаток на счёте",
};

const dateFormat = new Intl.DateTimeFormat("ru-BY", {
  dateStyle: "short", timeStyle: "short", timeZone: "Europe/Minsk",
});

export function ChatAudit({ events, onClose }: { events: AuditEvent[]; onClose: () => void }) {
  const [filter, setFilter] = useState("all");
  const close = useRef<HTMLButtonElement>(null);
  const rows = events.map((event) => {
    const date = Date.parse(event.createdAt ?? "");
    const documentId = event.objectType === "document" && /^\d{1,12}$/u.test(event.objectId ?? "")
      ? event.objectId : undefined;
    return {
      id: event.id,
      action: actionLabels[event.action] ?? "Действие в приложении",
      result: event.result === "ok" ? "Выполнено" : event.result ? "Не выполнено" : "Статус неизвестен",
      createdAt: Number.isFinite(date) ? new Date(date).toISOString() : undefined,
      documentId,
      success: event.result === "ok",
    };
  });
  const visible = rows.filter((row) => filter === "all" || row.success === (filter === "ok"));

  useEffect(() => { close.current?.focus(); }, []);

  function downloadSummary() {
    const lines = visible.map(({ success: _success, ...row }) => JSON.stringify(row)).join("\n");
    const url = URL.createObjectURL(new Blob([lines], { type: "application/x-ndjson" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `audit-summary-${new Date().toISOString().slice(0, 10)}.jsonl`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  return (
    <div className="chat-settings-backdrop" role="presentation" onClick={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="chat-settings-modal chat-audit" role="dialog" aria-modal="true"
        aria-labelledby="chat-audit-title" onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          onClose();
        }}>
        <div className="chat-settings-modal-head">
          <h2 id="chat-audit-title">Журнал действий</h2>
          <button ref={close} type="button" className="sheet-close" aria-label="Закрыть журнал" onClick={onClose}>
            <HomeIcon name="close" />
          </button>
        </div>
        <label className="chat-audit-filter">
          Результат
          <select value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">Все события</option>
            <option value="ok">Выполнено</option>
            <option value="other">Ошибки и другие статусы</option>
          </select>
        </label>
        {visible.length ? (
          <ol className="chat-audit-events" aria-label="События журнала">
            {visible.map((row) => (
              <li key={row.id}>
                <strong>{row.action}{row.documentId ? ` №${row.documentId}` : ""}</strong>
                <span>{row.result}</span>
                {row.createdAt && <time dateTime={row.createdAt}>{dateFormat.format(new Date(row.createdAt))}</time>}
              </li>
            ))}
          </ol>
        ) : <p className="muted" role="status">{rows.length ? "По этому фильтру событий нет." : "В журнале пока нет событий."}</p>}
        <button type="button" className="secondary full-btn" disabled={!visible.length} onClick={downloadSummary}>
          Скачать сводку JSONL
        </button>
      </section>
    </div>
  );
}
