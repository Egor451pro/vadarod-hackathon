import { useEffect, useMemo, useRef, useState } from "react";
import {
  defaultVoiceSpeaker,
  documentStatusIds,
  isVoiceSpeaker,
  isRunwayQuestion,
  voiceSpeakers,
  type AgentMessage,
  type AgentSession,
  type AgentUiBlock,
  type DemoFaults,
  type VoiceSpeaker,
} from "@vadarod/shared";
import * as api from "./api";
import { AiLogo } from "./AiLogo";
import { Blocks, readableBankStep, type UiActionEvent } from "./Blocks";
import { ChatAudit } from "./ChatAudit";
import { HomeIcon } from "./HomeIcon";
import { t, UI_LANGS, type UiLang } from "./i18n";
import { matchKillerFeatureIntent } from "./killerFeatures";
import { analyzeInvoiceFile } from "./ocr/invoiceOcr";
import { paymentRehearsalAmount, paymentRehearsalPeriod, paymentRehearsalPrompt } from "./paymentRehearsal";
import { BrowserVoice } from "./voice/BrowserVoice";
import { DemoVoice, type VoiceEngine } from "./voice/DemoVoice";

const voicePreference = "assistant-voice";
const messageLimit = 2_000;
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

type VoiceGate = {
  canCompose: boolean;
  awaitingOtp: boolean;
  canCancel: boolean;
  online: boolean;
};

type DemoFault = "none" | "bank_500" | "ambiguous" | "empty";

type Props = {
  loadingProfile?: boolean;
  token?: string;
  initialPrompt?: string;
  autoStartVoice?: boolean;
  demoFault?: DemoFault;
  accountBalanceByn?: number;
  pendingDocsCount?: number;
  activeAccountNumber?: string;
  lang?: UiLang;
  onLangChange?: (lang: UiLang) => void;
  onClose: () => void;
};

const QUICK_PROMPTS = [
  "Где мои деньги?",
  "Повтори последний платёж",
  "Покажи досье по Альфа",
  "Налоговый чеклист ИП",
  "Сравни периоды расходов",
  "Покажи календарь кэша",
  "Прогноз на 30 дней",
];

/** Client-only killer prototypes — off by default; enable via localStorage vadarod.killer=1 */
function killerPrototypesEnabled() {
  try {
    return localStorage.getItem("vadarod.killer") === "1";
  } catch {
    return false;
  }
}

function errorMessage(error: unknown) {
  if (error instanceof TypeError) return "Нет связи с сервисом. Проверьте подключение и попробуйте ещё раз.";
  return error instanceof Error ? error.message : "Не удалось выполнить запрос. Попробуйте ещё раз.";
}

function parseRehearsalAmount(query: string): number | undefined {
  const match = /^(?:а\s*если\s*|сумма\s*)?(\d+(?:[   ]\d{3})*(?:[.,]\d{1,2})?)\s*(?:byn|руб(?:лей|ля)?\.?)?\s*[?!.]?$/iu.exec(query);
  if (!match) return;
  const amount = Number(match[1].replace(/\s/gu, "").replace(",", "."));
  if (amount >= paymentRehearsalAmount.min && amount <= paymentRehearsalAmount.max) return amount;
}

function isCashflowPrompt(query: string) {
  return /календар|кэш|разрыв/iu.test(query);
}

function paymentRehearsalMessage(): AgentMessage {
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: "Проверьте, когда можно заплатить поставщику по прогнозу.",
    createdAt: new Date().toISOString(),
    blocks: [{
      type: "payment_rehearsal_demo",
      amount: paymentRehearsalAmount.initial,
      date: paymentRehearsalPeriod.payment,
      delayed: false,
    }],
  };
}

function buildFaultReply(fault: DemoFault): { text: string; blocks: AgentUiBlock[] } | null {
  if (fault === "bank_500") {
    return {
      text: "Не получилось сохранить черновик платежа. Деньги не списаны. Попробуйте ещё раз позже.",
      blocks: [],
    };
  }
  if (fault === "ambiguous") {
    return {
      text: "Найдено несколько получателей с похожим названием. Уточните, кому отправить платёж:",
      blocks: [
        {
          type: "counterparties",
          items: [
            {
              counterparty_id: "cp-1",
              name: "ООО «Гамма»",
              unp: "191234567",
              account: "BY18BPSB30124455667788990011",
              bank: "ОАО «Сбер Банк»",
              bic: "BPSBBY2X",
            },
            {
              counterparty_id: "cp-2",
              name: "ООО «Гамма-Трейд»",
              unp: "192998877",
              account: "BY44ALFA30129988776655440010",
              bank: "ЗАО «Альфа-Банк»",
              bic: "ALFABY2X",
            },
          ],
        },
      ],
    };
  }
  if (fault === "empty") {
    return {
      text: "По этому запросу подходящих операций не найдено. Уточните период, сумму или название контрагента.",
      blocks: [],
    };
  }
  return null;
}

