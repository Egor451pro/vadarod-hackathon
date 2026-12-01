import { useEffect, useMemo, useRef, useState } from "react";
import { defaultVoiceSpeaker, documentStatusIds, isVoiceSpeaker, voiceSpeakers, type AgentMessage, type AgentSession, type VoiceSpeaker } from "@vadarod/shared";
import * as api from "./api";
import { HomeIcon } from "./HomeIcon";
import { Blocks, type UiActionEvent } from "./Blocks";
import { BrowserVoice } from "./voice/BrowserVoice";

type Props = {
  token: string;
  onClose: () => void;
};

const voicePreference = "assistant-voice";
const voiceLabels: Record<VoiceSpeaker, string> = {
  xenia: "Ксения",
  aidar: "Айдар",
  baya: "Бая",
  kseniya: "Ксения (другой тембр)",
  eugene: "Евгений",
};

function readVoicePreference(): VoiceSpeaker {
  try {
    const saved = localStorage.getItem(voicePreference);
    if (isVoiceSpeaker(saved)) return saved;
  } catch {
    // Voice selection still works when browser storage is unavailable.
  }
  return defaultVoiceSpeaker;
}

function errorMessage(error: unknown) {
  if (error instanceof TypeError) return "Нет связи с сервисом. Проверьте подключение и попробуйте ещё раз.";
  return error instanceof Error ? error.message : "Не удалось выполнить запрос. Попробуйте ещё раз.";
}

function normalizePhrase(text: string) {
  return text.trim().toLowerCase().replace(/[.!?…]+$/u, "").trim();
}

function isPaymentRefusal(text: string) {
  return /^(?:нет|отмена|отмени(?:те)? (?:этот )?плат[её]ж|не отправляй(?:те)?(?: (?:этот )?плат[её]ж)?)[.!?…]*$/iu.test(text);
}

function isCancelPhrase(text: string) {
  const t = normalizePhrase(text);
  return /^(нет|не|отмена|отменить|отклонить|cancel|no)$/u.test(t) || isPaymentRefusal(text);
}

function isConfirmPhrase(text: string) {
  return /^(да|подтверждаю|подтвердить|отправляй|отправь|yes|ok|ок)$/u.test(normalizePhrase(text));
}

type VoiceGate = {
  canCompose: boolean;
  awaitingOtp: boolean;
  canConfirm: boolean;
  canCancel: boolean;
  sessionId: string | undefined;
};

