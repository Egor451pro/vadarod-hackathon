/**
 * VoicePort — integration contract for the teammate owning STT/TTS.
 * Chat UI talks only to this port; the chat AiProvider stays separate.
 * Final transcripts are routed by ChatSheet (cancel / confirm / message) —
 * STT must not call agent confirm/OTP/ui-action APIs directly.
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
  readonly listening: boolean;
  readonly speaking: boolean;
}

/**
 * Stub: mic echo / no-op TTS queue. Replace with real STT/TTS implementation
 * without changing ChatSheet call sites.
 */
export class StubVoicePort implements VoicePort {
  private transcriptHandlers = new Set<TranscriptHandler>();
  private interruptHandlers = new Set<InterruptHandler>();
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

let shared: VoicePort | null = null;

export function getVoicePort(): VoicePort {
  if (!shared) shared = new StubVoicePort();
  return shared;
}

/** Test/demo override — teammate can inject a real port at app boot. */
export function setVoicePort(port: VoicePort) {
  shared = port;
}
