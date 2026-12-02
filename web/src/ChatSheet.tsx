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
import { Blocks, type UiActionEvent } from "./Blocks";
import { HomeIcon } from "./HomeIcon";
import { BrowserVoice } from "./voice/BrowserVoice";
import { DemoVoice, type VoiceEngine } from "./voice/DemoVoice";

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
  online: boolean;
};

type DemoFault = "none" | "bank_500" | "ambiguous" | "empty";

type Props = {
  loadingProfile?: boolean;
  token?: string;
  initialPrompt?: string;
  autoStartVoice?: boolean;
  demoFault?: DemoFault;
  onClose: () => void;
};

const QUICK_PROMPTS = [
  "Покажи календарь кэша",
  "Как в прошлый раз, но +10%",
  "Прогноз баланса на 14 дней",
  "Повтори последний платёж",
];

function errorMessage(error: unknown) {
  if (error instanceof TypeError) return "Нет связи с сервисом. Проверьте подключение и попробуйте ещё раз.";
  return error instanceof Error ? error.message : "Не удалось выполнить запрос. Попробуйте ещё раз.";
}

function buildCashflowBlocks(rehearsalAmount = 2600, rehearsalDate = "2026-12-18"): AgentUiBlock[] {
  const closing18 = 4000 - rehearsalAmount;
  const risk18 = closing18 < 2000;
  const closing20 = closing18 + 11000;

  return [
    {
      type: "calendar_cashflow",
      id: "cashflow-calendar",
      title: "Календарь кэша",
      month: "Декабрь",
      summary: `С учётом планируемого платежа ${rehearsalAmount} BYN`,
      days: [
        {
          date: "2026-12-16",
          opening: "24950.00",
          closing: "28150.00",
          risk: false,
          expandable: true,
          events: [{ type: "inflow", amount: "3200.00", title: "Оплата от ООО «Белта»" }],
        },
        {
          date: rehearsalDate,
          opening: "28150.00",
          closing: closing18.toFixed(2),
          risk: risk18,
          expandable: true,
          events: [
            { type: "outflow", amount: "24150.00", title: "Аренда и ФСЗН" },
            { type: "rehearsal", amount: rehearsalAmount.toFixed(2), title: "Планируемый платёж" },
          ],
        },
        {
          date: "2026-12-20",
          opening: closing18.toFixed(2),
          closing: closing20.toFixed(2),
          risk: closing20 < 2000,
          expandable: true,
          events: [{ type: "inflow", amount: "11000.00", title: "Выручка по эквайрингу" }],
        },
      ],
    },
    {
      type: "rehearsal_controls",
      id: "cashflow-rehearsal",
      title: "Репетиция платежа",
      amount: String(rehearsalAmount),
      date: rehearsalDate,
      hint: "Подвигайте ползунок или напишите «а если 500?» — календарь обновится на месте",
      minAmount: "500",
      maxAmount: "6000",
    },
    {
      type: "insight",
      title: risk18 ? "Что можно сделать" : "Запас достаточный",
      severity: risk18 ? "warning" : "info",
      body: risk18
        ? "При этой сумме остаток 18 дек. проседает. Уменьшите платёж или перенесите на 20-е число."
        : "Остаток по счёту остаётся комфортным даже с учётом платежа.",
    },
  ];
}

