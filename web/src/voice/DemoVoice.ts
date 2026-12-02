import type { VoiceSpeaker } from "@vadarod/shared";

/**
 * Offline voice engine used when there is no API session (local preview).
 * Exposes the same surface as BrowserVoice so ChatSheet can swap them,
 * and answers with a demo phrase after a short "listening" window.
 */
export interface VoiceEngine {
  onTranscript(handler: (text: string, meta?: { final?: boolean }) => void): () => void;
  onError(handler: (message: string) => void): () => void;
  onSpeakingChange(handler: (speaking: boolean) => void): () => void;
  onListeningChange(handler: (listening: boolean) => void): () => void;
  startListening(duringReply?: boolean, manual?: boolean): Promise<void>;
  stop(): void;
  cancelListening(): void;
  speak(text: string, speaker: VoiceSpeaker, onCaption?: (text: string) => void): Promise<void>;
  interrupt(): void;
  dispose(): void;
}

const DEMO_PHRASE = "Покажи календарь кэша";
const DEMO_LISTEN_MS = 3200;

export class DemoVoice implements VoiceEngine {
  private transcriptHandlers = new Set<(text: string, meta?: { final?: boolean }) => void>();
  private listeningHandlers = new Set<(listening: boolean) => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private listening = false;
  private manual = false;

  onTranscript(handler: (text: string, meta?: { final?: boolean }) => void) {
    this.transcriptHandlers.add(handler);
    return () => { this.transcriptHandlers.delete(handler); };
  }

  onError() {
    return () => undefined;
  }

  onSpeakingChange(handler: (speaking: boolean) => void) {
    handler(false);
    return () => undefined;
  }

  onListeningChange(handler: (listening: boolean) => void) {
    this.listeningHandlers.add(handler);
    handler(this.listening);
    return () => { this.listeningHandlers.delete(handler); };
  }

  private setListening(next: boolean) {
    if (this.listening === next) return;
    this.listening = next;
    for (const handler of this.listeningHandlers) handler(next);
  }

  private clearTimer() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async startListening(_duringReply = false, manual = false) {
    this.clearTimer();
    this.manual = manual;
    this.setListening(true);
    if (manual) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.setListening(false);
      for (const handler of this.transcriptHandlers) handler(DEMO_PHRASE, { final: true });
    }, DEMO_LISTEN_MS);
  }

  stop() {
    const finalize = this.manual && this.listening;
    this.cancelListening();
    if (finalize) {
      for (const handler of this.transcriptHandlers) handler(DEMO_PHRASE, { final: true });
    }
  }

  cancelListening() {
    this.clearTimer();
    this.setListening(false);
  }

  async speak() {
    // No TTS offline.
  }

  interrupt() {
    // Nothing is playing in demo mode.
  }

  dispose() {
    this.cancelListening();
  }
}
