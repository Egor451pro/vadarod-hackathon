/**
 * VoicePort — integration contract for the teammate owning STT/TTS.
 * Chat UI talks only to this port; the chat AiProvider stays separate.
 */

export type TranscriptHandler = (text: string, meta?: { final?: boolean }) => void;
export type InterruptHandler = () => void;

export interface VoicePort {
  startListening(): Promise<void> | void;
  stop(): Promise<void> | void;
  speak(text: string): Promise<void> | void;
  onTranscript(handler: TranscriptHandler): () => void;
  onInterrupt(handler: InterruptHandler): () => void;
  /** Clear pending TTS queue (barge-in). */
  interrupt(): void;
  /** True when native browser STT is actively capturing speech. */
  isNativeActive?(): boolean;
  /** Optional demo helper to inject a transcript when STT is unavailable. */
  pushTranscript?(text: string, final?: boolean): void;
  readonly listening: boolean;
  readonly speaking: boolean;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

/**
 * Stub: mic echo / no-op TTS queue. Replace with real STT/TTS implementation
 * without changing ChatSheet call sites.
 */
export class StubVoicePort implements VoicePort {
  protected transcriptHandlers = new Set<TranscriptHandler>();
  protected interruptHandlers = new Set<InterruptHandler>();
  private speakQueue: string[] = [];
  private drainTimer: ReturnType<typeof setTimeout> | null = null;
  listening = false;
  speaking = false;

  startListening() {
    this.listening = true;
  }

  stop() {
    this.listening = false;
  }

  isNativeActive() {
    return false;
  }

  speak(text: string) {
    const value = text.trim();
    if (!value) return;
    this.speakQueue.push(value);
    this.speaking = true;
    if (this.drainTimer) return;
    // Stub "plays" items sequentially with a short delay — real TTS plugs here.
    const drain = () => {
      if (this.speakQueue.length === 0) {
        this.speaking = false;
        this.drainTimer = null;
        return;
      }
      this.speakQueue.shift();
      this.drainTimer = setTimeout(drain, 40);
    };
    drain();
  }

  onTranscript(handler: TranscriptHandler) {
    this.transcriptHandlers.add(handler);
    return () => this.transcriptHandlers.delete(handler);
  }

  onInterrupt(handler: InterruptHandler) {
    this.interruptHandlers.add(handler);
    return () => this.interruptHandlers.delete(handler);
  }

  interrupt() {
    this.speakQueue = [];
    this.speaking = false;
    if (this.drainTimer) {
      clearTimeout(this.drainTimer);
      this.drainTimer = null;
    }
    for (const handler of this.interruptHandlers) handler();
  }

  /** Demo helper: push a transcript as if STT finished (echo stub). */
  pushTranscript(text: string, final = true) {
    this.interrupt();
    for (const handler of this.transcriptHandlers) handler(text, { final });
  }
}

/**
 * Browser Web Speech API adapter (Chrome / Safari / Edge) with graceful fallback
 * to stub demo transcript when mic permission is denied or STT is unavailable.
 */
export class BrowserSpeechVoicePort extends StubVoicePort {
  private recognition: SpeechRecognitionLike | null = null;
  private nativeActive = false;

  override isNativeActive() {
    return this.nativeActive;
  }

  override startListening() {
    this.listening = true;
    this.nativeActive = false;

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;

    this.stopRecognition();

    try {
      const recognition = new Ctor();
      recognition.lang = "ru-RU";
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event) => {
        let interim = "";
        let finalText = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = result[0]?.transcript ?? "";
          if (result.isFinal) finalText += text;
          else interim += text;
        }
        if (interim.trim()) {
          for (const handler of this.transcriptHandlers) handler(interim.trim(), { final: false });
        }
        if (finalText.trim()) {
          this.listening = false;
          this.nativeActive = false;
          for (const handler of this.transcriptHandlers) handler(finalText.trim(), { final: true });
        }
      };

      recognition.onerror = () => {
        this.nativeActive = false;
      };

      recognition.onend = () => {
        this.nativeActive = false;
        this.recognition = null;
      };

      this.recognition = recognition;
      this.nativeActive = true;
      recognition.start();
    } catch {
      this.nativeActive = false;
      this.recognition = null;
    }
  }

  override stop() {
    this.listening = false;
    this.nativeActive = false;
    this.stopRecognition();
  }

  private stopRecognition() {
    if (!this.recognition) return;
    const current = this.recognition;
    this.recognition = null;
    current.onresult = null;
    current.onerror = null;
    current.onend = null;
    try {
      current.stop();
    } catch {
      // Ignore stop errors if recognition already ended.
    }
  }
}

let shared: VoicePort | null = null;

export function getVoicePort(): VoicePort {
  if (!shared) {
    shared = getSpeechRecognitionCtor() ? new BrowserSpeechVoicePort() : new StubVoicePort();
  }
  return shared;
}

/** Test/demo override — teammate can inject a real port at app boot. */
export function setVoicePort(port: VoicePort) {
  shared = port;
}