function parseRehearsalAmount(query: string): number | null {
  const match = query.match(/(?:а\s*если|репетиц\S*|поставь|измени\S*|сумм\S*)\D*(\d{2,6})/i);
  if (!match) return null;
  const val = Number(match[1]);
  return Number.isFinite(val) && val > 0 ? val : null;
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
  if (lower.includes("календар") || lower.includes("кэш") || lower.includes("разрыв")) {
    return {
      text: "Собрал календарь кэша на декабрь. Риск кассового разрыва отмечен 18-го числа — можно сразу подвигать сумму ниже.",
      blocks: buildCashflowBlocks(2600, "2026-12-18"),
    };
  }

  return {
    text: "Проверил текущий остаток и динамику списаний за последние 14 дней.",
    blocks: [
      {
        type: "forecast",
        horizonDays: 14,
        projectedBalance: "31450.00",
        rationale: "Поступления перекрывают регулярные обязательства с запасом +6 500 BYN.",
        facts: ["Средний дневной остаток: 24 950 BYN", "Крупные списания до 15-го числа не запланированы"],
        assumptions: ["Поступления от постоянных контрагентов придут по графику"],
      },
      {
        type: "chart",
        title: "Прогноз остатка, BYN",
        kind: "line",
        unit: "14 дн.",
        series: [
          { label: "Сегодня", value: 24950 },
          { label: "День 5", value: 26400 },
          { label: "День 10", value: 28900 },
          { label: "День 14", value: 31450 },
        ],
      },
    ],
  };
}

