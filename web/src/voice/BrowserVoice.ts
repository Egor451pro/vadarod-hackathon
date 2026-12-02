import { fetchSpeechAudio, transcribeAudio } from "../backendFetch";
import type { VoiceSpeaker } from '@vadarod/shared';

const SILENCE_MS = 2800;
const MIN_SPEECH_MS = 300;
const MAX_LISTEN_MS = 30_000;
const RMS_THRESHOLD = 0.018;
const VAD_INTERVAL_MS = 80;
const RECORDER_TIMESLICE_MS = 250;
const AUDIO_BITS_PER_SECOND = 128_000;
/** Skip STT for near-empty blobs (noise-only / accidental tap). */
const MIN_AUDIO_BYTES = 2500;

const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
    channelCount: 1,
    sampleRate: 48_000,
  },
};

function pickRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return undefined;
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

export function normalizeTranscript(text: string): string {
  let value = text.replace(/\s+/g, " ").trim();
  if (!value) return value;
  // Spoken "О-о-о" / "о о о" / "OOO" → legal form ООО
  value = value.replace(/(?<!\p{L})[oо](?:[\s\-–—]*[oо]){2}(?!\p{L})/giu, "ООО");
  value = value.replace(/(?<!\p{L})ООО[\s\-–—]+/giu, "ООО ");
  value = value.replace(/(?<!\p{L})а[\s\-–—]*льф([аеуы])(?!\p{L})/giu, "Альф$1");
  value = value.replace(/(?<!\p{L})а[\s\-–—]*стр([аеуы])(?!\p{L})/giu, "Астр$1");
  value = value.replace(/(?<!\p{L})(?:один|одна|1)\s*(?:ка[\s-]*бун|k[\s-]*boon|к[\s-]*(?:бун|byn))(?=[\s\-–—.,!?]|$)/giu, "1000 BYN ");
  value = value.replace(/(?<!\p{L})(\d+)\s*(?:ка[\s-]*бун|k[\s-]*boon|к[\s-]*(?:бун|byn))(?=[\s\-–—.,!?]|$)/giu, (_, n: string) => `${Number(n) * 1000} BYN `);
  value = value.replace(/(\d+\s*BYN)\s*[-–—]+\s*/giu, "$1 ");
  value = value.replace(/(?<=\d\s*)(?:бун|boon|bun)(?!\p{L})/giu, "BYN");
  value = value
    .replace(/\bAstro\b/giu, "Астра")
    .replace(/\bAlpha\b/giu, "Альфа")
    .replace(/\bBeta\b/giu, "Бета")
    .replace(/\bGamma\b/giu, "Гамма");
  value = value.replace(
    /(?<=(?:ООО|ОАО|РУП|УП|ИП|ЗАО|ЧУП|банк)\s+[\p{L}"«»-]{2,40})!+/giu,
    "",
  );
  value = value.replace(/(?<!\p{L})Альфа!+/giu, "Альфа");
  return value.replace(/\s+/g, " ").trim();
}


export class BrowserVoice {
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private speech: AbortController | null = null;
  private listenGeneration = 0;
  private transcription: AbortController | null = null;
  private speaking = false;
  private listening = false;
  private audioContext: AudioContext | null = null;
  private vadTimer: ReturnType<typeof setInterval> | null = null;
  private transcriptHandlers = new Set<(text: string, meta?: { final?: boolean }) => void>();
  private errorHandlers = new Set<(message: string) => void>();
  private speakingHandlers = new Set<(speaking: boolean) => void>();
  private listeningHandlers = new Set<(listening: boolean) => void>();

  constructor(private token: string) {}
  setToken(token: string) { this.token = token; }
  onTranscript(handler: (text: string, meta?: { final?: boolean }) => void) {
    this.transcriptHandlers.add(handler);
    return () => { this.transcriptHandlers.delete(handler); };
  }
  onError(handler: (message: string) => void) {
    this.errorHandlers.add(handler);
    return () => { this.errorHandlers.delete(handler); };
  }
  onSpeakingChange(handler: (speaking: boolean) => void) {
    this.speakingHandlers.add(handler);
    handler(this.speaking);
    return () => { this.speakingHandlers.delete(handler); };
  }
  onListeningChange(handler: (listening: boolean) => void) {
    this.listeningHandlers.add(handler);
    handler(this.listening);
    return () => { this.listeningHandlers.delete(handler); };
  }
  private setSpeaking(next: boolean) {
    if (this.speaking === next) return;
    this.speaking = next;
    for (const handler of this.speakingHandlers) handler(next);
  }
  private setListening(next: boolean) {
    if (this.listening === next) return;
    this.listening = next;
    for (const handler of this.listeningHandlers) handler(next);
  }
  private clearVad() {
    if (this.vadTimer) {
      clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
    if (this.audioContext) {
      void this.audioContext.close().catch(() => undefined);
      this.audioContext = null;
    }
  }
  get microphoneStream() { return this.stream; }

  private startVad(stream: MediaStream, listenGen: number, onSpeech: () => void, waitingForReply: boolean) {
    this.clearVad();
    const context = new AudioContext();
    this.audioContext = context;
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    let startedAt = performance.now();
    let interruptionSince = 0;
    let heardSpeech = false;
    let speechStartedAt = 0;
    let silenceStartedAt: number | null = null;
    let ambientRms = RMS_THRESHOLD * 0.6;

    this.vadTimer = setInterval(() => {
      if (listenGen !== this.listenGeneration || !this.recorder) {
        this.clearVad();
        return;
      }
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) {
        const sample = (data[i]! - 128) / 128;
        sum += sample * sample;
      }
      const rms = Math.sqrt(sum / data.length);
      const now = performance.now();
      if (this.speaking) {
        startedAt = now;
        if (rms < RMS_THRESHOLD * 2) {
          interruptionSince = 0;
          return;
        }
        if (!interruptionSince) interruptionSince = now;
        if (now - interruptionSince < MIN_SPEECH_MS) return;
        this.interrupt();
      }
      const elapsed = now - startedAt;

      if (elapsed >= MAX_LISTEN_MS && (heardSpeech || !waitingForReply)) {
        if (heardSpeech) {
          this.stop();
          return;
        }
        if (rms < RMS_THRESHOLD) {
          this.dispose();
          this.transcriptHandlers.forEach(handler => handler("", { final: true }));
          return;
        }
      }

      if (!heardSpeech && rms < RMS_THRESHOLD * 1.5) {
        ambientRms = ambientRms * 0.85 + rms * 0.15;
      }
      const activeFloor = Math.max(RMS_THRESHOLD, Math.min(0.04, ambientRms * 2.0));
      if (rms >= activeFloor) {
        if (!heardSpeech) {
          heardSpeech = true;
          speechStartedAt = now;
          startedAt = now;
          onSpeech();
        }
        silenceStartedAt = null;
        return;
      }

      if (!heardSpeech) return;
      if (now - speechStartedAt < MIN_SPEECH_MS) return;
      if (silenceStartedAt == null) silenceStartedAt = now;
      if (now - silenceStartedAt >= SILENCE_MS) this.stop();
    }, VAD_INTERVAL_MS);
  }
  async startListening(duringReply = false, manual = false) {
    // Barge-in path: interrupt() stops TTS before a new recording starts.
    if (!duringReply) this.interrupt();
    // Invalidate any in-flight onstop from a previous recorder before stopping it.
    this.cancelListening();
    const listenGen = this.listenGeneration;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS);
    } catch {
      if (listenGen !== this.listenGeneration) return;
      // Some browsers reject exact sampleRate — retry with processing flags only.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    }
    if (listenGen !== this.listenGeneration) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    this.stream = stream;
    const mimeType = pickRecorderMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: AUDIO_BITS_PER_SECOND });
    } catch (error) {
      this.dispose();
      throw error;
    }
    this.recorder = recorder;
    let heardReply = manual;
    const chunks: Blob[] = [];
    const snapshot = () => new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" });
    recorder.ondataavailable = (event) => {
      if (!event.data.size || listenGen !== this.listenGeneration) return;
      chunks.push(event.data);
      // Partial STT while recording (one in flight at a time).
      if (heardReply && !this.speaking && recorder.state === "recording" && !this.transcription && snapshot().size >= MIN_AUDIO_BYTES) {
        void this.transcribe(snapshot(), listenGen, false);
      }
    };
    recorder.onstop = () => {
      // Stale stop from a superseded recording must not clear the new listen state
      // or enqueue a late transcript.
      if (listenGen !== this.listenGeneration) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.clearVad();
      stream.getTracks().forEach((track) => track.stop());
      if (this.stream === stream) this.stream = null;
      this.setListening(false);
      this.transcription?.abort();
      if (!heardReply) {
        this.transcriptHandlers.forEach(handler => handler("", { final: true }));
        return;
      }
      const blob = snapshot();
      if (blob.size < MIN_AUDIO_BYTES) {
        this.errorHandlers.forEach((handler) => handler("Говорите чуть дольше — запись слишком короткая."));
        this.transcriptHandlers.forEach((handler) => handler("", { final: true }));
        return;
      }
      void this.transcribe(blob, listenGen, true);
    };
    const reportRecorderError = () => {
      if (listenGen !== this.listenGeneration) return;
      this.dispose();
      this.transcriptHandlers.forEach(handler => handler("", { final: true }));
      this.errorHandlers.forEach(handler => handler("Не удалось записать звук. Включите микрофон ещё раз."));
    };
    recorder.onerror = reportRecorderError;
    try {
      if (!duringReply) recorder.start(RECORDER_TIMESLICE_MS);
      if (!manual) this.startVad(stream, listenGen, () => {
        heardReply = true;
        try {
          if (recorder.state === "inactive") recorder.start(RECORDER_TIMESLICE_MS);
        } catch {
          reportRecorderError();
        }
      }, duringReply);
      this.setListening(true);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
  stop() {
    this.clearVad();
    if (this.recorder?.state === "inactive") {
      this.stream?.getTracks().forEach(track => track.stop());
      this.stream = null;
    }
    if (this.recorder?.state === "recording") this.recorder.stop();
    this.recorder = null;
    if (this.listening) this.setListening(false);
  }
  cancelListening() {
    this.listenGeneration += 1;
    this.transcription?.abort();
    this.transcription = null;
    this.stop();
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
  }

  dispose() {
    this.cancelListening();
    this.interrupt();
  }
  private async transcribe(audio: Blob, listenGen: number, final: boolean) {
    const controller = new AbortController();
    this.transcription = controller;
    const isCurrent = () => !controller.signal.aborted && listenGen === this.listenGeneration;
    try {
      const text = normalizeTranscript(await transcribeAudio(audio, this.token, controller.signal, final));
      if (!isCurrent()) return;
      if (!text) {
        if (final) {
          this.errorHandlers.forEach((handler) => handler("Не удалось разобрать речь. Попробуйте ещё раз."));
          this.transcriptHandlers.forEach((handler) => handler("", { final: true }));
        }
        return;
      }
      this.transcriptHandlers.forEach((handler) => handler(text, { final }));
    } catch {
      // Some browsers only produce decodable audio after stopping the recorder.
      if (final && isCurrent()) {
        this.transcriptHandlers.forEach((handler) => handler("", { final: true }));
        this.errorHandlers.forEach((handler) => handler("Не удалось распознать запись. Напишите запрос в чате или попробуйте микрофон ещё раз."));
      }
    } finally {
      if (this.transcription === controller) this.transcription = null;
    }
  }
  async speak(text: string, speaker: VoiceSpeaker, onCaption?: (text: string) => void) {
    if (!text.trim() || this.listening) return;
    this.interrupt();
    const controller = new AbortController();
    const { signal } = controller;
    this.speech = controller;
    this.setSpeaking(true);

    try {
      let remaining = text.trim();
      while (remaining && !signal.aborted) {
        const limit = 400;
        const boundary = remaining.length > limit ? remaining.slice(0, limit + 1).search(/\s+\S*$/u) : -1;
        const end = boundary > 0 ? boundary : Math.min(limit, remaining.length);
        const chunk = remaining.slice(0, end);
        remaining = remaining.slice(end).trimStart();
        const { audio, caption } = await fetchSpeechAudio(this.token, JSON.stringify({ text: chunk, speaker }), signal);
        if (signal.aborted) return;
        if (caption && onCaption) onCaption(new TextDecoder().decode(Uint8Array.from(atob(caption), ch => ch.charCodeAt(0))));
        await this.playSpeech(audio, signal);
      }
    } catch {
      if (!signal.aborted) this.errorHandlers.forEach((handler) => handler("Не удалось озвучить ответ. Его можно прочитать в чате."));
    } finally {
      if (this.speech === controller) {
        this.speech = null;
        this.setSpeaking(false);
      }
    }
  }

  private async playSpeech(blob: Blob, signal: AbortSignal) {
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    try {
      await new Promise<void>((resolve, reject) => {
        const finish = (error?: unknown) => {
          signal.removeEventListener("abort", stop);
          audio.onended = null;
          audio.onerror = null;
          if (error) reject(error);
          else resolve();
        };
        const stop = () => {
          audio.pause();
          finish();
        };
        signal.addEventListener("abort", stop, { once: true });
        audio.onended = () => finish();
        audio.onerror = () => finish(new Error("Audio playback failed"));
        void audio.play().catch(finish);
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  interrupt() {
    this.speech?.abort();
    this.speech = null;
    this.setSpeaking(false);
  }
}
