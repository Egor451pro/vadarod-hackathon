import { useEffect, useRef, useState } from "react";
import * as api from "./api";
import type { AuditEvent, AuditEventMeta } from "./api";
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

function resultLabel(result?: string | null) {
  if (result === "ok") return "Выполнено";
  if (result === "blocked") return "Заблокировано";
  if (result === "error") return "Ошибка";
  return result ? "Не выполнено" : "Статус неизвестен";
}

function documentRef(event: AuditEvent): string | undefined {
  const meta = event.meta;
  const fromMeta = meta?.documentId ?? meta?.pendingDocumentId;
  if (fromMeta != null && String(fromMeta).length > 0) return String(fromMeta);
  if (event.objectType === "document" && /^\d{1,12}$/u.test(event.objectId ?? "")) {
    return event.objectId ?? undefined;
  }
  return undefined;
}

function formatApiCalls(meta?: AuditEventMeta | null) {
  const calls = meta?.bankHttpCalls;
  if (!Array.isArray(calls) || calls.length === 0) return [];
  return calls.map((call) => {
    const method = call.method ?? "?";
    const path = call.path ?? "";
    const status = call.status != null ? String(call.status) : "—";
    const ms = call.ms != null ? `${call.ms} ms` : null;
    return [method, path, status, ms].filter(Boolean).join(" · ");
  });
}

function confirmFacts(meta?: AuditEventMeta | null) {
  if (!meta) return [];
  const facts: string[] = [];
  if (meta.confirmation) facts.push(`confirm: ${meta.confirmation}`);
  if (meta.documentVersion != null) facts.push(`version: ${meta.documentVersion}`);
  if (meta.documentHash) facts.push(`hash: ${meta.documentHash}`);
  if (meta.statusId != null) facts.push(`statusId: ${meta.statusId}`);
  if (meta.intent) facts.push(`intent: ${meta.intent}`);
  if (meta.via) facts.push(`via: ${meta.via}`);
  if (meta.code) facts.push(`code: ${meta.code}`);
  if (meta.reason) facts.push(`reason: ${meta.reason}`);
  if (meta.bankFailure?.operation) {
    facts.push(`bankFailure: ${meta.bankFailure.operation}/${meta.bankFailure.statusCode ?? "?"}`);
  }
  return facts;
}

export function ChatAudit({
  events,
  token,
  onClose,
}: {
  events: AuditEvent[];
  token?: string;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState("all");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const close = useRef<HTMLButtonElement>(null);

  const rows = events.map((event) => {
    const date = Date.parse(event.createdAt ?? "");
    const id = String(event.id);
    return {
      id,
      actionCode: event.action,
      action: actionLabels[event.action] ?? event.action,
      resultCode: event.result ?? null,
      result: resultLabel(event.result),
      createdAt: Number.isFinite(date) ? new Date(date).toISOString() : undefined,
      documentId: documentRef(event),
      requestId: event.requestId ?? undefined,
      meta: event.meta ?? null,
      success: event.result === "ok",
      apiCalls: formatApiCalls(event.meta),
      facts: confirmFacts(event.meta),
    };
  });
  const visible = rows.filter((row) => filter === "all" || row.success === (filter === "ok"));

  useEffect(() => { close.current?.focus(); }, []);

  async function downloadExport() {
    if (!token || exporting) return;
    setExportError(null);
    setExporting(true);
    try {
      await api.downloadAuditExport(token);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : "Не удалось скачать журнал.");
    } finally {
      setExporting(false);
    }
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
        <p className="chat-audit-hint muted">
          Операции агента и банка: вызовы API, результаты и факты подтверждения — не транскрипт диалога.
        </p>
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
            {visible.map((row) => {
              const open = Boolean(expanded[row.id]);
              const hasDetails = row.apiCalls.length > 0 || row.facts.length > 0 || Boolean(row.requestId);
              return (
                <li key={row.id} data-result={row.resultCode ?? "unknown"}>
                  <div className="chat-audit-row-head">
                    <strong>
                      {row.action}
                      {row.documentId ? ` №${row.documentId}` : ""}
                    </strong>
                    <span className={`chat-audit-result${row.success ? " ok" : " bad"}`}>{row.result}</span>
                  </div>
                  <code className="chat-audit-action-code">{row.actionCode}</code>
                  {row.createdAt && (
                    <time dateTime={row.createdAt}>{dateFormat.format(new Date(row.createdAt))}</time>
                  )}
                  {row.apiCalls.length > 0 && (
                    <ul className="chat-audit-api" aria-label="Вызовы API">
                      {row.apiCalls.slice(0, open ? row.apiCalls.length : 2).map((line) => (
                        <li key={line}><code>{line}</code></li>
                      ))}
                    </ul>
                  )}
                  {open && row.facts.length > 0 && (
                    <ul className="chat-audit-facts" aria-label="Факты подтверждения">
                      {row.facts.map((fact) => <li key={fact}>{fact}</li>)}
                    </ul>
                  )}
                  {open && row.requestId && (
                    <p className="chat-audit-request muted">requestId: <code>{row.requestId}</code></p>
                  )}
                  {hasDetails && (
                    <button
                      type="button"
                      className="chat-audit-toggle"
                      aria-expanded={open}
                      onClick={() => setExpanded((prev) => ({ ...prev, [row.id]: !open }))}
                    >
                      {open ? "Свернуть" : "Подробнее"}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="muted" role="status">
            {rows.length ? "По этому фильтру событий нет." : "В журнале пока нет событий."}
          </p>
        )}
        {exportError && <p className="chat-audit-error" role="alert">{exportError}</p>}
        <button
          type="button"
          className="secondary full-btn"
          disabled={!token || exporting}
          onClick={() => void downloadExport()}
        >
          {exporting ? "Готовим JSONL…" : "Скачать JSONL (полный аудит)"}
        </button>
      </section>
    </div>
  );
}
