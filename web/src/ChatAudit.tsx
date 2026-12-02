import { useEffect, useRef, useState } from "react";
import * as api from "./api";
import type { AuditEvent, AuditEventMeta, AuditLlmCall } from "./api";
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
    const requestId = call.requestId ? `id=${call.requestId.slice(0, 8)}` : null;
    return [method, path, status, ms, requestId].filter(Boolean).join(" · ");
  });
}

function formatLlmCalls(meta?: AuditEventMeta | null) {
  const calls = meta?.llmCalls;
  if (!Array.isArray(calls) || calls.length === 0) return [] as Array<{ summary: string; call: AuditLlmCall }>;
  return calls.map((call) => {
    const summary = [
      call.purpose ?? "llm",
      call.provider,
      call.model,
      call.endpoint,
      call.status != null ? `HTTP ${call.status}` : null,
      call.ms != null ? `${call.ms} ms` : null,
      call.toolCall ? `tool ${call.toolCall}` : null,
    ].filter(Boolean).join(" · ");
    return { summary, call };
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
  if (meta.actionId) facts.push(`actionId: ${meta.actionId}`);
  if (meta.durationMs != null) facts.push(`duration: ${meta.durationMs} ms`);
  if (meta.code) facts.push(`code: ${meta.code}`);
  if (meta.reason) facts.push(`reason: ${meta.reason}`);
  if (meta.bankFailure?.operation) {
    facts.push(`bankFailure: ${meta.bankFailure.operation}/${meta.bankFailure.statusCode ?? "?"}`);
  }
  return facts;
}

function previewHint(meta?: AuditEventMeta | null) {
  const apiCount = Array.isArray(meta?.bankHttpCalls) ? meta!.bankHttpCalls!.length : 0;
  const llmCount = Array.isArray(meta?.llmCalls) ? meta!.llmCalls!.length : 0;
  const parts: string[] = [];
  if (apiCount) parts.push(`${apiCount} API`);
  if (llmCount) parts.push(`${llmCount} LLM`);
  if (meta?.intent) parts.push(String(meta.intent));
  return parts.join(" · ");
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
    const meta = event.meta ?? null;
    return {
      id,
      actionCode: event.action,
      action: actionLabels[event.action] ?? event.action,
      resultCode: event.result ?? null,
      result: resultLabel(event.result),
      createdAt: Number.isFinite(date) ? new Date(date).toISOString() : undefined,
      documentId: documentRef(event),
      requestId: event.requestId ?? undefined,
      meta,
      success: event.result === "ok",
      hint: previewHint(meta),
      userText: meta?.userText ?? meta?.text ?? undefined,
      apiCalls: formatApiCalls(meta),
      llmCalls: formatLlmCalls(meta),
      facts: confirmFacts(meta),
      steps: Array.isArray(meta?.steps) ? meta!.steps!.filter(Boolean) : [],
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
          Кратко — что сделал агент. Нажмите на строку, чтобы увидеть запросы к ИИ, API и другие технические детали.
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
              return (
                <li key={row.id} data-result={row.resultCode ?? "unknown"} className={open ? "open" : undefined}>
                  <button
                    type="button"
                    className="chat-audit-row"
                    aria-expanded={open}
                    onClick={() => setExpanded((prev) => ({ ...prev, [row.id]: !open }))}
                  >
                    <div className="chat-audit-row-head">
                      <strong>
                        {row.action}
                        {row.documentId ? ` №${row.documentId}` : ""}
                      </strong>
                      <span className={`chat-audit-result${row.success ? " ok" : " bad"}`}>{row.result}</span>
                    </div>
                    {row.createdAt && (
                      <time dateTime={row.createdAt}>{dateFormat.format(new Date(row.createdAt))}</time>
                    )}
                    {row.hint && <span className="chat-audit-preview muted">{row.hint}</span>}
                  </button>
                  {open && (
                    <div className="chat-audit-details">
                      <p className="chat-audit-tech-line">
                        <code>{row.actionCode}</code>
                        {row.requestId && <> · requestId <code>{row.requestId}</code></>}
                      </p>
                      {row.userText && (
                        <div className="chat-audit-block">
                          <h4>Запрос</h4>
                          <p>{row.userText}</p>
                        </div>
                      )}
                      {row.llmCalls.length > 0 && (
                        <div className="chat-audit-block">
                          <h4>Обращения к ИИ</h4>
                          <ul className="chat-audit-api">
                            {row.llmCalls.map(({ summary, call }) => (
                              <li key={`${summary}-${call.promptPreview ?? ""}`}>
                                <code>{summary}</code>
                                {call.promptPreview && (
                                  <p className="chat-audit-prompt muted">{call.promptPreview}</p>
                                )}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {row.apiCalls.length > 0 && (
                        <div className="chat-audit-block">
                          <h4>Вызовы API</h4>
                          <ul className="chat-audit-api" aria-label="Вызовы API">
                            {row.apiCalls.map((line) => (
                              <li key={line}><code>{line}</code></li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {row.steps.length > 0 && (
                        <div className="chat-audit-block">
                          <h4>Шаги</h4>
                          <ol className="chat-audit-facts">
                            {row.steps.map((step) => <li key={step}>{step}</li>)}
                          </ol>
                        </div>
                      )}
                      {row.facts.length > 0 && (
                        <div className="chat-audit-block">
                          <h4>Факты</h4>
                          <ul className="chat-audit-facts" aria-label="Факты подтверждения">
                            {row.facts.map((fact) => <li key={fact}>{fact}</li>)}
                          </ul>
                        </div>
                      )}
                      {row.meta && (
                        <div className="chat-audit-block">
                          <h4>meta JSON</h4>
                          <pre className="chat-audit-json">{JSON.stringify(row.meta, null, 2)}</pre>
                        </div>
                      )}
                      {!row.meta && !row.requestId && (
                        <p className="muted">Технических деталей для этой записи нет.</p>
                      )}
                    </div>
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