function buildLocalAssistantReply(query: string): { text: string; blocks: AgentUiBlock[]; isDraft?: boolean } {
  if (isRunwayQuestion(query)) {
    return { text: "Не удалось получить данные счетов и расходов. Попробуйте снова, когда восстановится связь с банком.", blocks: [] };
  }
  const lower = query.toLowerCase();
  if (lower.includes("как в прошлый") || lower.includes("+10%") || lower.includes("но ")) {
    return {
      isDraft: true,
      text: "Взял за основу платёж №91 от 15.11.2026 и применил правку +10%. Изменения выделены, неизвестный номер счёта не придумывал — заполните вручную.",
      blocks: [
        {
          type: "payment_diff",
          id: "payment-diff-91",
          title: "Как в прошлый раз, но с правками",
          documentId: 9102,
          sourceOperation: { id: 91, date: "15.11.2026" },
          needsConfirmation: true,
          fields: [
            {
              key: "amount",
              label: "Сумма",
              before: "6 750,80 BYN",
              after: "7 425,88 BYN",
              source: "правка пользователя (+10%)",
              status: "changed",
            },
            {
              key: "counterparty",
              label: "Получатель",
              after: "ООО «Гамма» (УНП 191234567)",
              source: "из платежа №91",
              status: "unchanged",
            },
            {
              key: "purpose",
              label: "Назначение",
              before: "за ноябрь 2026",
              after: "за декабрь 2026 на оборудование",
              source: "обновлён месяц",
              status: "changed",
            },
            {
              key: "invoice",
              label: "Номер нового счёта",
              after: "",
              source: "нет в истории",
              status: "missing",
            },
          ],
        },
      ],
    };
  }
  if (lower.includes("повтор")) {
    return {
      isDraft: true,
      text: "Подготовил черновик на основе последнего платежа ООО «Гамма». Проверьте реквизиты и подтвердите операцию.",
      blocks: [
        {
          type: "payment_draft",
          documentId: 9102,
          sourceOperation: { id: 91, date: "15.11.2026" },
          requisites: {
            "Сумма": "6 750,80 BYN",
            "Получатель": "ООО «Гамма»",
            "УНП получателя": "191234567",
            "Счёт получателя": "BY18BPSB30124455667788990011",
            "Счёт списания": "BY02BPSB30121962750139330010",
            "Назначение": "Оплата по счёту №91 от 15.11.2026 на оборудование",
          },
          needsConfirmation: true,
        },
      ],
    };
  }
  if (/плат[её]ж|оплат|перевод|переведи|перевести/u.test(lower)) {
    return { text: "Не удалось связаться с банком. Для нового черновика откройте чат ещё раз после восстановления связи.", blocks: [] };
  }

  if (/прогноз|баланс|остат|график|динамик|14\s*дн|хватит|деньг/u.test(lower)) {
    return {
      text: "Нет связи с банком — прогноз и календарь кэша доступны только в онлайн-сессии агента.",
      blocks: [
        {
          type: "text",
          text: "Войдите и откройте чат ещё раз, чтобы увидеть календарь по своим счетам и запланированным операциям.",
        },
      ],
    };
  }

  return {
    text: `Не совсем понял запрос «${query.trim()}». Могу проверить счёт на подмену реквизитов (рентген), собрать пакетную оплату с несгораемым остатком, показать календарь кэша или прогноз остатка — уточните, что сделать.`,
    blocks: [],
  };
}