export function ChatSheet({ token, onClose }: Props) {
  const [session, setSession] = useState<AgentSession | null>(null);
  const [localMessages, setLocalMessages] = useState<AgentMessage[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [listening, setListening] = useState(false);
  const [voicePreview, setVoicePreview] = useState("");
  const [speaker, setSpeaker] = useState(readVoicePreference);
  const [speaking, setSpeaking] = useState(false);
  const busyRef = useRef(false);
  const voiceGateRef = useRef<VoiceGate>({
    canCompose: false,
    awaitingOtp: false,
    canConfirm: false,
    canCancel: false,
    sessionId: undefined,
  });
  const voiceActionsRef = useRef<{
    cancelDraft: (refusal?: string) => void;
    onConfirm: () => void;
    sendChatText: (value: string) => void;
  }>({
    cancelDraft: () => undefined,
    onConfirm: () => undefined,
    sendChatText: () => undefined,
  });
  const closeButton = useRef<HTMLButtonElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const spokenIds = useRef(new Set<string>());
  const voiceEnabled = useRef(false);
  const voice = useMemo(() => new BrowserVoice(token), [token]);

  useEffect(() => {
    closeButton.current?.focus();
  }, []);

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented && !busyRef.current) onClose();
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);

  useEffect(() => {
    const controller = new AbortController();
    api.createSession(token, controller.signal).then(setSession).catch((err) => {
      if (!controller.signal.aborted) setError(errorMessage(err));
    });
    return () => controller.abort();
  }, [token, sessionAttempt]);

  useEffect(() => {
    const offTranscript = voice.onTranscript((transcript, meta) => {
      const value = transcript.trim();
      if (meta?.final === false) {
        setVoicePreview(value);
        return;
      }
      setVoicePreview("");
      if (!value) return;

      // Barge-in: drop pending TTS before routing the final transcript.
      voice.interrupt();

      // Ignore while confirm / OTP / ui-action / message is in flight.
      if (busyRef.current) return;

      const gate = voiceGateRef.current;
      if (!gate.canCompose || !gate.sessionId) return;

      // Confirm / OTP: cancel phrases go through the same cancel path as the button.
      if (gate.canCancel && isCancelPhrase(value)) {
        voiceActionsRef.current.cancelDraft(value);
        return;
      }

      // OTP form: non-cancel speech must not become ordinary chat text.
      if (gate.awaitingOtp) return;

      // Pending draft (pre-OTP): confirm phrases use the same confirm path as the button.
      if (gate.canConfirm && isConfirmPhrase(value)) {
        voiceActionsRef.current.onConfirm();
        return;
      }

      voiceActionsRef.current.sendChatText(value);
    });
    const offError = voice.onError(setError);
    const offSpeaking = voice.onSpeakingChange(setSpeaking);
    const offListening = voice.onListeningChange(setListening);
    return () => {
      offTranscript();
      offError();
      offSpeaking();
      offListening();
      voice.dispose();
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

  const messageCount = (session?.messages.length ?? 0) + localMessages.length;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messageCount, busy, voicePreview]);

  useEffect(() => {
    if (!session) return;
    for (const message of session.messages) {
      if (message.role !== "assistant" || spokenIds.current.has(message.id)) continue;
      spokenIds.current.add(message.id);
      // Do not start TTS while the mic is open (avoids listen+speak overlap).
      if (message.text && voiceEnabled.current && !listening) void voice.speak(message.text, speaker);
    }
  }, [session, speaker, voice, listening]);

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

  const messages = [...localMessages, ...(session?.messages ?? [])]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const awaitingOtp = session?.status === "awaiting_otp";
  const currentDraft = session?.pendingDocumentId;
  const recipientSelection = session?.pendingRecipientSelection;
  const confirmMessage = currentDraft && !awaitingOtp && session?.status !== "closed"
    ? [...messages].reverse().find((message) => message.blocks.some(
      (block) => block.type === "payment_draft" && block.documentId === currentDraft && block.needsConfirmation,
    ))
    : undefined;
  const otpMessage = awaitingOtp && currentDraft
    ? [...messages].reverse().find((message) => message.blocks.some((block) => block.type === "otp_prompt"))
    : undefined;
  const blocked = Boolean(busy || needsRefresh);
  const canCompose = Boolean(session && session.status !== "closed" && !blocked);
  const canSend = canCompose && !awaitingOtp;
  // Mic stays available on OTP and during TTS so the user can barge in.
  const canListen = Boolean(
    session && session.status !== "closed" && !needsRefresh && (canCompose || speaking || listening),
  );
  const query = text.trim();
  const canCancel = Boolean(currentDraft || recipientSelection);
  const canCancelByText = canCancel && isCancelPhrase(query);
  const canSubmit = canCompose && Boolean(query) && (!awaitingOtp || canCancelByText);

  voiceGateRef.current = {
    canCompose,
    awaitingOtp,
    canConfirm: Boolean(confirmMessage),
    canCancel,
    sessionId,
  };

  function stopListening() {
    voice.stop();
    setListening(false);
    setVoicePreview("");
  }

  function cancelDraft(refusal?: string) {
    if (!sessionId || !canCancel || !canCompose) return;
    stopListening();
    void run("Отменяем платёж…", async () => {
      const result = await api.cancelSession(token, sessionId);
      if (refusal) {
        setLocalMessages((current) => [...current, {
          id: crypto.randomUUID(),
          role: "user",
          text: refusal,
          blocks: [],
          createdAt: result.createdAt ?? new Date().toISOString(),
        }]);
        setText("");
      }
      await refresh(sessionId);
    });
  }

  function onConfirm() {
    if (!sessionId || !confirmMessage || blocked) return;
    stopListening();
    void run("Подтверждаем платёж…", async () => {
      await api.confirmSession(token, sessionId);
      await refresh(sessionId);
    });
  }

  function sendChatText(value: string) {
    const trimmed = value.trim();
    if (!sessionId || !canSend || !trimmed) return;
    stopListening();
    setText(trimmed);
    void run("Ищем ответ…", async () => {
      await api.sendMessage(token, sessionId, trimmed);
      setText("");
      await refresh(sessionId);
    });
  }

  voiceActionsRef.current = { cancelDraft, onConfirm, sendChatText };

  function onSend(event: React.FormEvent) {
    event.preventDefault();
    if (!sessionId || !canSubmit) return;
    if (canCancelByText) {
      cancelDraft(query);
      return;
    }
    sendChatText(query);
  }

  function onOtp(code: string) {
    if (!sessionId || !otpMessage || blocked) return;
    void run("Проверяем код…", async () => {
      await api.sendOtp(token, sessionId, code);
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
      setLocalMessages((current) => [...current, message]);
    });
  }

  function onUiAction(event: UiActionEvent) {
    if (!sessionId) return;
    if (event.action.type === "confirm" || event.action.type === "cancel") return;
    // Harden forged ids like "pay.confirm" — never route them as plain ui-action.
    if (event.actionId === "confirm" || event.actionId.endsWith(".confirm")) {
      onConfirm();
      return;
    }
    if (event.actionId === "cancel" || event.actionId.endsWith(".cancel")) {
      cancelDraft();
      return;
    }
    if (event.action.type === "ui" && event.action.name === "explain") {
      onExplain();
      return;
    }
    if (!canSend) return;
    stopListening();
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

  async function onMicToggle() {
    if (listening) {
      voice.stop();
      return;
    }
    // Barge-in: stop TTS immediately, then start a new recording.
    voice.interrupt();
    setSpeaking(false);
    try {
      setVoicePreview("");
      await voice.startListening();
      voiceEnabled.current = true;
    } catch {
      setError('Не удалось включить микрофон. Проверьте разрешение в браузере.');
    }
  }

  const voiceOrbMode = listening ? "listen" : speaking ? "speak" : busy ? "think" : "idle";

  function chooseVoice(value: string) {
    if (!isVoiceSpeaker(value)) return;
    voice.interrupt();
    setSpeaker(value);
    try { localStorage.setItem(voicePreference, value); } catch {
      // Keep the choice in memory if the browser blocks storage.
    }
  }

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Чат агента">
      <div className="sheet-panel">
        <div className="sheet-head">
          <strong>Чат</strong>
          <div className="chat-actions">
            <button ref={closeButton} className="secondary" type="button" onClick={onClose} disabled={Boolean(busy)}>Закрыть</button>
          </div>
        </div>
        <details className="voice-settings">
          <summary>Голос · {voiceLabels[speaker]}</summary>
          <div className="voice-settings-controls">
            <select aria-label="Голос ассистента" value={speaker} onChange={(event) => chooseVoice(event.target.value)}>
              {voiceSpeakers.map((value) => <option key={value} value={value}>{voiceLabels[value]}</option>)}
            </select>
            <button type="button" className="secondary" disabled={listening} onClick={() => {
              setError(null);
              void voice.speak("Здравствуйте! Чем могу помочь?", speaker);
            }}>Прослушать</button>
          </div>
        </details>
        <div className="chat-log" role="log" aria-label="Сообщения">
          {!session && !error && <div role="status" className="muted">Открываем чат…</div>}
          {session && messages.length === 0 && (
            <div className="muted">Загрузка сообщений…</div>
          )}
          {messages.map((message) => (
            <div key={message.id} className={`bubble ${message.role === "user" ? "user" : ""}`}>
              {message.text && <div className="chat-message">{message.text}</div>}
              <Blocks
                blocks={message.blocks}
                disabled={blocked}
                onConfirm={message.id === confirmMessage?.id ? onConfirm : undefined}
                onCancel={message.id === confirmMessage?.id || message.id === otpMessage?.id ? () => cancelDraft() : undefined}
                onOtp={message.id === otpMessage?.id ? onOtp : undefined}
                onUiAction={!blocked && sessionId ? onUiAction : undefined}
                activeRecipientSelection={recipientSelection}
                onCancelRecipientSelection={() => cancelDraft()}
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
          {voicePreview && <div className="bubble user voice-preview">
            <span className="voice-preview-label">Расшифровка…</span>
            <div className="chat-message">{voicePreview}</div>
          </div>}
          <div ref={end} />
        </div>
        <div className="voice-orb-slot" aria-hidden="true">
          <div className={`voice-orb voice-orb--${voiceOrbMode}${voiceOrbMode !== "idle" ? " is-active" : ""}`}>
            <span className="voice-orb-ring" />
            <span className="voice-orb-ring" />
            <span className="voice-orb-core">
              <span className="voice-orb-bar" />
              <span className="voice-orb-bar" />
              <span className="voice-orb-bar" />
              <span className="voice-orb-bar" />
            </span>
          </div>
        </div>
        <form className="chat-input" onSubmit={onSend}>
          <button
            className={`mic-btn${listening ? " active" : ""}`}
            type="button"
            aria-label={listening ? "Остановить микрофон" : speaking ? "Перебить ответ и говорить" : "Включить микрофон"}
            title={speaking ? "Перебить озвучку" : "Голосовой ввод"}
            disabled={!canListen}
            onClick={onMicToggle}
          >
            <HomeIcon name="microphone" />
          </button>
          <input
            aria-label="Сообщение для ассистента"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={awaitingOtp ? "Код в карточке. Для отмены напишите «Нет»" : "Сообщение"}
            disabled={!canCompose}
          />
          <button type="submit" disabled={!canSubmit}>Отправить</button>
        </form>
      </div>
    </div>
  );
}