export function ChatSheet({ token, loadingProfile = false, initialPrompt, autoStartVoice = false, demoFault = "none", onClose }: Props) {
  const [session, setSession] = useState<AgentSession | null>(null);
  const [localMessages, setLocalMessages] = useState<AgentMessage[]>([]);
  const [localFlow, setLocalFlow] = useState<"idle" | "draft" | "otp">("idle");
  const [explanations, setExplanations] = useState<AgentMessage[]>([]);
  const [text, setText] = useState(initialPrompt ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [listening, setListening] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [voiceCaption, setVoiceCaption] = useState("");
  const [lastVoiceRequest, setLastVoiceRequest] = useState("");
  const composerInput = useRef<HTMLInputElement>(null);
  const [speaker, setSpeaker] = useState(readVoicePreference);
  const [voiceSettingsOpen, setVoiceSettingsOpen] = useState(false);
  const voiceSettingsTrigger = useRef<HTMLButtonElement>(null);
  const [speaking, setSpeaking] = useState(false);
  const conversationTurn = useRef(0);
  const [voiceFlowActive, setVoiceFlowActive] = useState(false);
  const [updatedBlockIds, setUpdatedBlockIds] = useState<Set<string>>(() => new Set());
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
    canConfirm: false,
    canCancel: false,
    online: false,
  });
  const voiceActionsRef = useRef<{
    cancelDraft: (refusal?: string, fromVoice?: boolean) => void;
    onConfirm: (fromVoice?: boolean) => void;
  }>({
    cancelDraft: () => undefined,
    onConfirm: () => undefined,
  });
  const submitTextRef = useRef<(query: string, options?: { fromVoice?: boolean }) => void>(() => {});
  const animatedIdsRef = useRef(new Set<string>());
  const sessionSeededRef = useRef(false);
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
    voice.interrupt();
  }

  function flashUpdatedBlocks(ids: string[]) {
    setUpdatedBlockIds(new Set(ids));
    window.setTimeout(() => setUpdatedBlockIds(new Set()), 950);
  }

  function updateCashflowInPlace(amount: number, date = "2026-12-18"): boolean {
    let found = false;
    const freshBlocks = buildCashflowBlocks(amount, date);
    setLocalMessages((current) =>
      current.map((msg) => {
        const hasCalendar = msg.blocks.some((b) => "id" in b && b.id === "cashflow-calendar");
        if (!hasCalendar) return msg;
        found = true;
        return {
          ...msg,
          text: `Обновил расчёт под ${amount} BYN на месте — проверьте остаток в календаре.`,
          blocks: freshBlocks,
        };
      }),
    );
    if (found) flashUpdatedBlocks(["cashflow-calendar", "cashflow-rehearsal"]);
    return found;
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
    let timeData: Uint8Array<ArrayBuffer> | null = null;
    let freqData: Uint8Array<ArrayBuffer> | null = null;
    let smoothedLevel = 0.28;
    const smoothedBars = [0.25, 0.4, 0.55, 0.4, 0.25];
    const startMs = performance.now();

    const setupMic = async () => {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return;
      try {
        const micStream = voice instanceof BrowserVoice && voice.microphoneStream;
        if (!micStream || cancelled) return;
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
      if (audioCtx && audioCtx.state !== "closed") void audioCtx.close();
    };
  }, [listening, voice]);

  useEffect(() => {
    if (initialPrompt) setText(initialPrompt);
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
    if (!token) return;
    const controller = new AbortController();
    api.createSession(token, controller.signal).then((created) => {
      if (controller.signal.aborted) return;
      if (!sessionSeededRef.current) {
        sessionSeededRef.current = true;
        for (const msg of created.messages) {
          animatedIdsRef.current.add(msg.id);
        }
      }
      setSession(created);
      syncDemoFaults(created);
    }).catch((err) => {
      if (!controller.signal.aborted) setError(errorMessage(err));
    });
    return () => controller.abort();
  }, [token, sessionAttempt]);

  useEffect(() => {
    const offTranscript = voice.onTranscript((transcript, meta) => {
      const value = transcript.trim();
      if (meta?.final === false) {
        setLiveTranscript(value);
        return;
      }
      setLiveTranscript("");
      if (/^(?:всё[, ]+спасибо|все[, ]+спасибо|заверши разговор)[.!?]*$/iu.test(value)) {
        conversationTurn.current++;
        setVoiceFlowActive(false);
        return;
      }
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

      // Pending draft: confirm phrases use the same confirm path as the button.
      if (gate.canConfirm && isConfirmPhrase(value)) {
        voiceActionsRef.current.onConfirm(true);
        return;
      }

      submitTextRef.current(value, { fromVoice: true });
    });
    const offError = voice.onError(message => {
      conversationTurn.current++;
      setError(message);
    });
    const offSpeaking = voice.onSpeakingChange(setSpeaking);
    const offListening = voice.onListeningChange(setListening);
    return () => {
      offTranscript();
      conversationTurn.current++;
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

  function speakReply(text: string | null | undefined, fromVoice: boolean, signal?: AbortSignal, resumeListening = true) {
    if (!fromVoice || !text || signal?.aborted) return;
    const turn = ++conversationTurn.current;
    setVoiceCaption("");
    const playback = voice.speak(text, speaker, setVoiceCaption);
    if (!resumeListening) return;
    // Let the refreshed session render before deciding whether the microphone
    // can reopen. Payment confirmation and signing require a separate turn.
    const resume = async () => {
      const gate = voiceGateRef.current;
      if (!(voice instanceof BrowserVoice) || turn !== conversationTurn.current || signal?.aborted || gate.awaitingOtp) return;
      try {
        await voice.startListening(true);
      } catch {
        setError("Не удалось продолжить разговор. Включите микрофон ещё раз.");
      }
    };
    window.setTimeout(() => {
      if (voiceGateRef.current.canConfirm) void playback.then(resume);
      else void resume();
    }, 0);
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

  async function refresh(id: string) {
    if (!token) return;
    setNeedsRefresh(true);
    const next = await api.getSession(token, id);
    setSession(next);
    syncDemoFaults(next);
    setNeedsRefresh(false);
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
  const canCancelByText = canCancel && isCancelPhrase(trimmedText);
  const canSubmit = canCompose && Boolean(trimmedText) && (!awaitingOtp || canCancelByText);
  const canListen = online
    ? Boolean(session && session.status !== "closed" && !needsRefresh && (canCompose || speaking || listening))
    : !loadingProfile && !token && !awaitingOtp;

  voiceGateRef.current = {
    canCompose,
    awaitingOtp,
    canConfirm: Boolean(confirmMessage),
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
    const fromVoice = options?.fromVoice === true;
    voice.interrupt();
    setLastVoiceRequest(fromVoice && online ? trimmed : "");
    setVoiceFlowActive(fromVoice);
    // Online session always hits the API — local stubs are offline-only.
    if (token && sessionId && canSend) {
      void run("Анализирую запрос…", async (signal) => {
        const result = await api.sendMessage(token, sessionId, trimmed);
        if (signal.aborted) return;
        setText("");
        setSession(current => {
          if (!current || current.id !== sessionId || current.messages.some(message => message.id === result.id)) return current;
          return { ...current, messages: [...current.messages, result] };
        });
        const draft = result.blocks.find(block => block.type === "payment_draft");
        const amount = draft?.requisites["Сумма"];
        const narration = amount ? `Черновик. Сумма: ${amount}. ${result.text}` : result.text;
        try {
          await refresh(sessionId);
        } catch (error) {
          speakReply(narration, fromVoice, signal, false);
          throw error;
        }
        speakReply(narration, fromVoice, signal);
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

      const rehearsalAmt = parseRehearsalAmount(trimmed);
      if (rehearsalAmt !== null && updateCashflowInPlace(rehearsalAmt)) {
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

  function onSend(event: React.FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    if (canCancelByText) {
      onCancel(trimmedText);
      return;
    }
    submitText(text, { fromVoice: false });
  }

  function onConfirm(fromVoice = false) {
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
      speakReply("Проверьте карточку платежа и введите код подписи.", fromVoice === true, signal);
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
    const calculation = source.blocks.find(block => block.type === "forecast" || block.type === "runway");
    if (calculation) {
      setExplanations(current => [...current, {
        id: crypto.randomUUID(),
        role: "assistant",
        blocks: [{ type: "explain", steps: [], facts: calculation.facts, assumptions: calculation.assumptions }],
        createdAt: new Date().toISOString(),
      }]);
      return;
    }
    if (!token || !sessionId || blocked) return;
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

  function onUiAction(event: UiActionEvent, source: AgentMessage) {
    if (blocked) return;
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
    if (event.actionId === "rehearsal.apply" && event.payload) {
      const amt = Number(event.payload.amount);
      const dt = typeof event.payload.date === "string" ? event.payload.date : "2026-12-18";
      if (Number.isFinite(amt) && updateCashflowInPlace(amt, dt)) {
        return;
      }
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

  voiceActionsRef.current = { cancelDraft: onCancel, onConfirm };

  async function startListening() {
    conversationTurn.current++;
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
      setError("Не удалось включить микрофон. Проверьте разрешение в браузере.");
    }
  }

  function onMicToggle() {
    conversationTurn.current++;
    if (listening) {
      voice.interrupt();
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
    <div className="sheet" role="dialog" aria-modal="true" aria-label="Чат агента">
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
              <strong>ИИ-ассистент</strong>
              <span className="sheet-sub">
                {listening ? "Слушаю голос…" : busy ? busy : online ? "Онлайн" : token || loadingProfile ? (error ? "Нет соединения" : "Подключаемся…") : "Деморежим"}
              </span>
            </div>
          </div>
          <div className="chat-actions">
            {demoFaultsEnabled && (
              <details className="break-me-panel">
                <summary aria-label="Режим тестирования">
                  <HomeIcon name="play" />
                  <span className="break-me-label">Тест</span>
                  {(demoFaults.api500 || demoFaults.searchEmpty || demoFaults.slow) && (
                    <span className="break-me-active">Сбой</span>
                  )}
                </summary>
                <fieldset disabled={blocked} className="break-me-options" aria-label="Сценарии сбоев">
                  <label className="break-me-toggle">
                    <input type="checkbox" checked={demoFaults.api500} onChange={() => void toggleDemoFault("api500")} />
                    Ошибка API
                  </label>
                  <label className="break-me-toggle">
                    <input type="checkbox" checked={demoFaults.searchEmpty} onChange={() => void toggleDemoFault("searchEmpty")} />
                    Пустой поиск
                  </label>
                  <label className="break-me-toggle">
                    <input type="checkbox" checked={demoFaults.slow} onChange={() => void toggleDemoFault("slow")} />
                    Медленный ответ
                  </label>
                </fieldset>
              </details>
            )}
            {online && (
              <button
                ref={voiceSettingsTrigger}
                type="button"
                className="voice-settings-toggle"
                aria-label={`Голос ассистента. Сейчас: ${voiceLabels[speaker]}`}
                aria-expanded={voiceSettingsOpen}
                aria-controls="assistant-voice-settings"
                onClick={() => setVoiceSettingsOpen((open) => !open)}
              >
                <HomeIcon name="speaker" />
                <span>Голос</span>
              </button>
            )}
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

        {online && voiceSettingsOpen && (
          <section className="voice-settings" id="assistant-voice-settings" aria-labelledby="assistant-voice-heading">
            <div className="voice-settings-header">
              <h2 id="assistant-voice-heading">Голос ассистента</h2>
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
                Прослушать
              </button>
            </div>
            <fieldset className="voice-options">
              <legend className="visually-hidden">Выберите голос</legend>
              {voiceSpeakers.map((value) => (
                <label key={value} className="voice-option">
                  <input type="radio" name="assistant-voice" value={value} checked={speaker === value}
                    onChange={() => chooseVoice(value)} />
                  <span>{voiceLabels[value]}</span>
                </label>
              ))}
            </fieldset>
          </section>
        )}

        <div ref={logRef} className="chat-log" role="log" aria-label="Сообщения">
          {messages.length === 0 && !busy && (
            <div className="chat-welcome">
              <div className={`welcome-logo${listening ? " active" : ""}`} aria-hidden="true">
                <AiLogo size={58} />
              </div>
              <h2>Чем помочь?</h2>
              <p>Платежи, прогноз остатка и календарь кэша.</p>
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

          {messages.map((message) => (
            message.role === "user" ? (
              <div key={message.id} className="bubble user">
                {message.text && <div className="chat-message">{message.text}</div>}
              </div>
            ) : (
              <ProgressiveMessage
                key={message.id}
                message={message}
                animate={!animatedIdsRef.current.has(message.id)}
                onDone={(id) => {
                  animatedIdsRef.current.add(id);
                  scrollChatToEnd();
                }}
                onProgress={() => scrollChatToEnd()}
                disabled={blocked}
                updatedBlockIds={updatedBlockIds}
                onConfirm={message.id === confirmMessage?.id ? () => onConfirm() : undefined}
                onCancel={message.id === confirmMessage?.id || message.id === otpMessage?.id ? () => onCancel() : undefined}
                activeRecipientSelection={recipientSelection}
                onCancelRecipientSelection={() => onCancel()}
                onOtp={message.id === otpMessage?.id ? onOtp : undefined}
                onUiAction={event => onUiAction(event, message)}
              />
            )
          ))}

          {busy && (
            <div className="bubble assistant typing-bubble" role="status">
              <div className="typing-row">
                <span className="typing-dots" aria-hidden="true"><span /><span /><span /></span>
                <span className="muted">{busy}</span>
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
              void run("Обновляем чат…", () => refresh(sessionId));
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
          {speaking && voiceCaption && <div role="status">Ассистент: {voiceCaption}</div>}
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

          <form className={`chat-input${listening ? " listening" : ""}`} onSubmit={onSend}>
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
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={
                listening
                  ? "Распознаю речь…"
                  : awaitingOtp
                    ? "Код в карточке. Для отмены напишите «Нет»"
                    : "Спросите ИИ-ассистента…"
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
  animate,
  onDone,
  onProgress,
  disabled,
  updatedBlockIds,
  onConfirm,
  onCancel,
  onOtp,
  onUiAction,
  activeRecipientSelection,
  onCancelRecipientSelection,
}: {
  message: AgentMessage;
  animate: boolean;
  onDone: (id: string) => void;
  onProgress: () => void;
  disabled?: boolean;
  updatedBlockIds?: Set<string>;
  onConfirm?: () => void;
  onCancel?: () => void;
  onOtp?: (code: string) => void;
  onUiAction?: (event: UiActionEvent) => void;
  activeRecipientSelection?: string;
  onCancelRecipientSelection?: () => void;
}) {
  const fullText = message.text ?? "";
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
            updatedBlockIds={updatedBlockIds}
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