export function ChatSheet({
  token,
  loadingProfile = false,
  initialPrompt,
  autoStartVoice = false,
  demoFault = "none",
  accountBalanceByn,
  pendingDocsCount = 0,
  activeAccountNumber,
  lang = "ru",
  onLangChange,
  onClose,
}: Props) {
  const copy = t(lang);
  const [session, setSession] = useState<AgentSession | null>(null);
  const [localMessages, setLocalMessages] = useState<AgentMessage[]>(() =>
    initialPrompt === paymentRehearsalPrompt ? [paymentRehearsalMessage()] : []);
  const [localFlow, setLocalFlow] = useState<"idle" | "draft" | "otp">("idle");
  const [explanations, setExplanations] = useState<AgentMessage[]>([]);
  const [text, setText] = useState(initialPrompt === paymentRehearsalPrompt ? "" : initialPrompt ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [liveSteps, setLiveSteps] = useState<Array<{ id: string; title: string; summary?: string }>>([]);
  const [auditEvents, setAuditEvents] = useState<api.AuditEvent[] | null>(null);
  const [auditFromSettings, setAuditFromSettings] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [listening, setListening] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [lastVoiceRequest, setLastVoiceRequest] = useState("");
  const composerInput = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [speaker, setSpeaker] = useState(readVoicePreference);
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false);
  const voiceSettingsTrigger = useRef<HTMLButtonElement>(null);
  const [speaking, setSpeaking] = useState(false);
  const [voiceFlowActive, setVoiceFlowActive] = useState(false);
  const [demoFaults, setDemoFaults] = useState<DemoFaults>({
    api500: false,
    searchEmpty: false,
    slow: false,
  });
  const [demoFaultsEnabled, setDemoFaultsEnabled] = useState(false);
  const [savingDemoFaults, setSavingDemoFaults] = useState(false);
  const busyRef = useRef(false);
  const runAbortRef = useRef<AbortController | null>(null);
  const autoVoiceStartedRef = useRef(false);
  const voiceGateRef = useRef<VoiceGate>({
    canCompose: false,
    awaitingOtp: false,
    canCancel: false,
    online: false,
  });
  const voiceActionsRef = useRef<{
    cancelDraft: (refusal?: string, fromVoice?: boolean) => void;
  }>({
    cancelDraft: () => undefined,
  });
  const submitTextRef = useRef<(query: string, options?: { fromVoice?: boolean }) => void>(() => {});
  const animatedIdsRef = useRef(new Set<string>());
  const initialProactiveIdRef = useRef<string | null>(null);
  const sessionSeededRef = useRef(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const scrollRafRef = useRef<number | null>(null);

  function scrollChatToEnd() {
    const el = logRef.current;
    if (!el) return;
    if (scrollRafRef.current != null) cancelAnimationFrame(scrollRafRef.current);
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        el.scrollTop = el.scrollHeight;
      });
    });
  }
  const voice = useMemo<VoiceEngine>(() => (token ? new BrowserVoice(token) : new DemoVoice()), [token]);

  function abortActiveRun() {
    if (runAbortRef.current) {
      runAbortRef.current.abort();
      runAbortRef.current = null;
    }
    busyRef.current = false;
    setBusy(null);
    setLiveSteps([]);
    voice.interrupt();
  }

  function updatePaymentRehearsal(messageId: string, changes: Partial<Pick<
    Extract<AgentUiBlock, { type: "payment_rehearsal_demo" }>, "amount" | "date" | "delayed"
  >>) {
    setLocalMessages((current) => current.map((message) => message.id === messageId
      ? {
          ...message,
          blocks: message.blocks.map((block) => block.type === "payment_rehearsal_demo"
            ? { ...block, ...changes }
            : block),
        }
      : message));
  }

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    if (!listening) {
      panel.style.removeProperty("--voice-level");
      for (let i = 0; i < 5; i += 1) panel.style.removeProperty(`--bar-${i}`);
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let audioCtx: AudioContext | null = null;
    let analyser: AnalyserNode | null = null;
    let stream: MediaStream | null = null;
    let timeData: Uint8Array<ArrayBuffer> | null = null;
    let freqData: Uint8Array<ArrayBuffer> | null = null;
    let smoothedLevel = 0.28;
    const smoothedBars = [0.25, 0.4, 0.55, 0.4, 0.25];
    const startMs = performance.now();

    const setupMic = async () => {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return;
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          micStream.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = micStream;
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        audioCtx = new AudioCtx();
        const source = audioCtx.createMediaStreamSource(micStream);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.7;
        source.connect(analyser);
        timeData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
        freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      } catch {
        // Fallback envelope animates smoothly when mic permission is denied or unavailable.
      }
    };

    void setupMic();

    const tick = (now: number) => {
      if (cancelled || !panelRef.current) return;
      const t = (now - startMs) / 1000;
      let targetLevel = 0;
      const targets = [0, 0, 0, 0, 0];

      if (analyser && timeData && freqData) {
        analyser.getByteTimeDomainData(timeData);
        analyser.getByteFrequencyData(freqData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i += 1) {
          const sample = (timeData[i] - 128) / 128;
          sumSq += sample * sample;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        targetLevel = Math.min(1, rms * 5.2);

        const binStep = Math.max(1, Math.floor(freqData.length / 8));
        for (let b = 0; b < 5; b += 1) {
          let sum = 0;
          const from = b * binStep + 1;
          for (let k = from; k < from + binStep && k < freqData.length; k += 1) sum += freqData[k];
          targets[b] = Math.min(1, sum / (binStep * 170));
        }
      }

      // If mic signal is silent (or unavailable in headless/stub mode), blend with expressive speech cadence.
      if (targetLevel < 0.04) {
        const cadence =
          0.38
          + 0.28 * Math.sin(t * 5.4)
          + 0.18 * Math.sin(t * 11.7 + 0.9)
          + 0.14 * Math.cos(t * 3.1);
        targetLevel = Math.max(0.14, Math.min(0.95, cadence));
        for (let b = 0; b < 5; b += 1) {
          const wave = 0.4 + 0.35 * Math.sin(t * (7.2 + b * 1.6) + b * 1.1) + 0.2 * Math.cos(t * 13.1 - b);
          targets[b] = Math.max(0.12, Math.min(1, wave * (0.65 + targetLevel * 0.45)));
        }
      }

      smoothedLevel += (targetLevel - smoothedLevel) * 0.24;
      panelRef.current.style.setProperty("--voice-level", smoothedLevel.toFixed(3));
      for (let b = 0; b < 5; b += 1) {
        smoothedBars[b] += (targets[b] - smoothedBars[b]) * 0.3;
        const px = 5 + smoothedBars[b] * 17;
        panelRef.current.style.setProperty(`--bar-${b}`, `${px.toFixed(1)}px`);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (stream) stream.getTracks().forEach((track) => track.stop());
      if (audioCtx && audioCtx.state !== "closed") void audioCtx.close();
    };
  }, [listening]);

  useEffect(() => {
    if (initialPrompt && initialPrompt !== paymentRehearsalPrompt) setText(initialPrompt);
  }, [initialPrompt]);

  useEffect(() => {
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (voiceSettingsOpen) {
        setVoiceSettingsOpen(false);
        voiceSettingsTrigger.current?.focus();
      } else if (!busyRef.current) {
        onClose();
      }
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose, voiceSettingsOpen]);

  useEffect(() => {
    if (import.meta.env.MODE !== "ios") return;
    const viewport = window.visualViewport;
    const sheet = sheetRef.current;
    if (!viewport || !sheet) return;

    function syncViewport() {
      if (!viewport || !sheet) return;
      const log = logRef.current;
      const atEnd = log && log.scrollHeight - log.clientHeight - log.scrollTop < 32;
      sheet.style.top = `${viewport.offsetTop}px`;
      sheet.style.height = `${viewport.height}px`;
      sheet.toggleAttribute("data-keyboard-open", document.documentElement.clientHeight - viewport.height > 100);
      if (atEnd) log.scrollTop = log.scrollHeight;
    }

    syncViewport();
    viewport.addEventListener("resize", syncViewport);
    viewport.addEventListener("scroll", syncViewport);
    return () => {
      viewport.removeEventListener("resize", syncViewport);
      viewport.removeEventListener("scroll", syncViewport);
    };
  }, []);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort();
      setError("Чат не успел открыться. Попробуйте подключиться ещё раз.");
    }, 12_000);
    api.createSession(token, controller.signal).then((created) => {
      if (controller.signal.aborted) return;
      if (!sessionSeededRef.current) {
        sessionSeededRef.current = true;
        if (created.messages.length === 1 && created.messages[0]?.role === "assistant") {
          initialProactiveIdRef.current = created.messages[0].id;
        }
        for (const msg of created.messages) {
          animatedIdsRef.current.add(msg.id);
        }
      }
      setSession(created);
      syncDemoFaults(created);
    }).catch((err) => {
      if (!controller.signal.aborted) setError(errorMessage(err));
    }).finally(() => window.clearTimeout(timer));
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [token, sessionAttempt]);

  useEffect(() => {
    const offTranscript = voice.onTranscript((transcript, meta) => {
      const value = transcript.trim();
      if (meta?.final === false) {
        setLiveTranscript(value);
        return;
      }
      setLiveTranscript("");
      if (!value) {
        setVoiceFlowActive(false);
        return;
      }

      // Barge-in: drop pending TTS before routing the final transcript.
      voice.interrupt();
      if (busyRef.current) return;

      const gate = voiceGateRef.current;
      if (!gate.canCompose) return;

      // Cancel phrases go through the same path as the button.
      if (gate.canCancel && isCancelPhrase(value)) {
        voiceActionsRef.current.cancelDraft(value, true);
        return;
      }

      // OTP form: non-cancel speech must not become ordinary chat text.
      if (gate.awaitingOtp) return;

      // Voice transcripts use the same server confirmation policy as typed messages.
      submitTextRef.current(value, { fromVoice: true });
    });
    const offError = voice.onError((message) => {
      setVoiceFlowActive(false);
      setError(message);
    });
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
    if (!token || !sessionId || !awaitingStatus || busy || needsRefresh) return;
    const authToken = token;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    async function checkStatus(id: string) {
      let pending = true;
      try {
        const refreshed = await api.getSession(authToken, id, controller.signal);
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

  const messageCount = (session?.messages.length ?? 0) + localMessages.length + explanations.length;

  function speakReply(text: string | null | undefined, fromVoice: boolean, signal?: AbortSignal) {
    if (fromVoice && text && !signal?.aborted) void voice.speak(text, speaker);
  }

  async function run(label: string, action: (signal: AbortSignal) => Promise<void>) {
    if (busyRef.current) return;
    const controller = new AbortController();
    runAbortRef.current = controller;
    busyRef.current = true;
    setBusy(label);
    setError(null);
    try {
      await action(controller.signal);
    } catch (err) {
      if (!controller.signal.aborted) setError(errorMessage(err));
    } finally {
      if (runAbortRef.current === controller) {
        runAbortRef.current = null;
        busyRef.current = false;
        setBusy(null);
        setVoiceFlowActive(false);
      }
    }
  }

  function syncDemoFaults(next: AgentSession) {
    if (next.demoFaultsEnabled) {
      setDemoFaultsEnabled(true);
      setDemoFaults(next.demoFaults ?? { api500: false, searchEmpty: false, slow: false });
    } else {
      setDemoFaultsEnabled(false);
    }
  }

  async function refresh(id: string, signal?: AbortSignal) {
    if (!token) return;
    setNeedsRefresh(true);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
    const timer = window.setTimeout(cancel, 12_000);
    try {
      const next = await api.getSession(token, id, controller.signal);
      if (controller.signal.aborted) return;
      setSession(next);
      syncDemoFaults(next);
      setNeedsRefresh(false);
    } catch (error) {
      if (!signal?.aborted && controller.signal.aborted) {
        throw new Error("Не удалось обновить чат вовремя. Попробуйте ещё раз.");
      }
      throw error;
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  }

  async function toggleDemoFault(key: keyof DemoFaults) {
    if (!token || !sessionId || !demoFaultsEnabled || savingDemoFaults || busyRef.current) return;
    const next = { ...demoFaults, [key]: !demoFaults[key] };
    setSavingDemoFaults(true);
    setError(null);
    setDemoFaults(next);
    try {
      const saved = await api.putDemoFaults(token, sessionId, next);
      setDemoFaults(saved.demoFaults);
    } catch (err) {
      setDemoFaults(demoFaults);
      setError(errorMessage(err));
    } finally {
      setSavingDemoFaults(false);
    }
  }

  const messages = [...(session?.messages ?? []), ...localMessages, ...explanations]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const visibleMessages = messages.filter((message) => message.id !== initialProactiveIdRef.current);
  const lastMessage = messages.at(-1);
  useEffect(() => {
    scrollChatToEnd();
  }, [messageCount, busy, lastMessage?.id, lastMessage?.text, lastMessage?.blocks.length]);

  const awaitingOtp = session ? session.status === "awaiting_otp" : localFlow === "otp";
  const currentDraft = session?.pendingDocumentId ?? (localFlow !== "idle" ? 9102 : undefined);
  const confirmMessage = currentDraft && !awaitingOtp && session?.status !== "closed"
    ? [...messages].reverse().find((message) => message.blocks.some(
      (block) => (block.type === "payment_draft" || block.type === "payment_diff")
        && block.documentId === currentDraft
        && block.needsConfirmation,
    ))
    : undefined;
  const otpMessage = awaitingOtp && currentDraft
    ? [...messages].reverse().find((message) => message.blocks.some((block) => block.type === "otp_prompt"))
    : undefined;
  const blocked = Boolean(busy || needsRefresh || savingDemoFaults);
  const canSend = Boolean(token && session && session.status !== "closed" && !blocked && !awaitingOtp);
  const recipientSelection = session?.pendingRecipientSelection;
  const canCancel = Boolean(currentDraft || recipientSelection);
  const online = Boolean(token && session);
  const canCompose = online
    ? Boolean(session && session.status !== "closed" && !blocked)
    : !loadingProfile && !token && !blocked;
  const trimmedText = text.trim();
  const messageTooLong = text.length > messageLimit;
  const canCancelByText = canCancel && isCancelPhrase(trimmedText);
  const canSubmit = canCompose && Boolean(trimmedText) && !messageTooLong && (!awaitingOtp || canCancelByText);
  const canListen = online
    ? Boolean(session && session.status !== "closed" && !needsRefresh && (canCompose || speaking || listening))
    : !loadingProfile && !token && !awaitingOtp;

  voiceGateRef.current = {
    canCompose,
    awaitingOtp,
    canCancel,
    online,
  };

  function submitText(query: string, options?: { fromVoice?: boolean }) {
    const trimmed = query.trim();
    if (!trimmed) return;
    if (trimmed.toLowerCase() === "стоп") {
      abortActiveRun();
      setText("");
      return;
    }
    if (!canCompose || awaitingOtp) return;
    if (query.length > messageLimit) {
      setText(query);
      setVoiceFlowActive(false);
      return;
    }
    const fromVoice = options?.fromVoice === true;
    voice.interrupt();
    setLastVoiceRequest(fromVoice && online ? trimmed : "");
    setVoiceFlowActive(fromVoice);

    // Optional client prototypes (not live bank API) — only if explicitly enabled.
    const killerReply = killerPrototypesEnabled() ? matchKillerFeatureIntent(trimmed) : null;
    if (killerReply) {
      const now = new Date().toISOString();
      setLocalMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), role: "user", text: trimmed, blocks: [], createdAt: now },
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: killerReply.text,
          blocks: killerReply.blocks,
          createdAt: new Date(Date.now() + 1).toISOString(),
        },
      ]);
      setText("");
      setVoiceFlowActive(false);
      if (fromVoice) speakReply(killerReply.text, true);
      return;
    }

    if (normalizePhrase(trimmed) === normalizePhrase(paymentRehearsalPrompt)) {
      const reply = paymentRehearsalMessage();
      setLocalMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), role: "user", text: trimmed, blocks: [], createdAt: reply.createdAt },
        reply,
      ]);
      setText("");
      if (fromVoice) speakReply(reply.text, true);
      return;
    }
    if (!token && demoFault === "none" && isCashflowPrompt(trimmed)) {
      const now = new Date().toISOString();
      setLocalMessages((current) => [
        ...current,
        { id: crypto.randomUUID(), role: "user", text: trimmed, blocks: [], createdAt: now },
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: "Календарь кэша строится на сервере из баланса банка. Войдите, чтобы продолжить.",
          blocks: [],
          createdAt: now,
        },
      ]);
      setText("");
      return;
    }
    const amount = parseRehearsalAmount(trimmed);
    const rehearsalMessage = [...localMessages].reverse().find(
      (message) => message.blocks.some((block) => block.type === "payment_rehearsal_demo"));
    if (amount !== undefined && rehearsalMessage && !currentDraft && !recipientSelection &&
        (lastMessage?.id === rehearsalMessage.id || /^(?:а\s*если|сумма)(?=\s|\d)/iu.test(trimmed))) {
      updatePaymentRehearsal(rehearsalMessage.id, { amount });
      setText("");
      return;
    }
    // Banking and account-specific forecasts use the online session.
    if (token && sessionId && canSend) {
      void run("Анализирую запрос…", async (signal) => {
        setLiveSteps([]);
        try {
          const streamed = await api.sendMessageStream(
            token,
            sessionId,
            trimmed,
            (event) => {
              if (signal.aborted || event.type !== "step" || !event.step) return;
              const { id } = event.step;
              const step = readableBankStep(event.step);
              if (step) setLiveSteps((current) => [...current, { id, ...step }]);
            },
            signal,
          );
          if (signal.aborted) return;
          setText("");
          await refresh(sessionId, signal);
          speakReply(streamed.text, fromVoice, signal);
        } catch (error) {
          if (!signal.aborted && error instanceof api.IncompleteAgentReply) setNeedsRefresh(true);
          throw error;
        } finally {
          if (!signal.aborted) setLiveSteps([]);
        }
      });
      return;
    }
    const now = new Date().toISOString();
    const userMsg: AgentMessage = {
      id: crypto.randomUUID(),
      role: "user",
      text: trimmed,
      blocks: [],
      createdAt: now,
    };
    setLocalMessages((current) => [...current, userMsg]);
    setText("");
    void run("Думаю над ответом…", async (signal) => {
      await new Promise((resolve) => window.setTimeout(resolve, 650));
      if (signal.aborted) return;

      const faultReply = buildFaultReply(demoFault);
      if (faultReply) {
        setLocalMessages((current) => [
          ...current,
          {
            id: crypto.randomUUID(),
            role: "assistant",
            text: faultReply.text,
            blocks: faultReply.blocks,
            createdAt: new Date().toISOString(),
          },
        ]);
        speakReply(faultReply.text, fromVoice, signal);
        return;
      }

      const reply = buildLocalAssistantReply(trimmed);
      if (reply.isDraft) setLocalFlow("draft");
      const assistantMsg: AgentMessage = {
        id: crypto.randomUUID(),
        role: "assistant",
        text: reply.text,
        blocks: reply.blocks,
        createdAt: new Date().toISOString(),
      };
      setLocalMessages((current) => [...current, assistantMsg]);
      speakReply(assistantMsg.text, fromVoice, signal);
    });
  }

  submitTextRef.current = submitText;

  async function onAttachFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || blocked) return;

    const userCreatedAt = new Date().toISOString();
    setLocalMessages((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        role: "user",
        text: `Файл (OCR): ${file.name}`,
        blocks: [],
        createdAt: userCreatedAt,
      },
    ]);

    void run("Сканирую счёт (OCR) и сверяю реквизиты…", async (signal) => {
      const result = await analyzeInvoiceFile(file);
      await new Promise((resolve) => window.setTimeout(resolve, 450));
      if (signal.aborted) return;
      setLocalMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: result.extractedTextSummary,
          blocks: result.blocks,
          createdAt: new Date().toISOString(),
        },
      ]);
      scrollChatToEnd();
    });
  }

  function onSend(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    if (canCancelByText) {
      onCancel(trimmedText);
      return;
    }
    submitText(text, { fromVoice: false });
  }

  function onConfirm() {
    if (!confirmMessage || blocked) return;
    setVoiceFlowActive(false);
    stopListening();
    if (!token || !sessionId) {
      void run("Готовим код подписи…", async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 500));
        setLocalFlow("otp");
        setLocalMessages((current) => [
          ...current,
          {
            id: crypto.randomUUID(),
            role: "assistant",
            text: "Для подписи демонстрационного черновика введите код 000000.",
            blocks: [
              {
                type: "otp_prompt",
                message: "Код демо-подписи",
              },
            ],
            createdAt: new Date().toISOString(),
          },
        ]);
      });
      return;
    }
    void run("Подтверждаем платёж…", async (signal) => {
      await api.confirmSession(token, sessionId);
      if (signal.aborted) return;
      await refresh(sessionId);
    });
  }

  function onOtp(code: string) {
    if (!otpMessage || blocked) return;
    setVoiceFlowActive(false);
    if (!token || !sessionId) {
      if (code !== "000000") {
        setError("Неверный код демо-подписи.");
        return;
      }
      void run("Отправляем платёж в банк…", async () => {
        await new Promise((resolve) => window.setTimeout(resolve, 600));
        setLocalFlow("idle");
        setLocalMessages((current) => [
          ...current,
          {
            id: crypto.randomUUID(),
            role: "assistant",
            text: "Демонстрационный платёж подписан.",
            blocks: [
              {
                type: "document",
                document: {
                  id: 9102,
                  docType: "PAYDOCBY",
                  attributes: [],
                  status: {
                    id: documentStatusIds.executed,
                    name: "Исполнен",
                  },
                },
              },
            ],
            createdAt: new Date().toISOString(),
          },
        ]);
      });
      return;
    }
    void run("Проверяем код…", async () => {
      await api.sendOtp(token, sessionId, code);
      await refresh(sessionId);
    });
  }

  function onCancel(refusal?: string, fromVoice = false) {
    if (!canCancel || blocked) return;
    setVoiceFlowActive(false);
    stopListening();
    if (!token || !sessionId) {
      setLocalFlow("idle");
      setLocalMessages((current) => [
        ...current,
        ...(refusal
          ? [{
            id: crypto.randomUUID(),
            role: "user" as const,
            text: refusal,
            blocks: [],
            createdAt: new Date().toISOString(),
          }]
          : []),
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text: "Операция отменена — черновик не отправлен в банк.",
          blocks: [],
          createdAt: new Date().toISOString(),
        },
      ]);
      return;
    }
    void run("Отменяем платёж…", async (signal) => {
      const result = await api.cancelSession(token, sessionId);
      if (signal.aborted) return;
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
      speakReply(result.text, fromVoice, signal);
    });
  }

  function onExplain(source: AgentMessage) {
    function showExplanation(blocks: AgentUiBlock[]) {
      setExplanations((current) => [...current, {
        id: crypto.randomUUID(), role: "assistant", blocks, createdAt: new Date().toISOString(),
      }]);
    }

    const savedBlocks = source.blocks.filter((block) => block.type === "trace" || block.type === "explain");
    const calculation = source.blocks.find((block) => block.type === "forecast" || block.type === "runway");
    const savedExplanation = savedBlocks.find((block) => block.type === "explain");
    if (savedExplanation) {
      showExplanation(savedBlocks.map((block) => block.type === "explain" ? {
        ...block,
        facts: block.facts.length ? block.facts : calculation?.facts ?? [],
        assumptions: block.assumptions.length ? block.assumptions : calculation?.assumptions ?? [],
      } : block));
      return;
    }
    if (calculation) {
      showExplanation([...savedBlocks, { type: "explain", steps: [], facts: calculation.facts, assumptions: calculation.assumptions }]);
      return;
    }
    // The session endpoint provides the latest result and cannot look up an older answer.
    const latestAnswer = session?.messages.filter((message) => message.role === "assistant").at(-1);
    if (!token || !sessionId || source.id !== latestAnswer?.id) {
      showExplanation([...savedBlocks, { type: "text", text: "Нет сохранённого объяснения для этого ответа." }]);
      return;
    }
    void run("Готовим объяснение…", async (signal) => {
      const { explain, blocks } = await api.explainSession(token, sessionId, signal);
      if (!signal.aborted) showExplanation(blocks?.length ? blocks : [explain]);
    });
  }

  function onUiAction(event: UiActionEvent, source: AgentMessage) {
    if (blocked || awaitingOtp) return;
    if (event.action.type === "confirm" || event.action.type === "cancel") return;
    // Harden forged ids like "pay.confirm": never route them as a plain ui-action.
    if (event.actionId === "confirm" || event.actionId.endsWith(".confirm")) {
      onConfirm();
      return;
    }
    if (event.actionId === "cancel" || event.actionId.endsWith(".cancel")) {
      onCancel();
      return;
    }
    if (event.action.type === "ui" && event.action.name === "explain") {
      onExplain(source);
      return;
    }
    if (event.actionId === "payment-rehearsal.open") {
      submitText(paymentRehearsalPrompt);
      return;
    }
    if (!token || !sessionId) return;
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

  function stopListening() {
    voice.stop();
    setListening(false);
    setLiveTranscript("");
  }

  voiceActionsRef.current = { cancelDraft: onCancel };

  async function startListening() {
    if (awaitingOtp && !canCancel) return;
    abortActiveRun();
    // Barge-in: stop TTS immediately, then start a new recording.
    voice.interrupt();
    setSpeaking(false);
    setLiveTranscript("");
    setVoiceFlowActive(true);
    try {
      await voice.startListening();
    } catch {
      setVoiceFlowActive(false);
      setError("Не удалось включить микрофон. Напишите запрос в чате или проверьте разрешение в браузере.");
    }
  }

  function onMicToggle() {
    if (listening) {
      stopListening();
      setVoiceFlowActive(false);
      return;
    }
    void startListening();
  }

  useEffect(() => {
    if (!autoStartVoice || !canListen || autoVoiceStartedRef.current) return;
    autoVoiceStartedRef.current = true;
    void startListening();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartVoice, canListen]);

  function chooseVoice(value: string) {
    if (!isVoiceSpeaker(value)) return;
    voice.interrupt();
    setSpeaker(value);
    try { localStorage.setItem(voicePreference, value); } catch {
      // Keep the choice in memory if the browser blocks storage.
    }
  }

  const auraMode: "listening" | "thinking" | "idle" = listening
    ? "listening"
    : busy && voiceFlowActive
      ? "thinking"
      : "idle";

  return (
    <div ref={sheetRef} className={import.meta.env.MODE === "ios" ? "sheet sheet-ios" : "sheet"} role="dialog" aria-modal="true" aria-label="Чат агента">
      <div ref={panelRef} className={`sheet-panel${listening ? " voice-active" : ""}`}>
        <div className={`voice-ai-aura mode-${auraMode}`} aria-hidden="true">
          <div className="voice-ai-refract" />
          <div className="voice-ai-bloom"><div className="voice-ai-bloom-ring" /></div>
          <div className="voice-ai-rim"><div className="voice-ai-rim-ring" /></div>
        </div>

        <header className="sheet-head">
          <div className="sheet-brand">
            <span className={`sheet-logo${listening || (busy && voiceFlowActive) ? " active" : ""}`} aria-hidden="true">
              <AiLogo size={34} />
            </span>
            <div className="sheet-brand-text">
              <strong>{copy.assistantTitle}</strong>
              <span className="sheet-sub">
                {listening
                  ? copy.listening
                  : busy
                    ? busy
                    : accountBalanceByn !== undefined
                      ? `${copy.online} · ${accountBalanceByn.toLocaleString("ru-BY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} BYN`
                      : copy.online}
              </span>
            </div>
          </div>
          <div className="chat-actions">
            <button
              type="button"
              className="sheet-close agent-rail-audit"
              disabled={!token || blocked}
              aria-label={copy.auditBtn}
              title={copy.auditBtn}
              onClick={() => {
                if (!token) return;
                setAuditFromSettings(false);
                void run("Загружаем журнал…", async (signal) => {
                  const rows = await api.fetchAudit(token, 100, signal);
                  if (!signal.aborted) setAuditEvents(rows);
                });
              }}
            >
              Журнал
            </button>
            <button
              ref={voiceSettingsTrigger}
              type="button"
              className="sheet-close"
              aria-label="Настройки чата"
              title="Настройки"
              aria-expanded={voiceSettingsOpen}
              aria-controls="assistant-voice-settings"
              onClick={() => setVoiceSettingsOpen((open) => !open)}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="1.8" />
                <circle cx="12" cy="12" r="1.8" />
                <circle cx="19" cy="12" r="1.8" />
              </svg>
            </button>
            <button
              className="sheet-close"
              type="button"
              aria-label="Закрыть чат"
              onClick={onClose}
              disabled={Boolean(busy)}
            >
              <HomeIcon name="close" />
            </button>
          </div>
        </header>

        {voiceSettingsOpen && (
          <div
            className="chat-settings-backdrop"
            role="presentation"
            onClick={(event) => {
              if (event.target === event.currentTarget) setVoiceSettingsOpen(false);
            }}
          >
            <section
              className="chat-settings-modal"
              id="assistant-voice-settings"
              role="dialog"
              aria-modal="true"
              aria-labelledby="assistant-settings-heading"
            >
              <div className="chat-settings-modal-head">
                <h2 id="assistant-settings-heading">{copy.settingsTitle}</h2>
                <button
                  type="button"
                  className="sheet-close"
                  aria-label="Закрыть настройки"
                  onClick={() => setVoiceSettingsOpen(false)}
                >
                  <HomeIcon name="close" />
                </button>
              </div>

              {onLangChange && (
                <div className="chat-settings-group">
                  <h3>{copy.langTitle}</h3>
                  <div className="lang-pills" role="group" aria-label={copy.langTitle}>
                    {UI_LANGS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className={`lang-pill${lang === item.id ? " active" : ""}`}
                        aria-pressed={lang === item.id}
                        onClick={() => onLangChange(item.id)}
                      >
                        {item.code} · {item.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="chat-settings-group">
                <div className="voice-settings-header">
                  <h3>{copy.voiceTitle}</h3>
                  <button
                    type="button"
                    className="voice-preview"
                    disabled={listening}
                    onClick={() => {
                      setError(null);
                      void voice.speak("Здравствуйте! Чем могу помочь?", speaker);
                    }}
                  >
                    <HomeIcon name="play" />
                    {copy.previewBtn}
                  </button>
                </div>
                <fieldset className="voice-options">
                  <legend className="visually-hidden">Выберите голос</legend>
                  {voiceSpeakers.map((value) => (
                    <label key={value} className="voice-option">
                      <input
                        type="radio"
                        name="assistant-voice"
                        value={value}
                        checked={speaker === value}
                        onChange={() => chooseVoice(value)}
                      />
                      <span>{voiceLabels[value]}</span>
                    </label>
                  ))}
                </fieldset>
              </div>

              <div className="chat-settings-group">
                <h3>{copy.testModeTitle}</h3>
                <fieldset disabled={blocked} className="chat-settings-checks" aria-label="Сценарии сбоев">
                  <label className="break-me-toggle">
                    <input type="checkbox" checked={demoFaults.api500} onChange={() => void toggleDemoFault("api500")} />
                    <span>Ошибка API (500)</span>
                  </label>
                  <label className="break-me-toggle">
                    <input type="checkbox" checked={demoFaults.searchEmpty} onChange={() => void toggleDemoFault("searchEmpty")} />
                    <span>Пустой поиск</span>
                  </label>
                  <label className="break-me-toggle">
                    <input type="checkbox" checked={demoFaults.slow} onChange={() => void toggleDemoFault("slow")} />
                    <span>Медленный ответ</span>
                  </label>
                </fieldset>
              </div>

              <div className="chat-settings-group">
                <button
                  type="button"
                  className="secondary full-btn"
                  onClick={() => {
                    setVoiceSettingsOpen(false);
                    submitText("Покажи память");
                  }}
                >
                  {copy.memoryBtn}
                </button>
                <button
                  type="button"
                  className="secondary full-btn"
                  disabled={!token || blocked}
                  onClick={() => {
                    if (!token) return;
                    setVoiceSettingsOpen(false);
                    setAuditFromSettings(true);
                    void run("Загружаем журнал…", async (signal) => {
                      const rows = await api.fetchAudit(token, 100, signal);
                      if (!signal.aborted) setAuditEvents(rows);
                    });
                  }}
                >
                  {copy.auditBtn}
                </button>
              </div>
            </section>
          </div>
        )}

        {auditEvents && (
          <ChatAudit
            events={auditEvents}
            token={token}
            onClose={() => {
              setAuditEvents(null);
              if (auditFromSettings) setVoiceSettingsOpen(true);
              setAuditFromSettings(false);
            }}
          />
        )}

        {liveSteps.length > 0 ? (
          <section className="live-trace" aria-live="polite" aria-label="Ход агента">
            <div className="agent-rail-head">
              <h3>Ход агента</h3>
              <button
                type="button"
                className="agent-rail-audit"
                disabled={!token || blocked}
                onClick={() => {
                  if (!token) return;
                  setAuditFromSettings(false);
                  void run("Загружаем журнал…", async (signal) => {
                    const rows = await api.fetchAudit(token, 100, signal);
                    if (!signal.aborted) setAuditEvents(rows);
                  });
                }}
              >
                Журнал
              </button>
            </div>
            <ol>
              {liveSteps.map((step) => (
                <li key={step.id}>
                  <strong>{step.title}</strong>
                  {step.summary && <span className="muted"> {step.summary}</span>}
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        <div ref={logRef} className="chat-log" role="log" aria-label="Сообщения">
          {visibleMessages.length === 0 && !busy && (
            <div className="chat-welcome">
              <div className={`welcome-logo${listening ? " active" : ""}`} aria-hidden="true">
                <AiLogo size={58} />
              </div>
              <h2>{copy.welcomeTitle}</h2>
              <p>
                {activeAccountNumber
                  ? `Счёт ··${activeAccountNumber.slice(-4)} · ${copy.toSign}: ${pendingDocsCount}. Загрузите фото/PDF счёта или задайте вопрос.`
                  : "Платежи, прогноз остатка, рентген счетов (PDF/фото) и календарь кэша."}
              </p>
              <div className="chat-chips">
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="chat-chip"
                    onClick={() => submitText(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {visibleMessages.map((message) => (
            message.role === "user" ? (
              <div key={message.id} className="bubble user">
                {message.text && <div className="chat-message">{message.text}</div>}
              </div>
            ) : (
              <ProgressiveMessage
                key={message.id}
                message={message}
                hideText={false}
                animate={!animatedIdsRef.current.has(message.id)}
                onDone={(id) => {
                  animatedIdsRef.current.add(id);
                  scrollChatToEnd();
                }}
                onProgress={() => scrollChatToEnd()}
                disabled={blocked}
                onConfirm={message.id === confirmMessage?.id ? () => onConfirm() : undefined}
                onCancel={message.id === confirmMessage?.id || message.id === otpMessage?.id ? () => onCancel() : undefined}
                activeRecipientSelection={recipientSelection}
                onCancelRecipientSelection={() => onCancel()}
                onOtp={message.id === otpMessage?.id ? onOtp : undefined}
                onUiAction={awaitingOtp ? undefined : (event) => onUiAction(event, message)}
                onPaymentRehearsalChange={(changes) => updatePaymentRehearsal(message.id, changes)}
              />
            )
          ))}

          {busy && (
            <div className="bubble assistant typing-bubble" role="status">
              <div className="typing-row">
                <span className="typing-dots" aria-hidden="true"><span /><span /><span /></span>
                <span className="muted">{busy}</span>
              </div>
              <div className="genui-skeleton-card" aria-hidden="true">
                <div className="skel-bar skel-title" />
                <div className="skel-metrics">
                  <div className="skel-bar skel-metric" />
                  <div className="skel-bar skel-metric" />
                </div>
                <div className="skel-bar skel-line" />
                <div className="skel-bar skel-line short" />
              </div>
            </div>
          )}

          {error && <div className="chat-error-banner" role="alert">{error}</div>}

          {!session && token && error && (
            <button className="secondary" type="button" onClick={() => {
              setError(null);
              setSessionAttempt((attempt) => attempt + 1);
            }}>Повторить подключение</button>
          )}
          {sessionId && token && needsRefresh && !busy && (
            <button className="secondary" type="button" onClick={() => {
              void run("Обновляем чат…", (signal) => refresh(sessionId, signal));
            }}>Обновить чат</button>
          )}
          <div ref={end} />
        </div>

        <div className="chat-composer-zone">
          {lastVoiceRequest && !currentDraft && !recipientSelection && canCompose && !listening && !text && (
            <button type="button" className="retry-transcript" onClick={() => {
              setText(lastVoiceRequest);
              composerInput.current?.focus();
            }}>
              <HomeIcon name="pen" />
              Исправить распознанный текст
            </button>
          )}
          {listening && (
            <div className="voice-ai-pill" role="status" aria-live="polite">
              <div className="voice-wave" aria-hidden="true">
                <span /><span /><span /><span /><span />
              </div>
              <span className="voice-ai-label">
                {liveTranscript || "Слушаю… говорите"}
              </span>
              <button
                type="button"
                className="voice-stop-btn"
                aria-label="Остановить микрофон"
                onClick={onMicToggle}
              >
                <HomeIcon name="stop" />
              </button>
            </div>
          )}

          {messageTooLong && (
            <p className="chat-input-limit" id="assistant-message-limit" role="status">
              Сократите сообщение до 2 000 символов.
            </p>
          )}
          <form className={`chat-input${listening ? " listening" : ""}`} onSubmit={onSend}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.pdf"
              hidden
              aria-hidden="true"
              onChange={(event) => void onAttachFile(event)}
            />
            <button
              className="attach-btn"
              type="button"
              aria-label="Загрузить фото или PDF счёта для OCR-проверки"
              title="Загрузить фото или PDF счёта (OCR)"
              disabled={blocked || awaitingOtp}
              onClick={() => fileInputRef.current?.click()}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
              </svg>
            </button>
            <button
              className={`mic-btn${listening ? " active" : ""}`}
              type="button"
              aria-label={listening ? "Остановить микрофон" : speaking ? "Перебить ответ и говорить" : "Включить микрофон"}
              aria-pressed={listening}
              title={speaking ? "Перебить озвучку" : "Голосовой ввод"}
              disabled={!canListen}
              onClick={onMicToggle}
            >
              <HomeIcon name={listening ? "stop" : "mic"} />
            </button>
            <input
              ref={composerInput}
              aria-label="Сообщение для ассистента"
              aria-invalid={messageTooLong}
              aria-describedby={messageTooLong ? "assistant-message-limit" : undefined}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={
                listening
                  ? copy.listening
                  : awaitingOtp
                    ? "Код в карточке. Для отмены напишите «Нет»"
                    : copy.inputPlaceholder
              }
              disabled={!canCompose}
            />
            <button
              type="submit"
              className="send-btn"
              aria-label="Отправить сообщение"
              disabled={!canSubmit}
            >
              <HomeIcon name="send" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

function ProgressiveMessage({
  message,
  hideText = false,
  animate,
  onDone,
  onProgress,
  disabled,
  onPaymentRehearsalChange,
  onConfirm,
  onCancel,
  onOtp,
  onUiAction,
  activeRecipientSelection,
  onCancelRecipientSelection,
}: {
  message: AgentMessage;
  hideText?: boolean;
  animate: boolean;
  onDone: (id: string) => void;
  onProgress: () => void;
  disabled?: boolean;
  onPaymentRehearsalChange?: React.ComponentProps<typeof Blocks>["onPaymentRehearsalChange"];
  onConfirm?: () => void;
  onCancel?: () => void;
  onOtp?: (code: string) => void;
  onUiAction?: (event: UiActionEvent) => void;
  activeRecipientSelection?: string;
  onCancelRecipientSelection?: () => void;
}) {
  const text = message.text ?? "";
  const missingBankData = message.blocks.length === 0
    && /^ассистент показал банковские данные в (?:интерфейсе|интерпретации)\.?$/iu.test(text.trim());
  const fullText = hideText ? "" : missingBankData
    ? "Не удалось показать банковские данные. Уточните запрос или попробуйте ещё раз."
    : text;
  const words = fullText ? fullText.split(/(\s+)/) : [];
  const totalWords = words.length;
  const totalBlocks = message.blocks.length;

  const [wordCount, setWordCount] = useState(animate ? 0 : totalWords);
  const [blockCount, setBlockCount] = useState(animate ? 0 : totalBlocks);
  const onDoneRef = useRef(onDone);
  const onProgressRef = useRef(onProgress);
  onDoneRef.current = onDone;
  onProgressRef.current = onProgress;

  useEffect(() => {
    if (!animate) {
      setWordCount(totalWords);
      setBlockCount(totalBlocks);
      return;
    }

    let wordsTimer: number | null = null;
    let blocksTimer: number | null = null;
    let curWords = 0;

    const startBlocks = () => {
      if (totalBlocks === 0) {
        onDoneRef.current(message.id);
        return;
      }
      let curBlocks = 0;
      const revealNextBlock = () => {
        curBlocks += 1;
        setBlockCount(curBlocks);
        onProgressRef.current();
        if (curBlocks >= totalBlocks) {
          onDoneRef.current(message.id);
        } else {
          blocksTimer = window.setTimeout(revealNextBlock, 140);
        }
      };
      blocksTimer = window.setTimeout(revealNextBlock, 100);
    };

    if (totalWords > 0) {
      wordsTimer = window.setInterval(() => {
        curWords = Math.min(totalWords, curWords + 2);
        setWordCount(curWords);
        onProgressRef.current();
        if (curWords >= totalWords) {
          if (wordsTimer) window.clearInterval(wordsTimer);
          wordsTimer = null;
          startBlocks();
        }
      }, 22);
    } else {
      startBlocks();
    }

    return () => {
      if (wordsTimer) window.clearInterval(wordsTimer);
      if (blocksTimer) window.clearTimeout(blocksTimer);
    };
  }, [animate, message.id, totalWords, totalBlocks]);

  const visibleText = words.slice(0, wordCount).join("");
  const isTyping = animate && wordCount < totalWords;
  const visibleBlocks = message.blocks.slice(0, blockCount);

  return (
    <div className="bubble assistant">
      {fullText && (
        <div className="chat-message">
          {visibleText}
          {isTyping && <span className="stream-caret" aria-hidden="true" />}
        </div>
      )}
      {visibleBlocks.length > 0 && (
        <div className="blocks-stream">
          <Blocks
            blocks={visibleBlocks}
            disabled={disabled}
            onPaymentRehearsalChange={onPaymentRehearsalChange}
            onConfirm={onConfirm}
            onCancel={onCancel}
            onOtp={onOtp}
            onUiAction={onUiAction}
            activeRecipientSelection={activeRecipientSelection}
            onCancelRecipientSelection={onCancelRecipientSelection}
          />
        </div>
      )}
    </div>
  );
}
