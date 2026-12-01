import { useEffect, useRef, useState } from "react";
import { documentStatusIds, type AgentMessage, type AgentSession } from "@vadarod/shared";
import * as api from "./api";
import { Blocks, type UiActionEvent } from "./Blocks";
import { getVoicePort, type StubVoicePort } from "./voice/VoicePort";

type Props = {
  token: string;
  onClose: () => void;
};

function errorMessage(error: unknown) {
  if (error instanceof TypeError) return "Нет связи с сервисом. Проверьте подключение и попробуйте ещё раз.";
  return error instanceof Error ? error.message : "Не удалось выполнить запрос. Попробуйте ещё раз.";
}

export function ChatSheet({ token, onClose }: Props) {
  const [session, setSession] = useState<AgentSession | null>(null);
  const [explanations, setExplanations] = useState<AgentMessage[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [listening, setListening] = useState(false);
  const busyRef = useRef(false);
  const end = useRef<HTMLDivElement>(null);
  const spokenIds = useRef(new Set<string>());
  const voice = getVoicePort();

  useEffect(() => {
    const controller = new AbortController();
    api.createSession(token, controller.signal).then(setSession).catch((err) => {
      if (!controller.signal.aborted) setError(errorMessage(err));
    });
    return () => controller.abort();
  }, [token, sessionAttempt]);

  useEffect(() => {
    const offTranscript = voice.onTranscript((transcript, meta) => {
      if (meta?.final === false) return;
      const value = transcript.trim();
      if (!value) return;
      setText(value);
    });
    const offInterrupt = voice.onInterrupt(() => {
      // Barge-in: speak queue already cleared inside VoicePort.interrupt().
    });
    return () => {
      offTranscript();
      offInterrupt();
      voice.stop();
      voice.interrupt();
    };
  }, [voice]);

  const sessionId = session?.id;
  const awaitingStatus = session?.messages.some((message) => message.blocks.some(
    (block) => block.type === "document" && block.document.status.id === documentStatusIds.acceptedByBank,
  ));

  useEffect(() => {
    if (!sessionId || !awaitingStatus || busy || needsRefresh) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    async function checkStatus(id: string) {
      let pending = true;
      try {
        const refreshed = await api.getSession(token, id, controller.signal);
        if (controller.signal.aborted || busyRef.current) return;
        pending = refreshed.messages.some((message) => message.blocks.some(
          (block) => block.type === "document" && block.document.status.id === documentStatusIds.acceptedByBank,
        ));
        setSession(refreshed);
      } catch {
        // Retry status reads without resending the payment.
      }
      if (pending && !controller.signal.aborted) timer = setTimeout(() => void checkStatus(id), 2000);
    }

    timer = setTimeout(() => void checkStatus(sessionId), 2000);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [sessionId, awaitingStatus, busy, needsRefresh, token]);

  const messageCount = (session?.messages.length ?? 0) + explanations.length;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messageCount, busy]);

  useEffect(() => {
    if (!session) return;
    for (const message of session.messages) {
      if (message.role !== "assistant" || spokenIds.current.has(message.id)) continue;
      spokenIds.current.add(message.id);
      if (message.text) voice.speak(message.text);
    }
  }, [session, voice]);

  async function run(label: string, action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(label);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function refresh(id: string) {
    setNeedsRefresh(true);
    setSession(await api.getSession(token, id));
    setNeedsRefresh(false);
  }

  const messages = [...(session?.messages ?? []), ...explanations]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const awaitingOtp = session?.status === "awaiting_otp";
  const currentDraft = session?.pendingDocumentId;
  const confirmMessage = currentDraft && !awaitingOtp && session?.status !== "closed"
    ? [...messages].reverse().find((message) => message.blocks.some(
      (block) => block.type === "payment_draft" && block.documentId === currentDraft && block.needsConfirmation,
    ))
    : undefined;
  const otpMessage = awaitingOtp && currentDraft
    ? [...messages].reverse().find((message) => message.blocks.some((block) => block.type === "otp_prompt"))
    : undefined;
  const blocked = Boolean(busy || needsRefresh);
  const canSend = Boolean(session && session.status !== "closed" && !blocked && !awaitingOtp);

  function onSend(event: React.FormEvent) {
    event.preventDefault();
    const query = text.trim();
    if (!sessionId || !canSend || !query) return;
    void run("Ищем ответ…", async () => {
      await api.sendMessage(token, sessionId, query);
      setText("");
      await refresh(sessionId);
    });
  }

  function onConfirm() {
    if (!sessionId || !confirmMessage || blocked) return;
    void run("Подтверждаем платёж…", async () => {
      await api.confirmSession(token, sessionId);
      await refresh(sessionId);
    });
  }

  function onOtp(code: string) {
    if (!sessionId || !otpMessage || blocked) return;
    void run("Проверяем код…", async () => {
      await api.sendOtp(token, sessionId, code);
      await refresh(sessionId);
    });
  }

  function onCancel() {
    if (!sessionId || !currentDraft || blocked) return;
    void run("Отменяем платёж…", async () => {
      await api.cancelSession(token, sessionId);
      await refresh(sessionId);
    });
  }

  function onExplain() {
    if (!sessionId || blocked) return;
    void run("Готовим объяснение…", async () => {
      const { explain } = await api.explainSession(token, sessionId);
      const message: AgentMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        blocks: [explain],
        createdAt: new Date().toISOString(),
      };
      setExplanations((current) => [...current, message]);
    });
  }

  function onUiAction(event: UiActionEvent) {
    if (!sessionId || blocked) return;
    if (event.action.type === "confirm") {
      onConfirm();
      return;
    }
    if (event.action.type === "cancel") {
      onCancel();
      return;
    }
    const payload = event.action.type === "message"
      ? { ...(event.payload ?? {}), text: event.action.text }
      : event.action.type === "ui"
        ? { ...(event.action.payload ?? {}), ...(event.payload ?? {}) }
        : event.payload;
    void run("Обрабатываем действие…", async () => {
      await api.sendUiAction(token, sessionId, event.actionId, payload);
      await refresh(sessionId);
    });
  }

  function onMicToggle() {
    if (listening) {
      voice.stop();
      setListening(false);
      return;
    }
    voice.interrupt();
    void voice.startListening();
    setListening(true);
    // Stub echo: teammate replaces StubVoicePort with real STT.
    const stub = voice as StubVoicePort;
    if (typeof stub.pushTranscript === "function") {
      window.setTimeout(() => {
        stub.pushTranscript("Покажи календарь кэша");
        voice.stop();
        setListening(false);
      }, 400);
    }
  }

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Чат агента">
      <div className="sheet-panel">
        <div className="sheet-head">
          <strong>Ассистент</strong>
          <div className="chat-actions">
            <button className="secondary" type="button" onClick={onExplain} disabled={blocked || !sessionId}>
              Почему?
            </button>
            <button className="secondary" type="button" onClick={onClose} disabled={Boolean(busy)}>Закрыть</button>
          </div>
        </div>
        <div className="chat-log" role="log" aria-label="Сообщения">
          {!session && !error && <div role="status" className="muted">Открываем чат…</div>}
          {session && messages.length === 0 && (
            <div className="muted">Открываем проактивный обзор…</div>
          )}
          {messages.map((message) => (
            <div key={message.id} className={`bubble ${message.role === "user" ? "user" : ""}`}>
              {message.text && <div className="chat-message">{message.text}</div>}
              <Blocks
                blocks={message.blocks}
                disabled={blocked}
                onConfirm={message.id === confirmMessage?.id ? onConfirm : undefined}
                onCancel={message.id === confirmMessage?.id || message.id === otpMessage?.id ? onCancel : undefined}
                onOtp={message.id === otpMessage?.id ? onOtp : undefined}
                onUiAction={onUiAction}
              />
            </div>
          ))}
          {busy && <div className="muted" role="status">{busy}</div>}
          {error && <div className="error" role="alert">{error}</div>}
          {!session && error && (
            <button className="secondary" type="button" onClick={() => {
              setError(null);
              setSessionAttempt((attempt) => attempt + 1);
            }}>Повторить подключение</button>
          )}
          {sessionId && needsRefresh && !busy && (
            <button className="secondary" type="button" onClick={() => {
              void run("Обновляем чат…", () => refresh(sessionId));
            }}>Обновить чат</button>
          )}
          <div ref={end} />
        </div>
        <form className="chat-input" onSubmit={onSend}>
          <button
            className={`mic-btn${listening ? " active" : ""}`}
            type="button"
            aria-label={listening ? "Остановить микрофон" : "Микрофон (голос — stub)"}
            title="Голос: контракт VoicePort (STT/TTS подключает команда)"
            disabled={!canSend}
            onClick={onMicToggle}
          >
            mic
          </button>
          <input
            aria-label="Сообщение для ассистента"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={awaitingOtp ? "Введите код в карточке платежа" : "Напишите сообщение"}
            disabled={!canSend}
          />
          <button type="submit" disabled={!canSend || !text.trim()}>Отправить</button>
        </form>
      </div>
    </div>
  );
}
