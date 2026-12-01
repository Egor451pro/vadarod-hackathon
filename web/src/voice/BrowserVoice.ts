export class BrowserVoice {
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private playback: HTMLAudioElement | null = null;
  private audioUrl: string | null = null;
  private generation = 0;
  private speaking = false;
  private transcriptHandlers = new Set<(text: string, meta?: { final?: boolean }) => void>();
  private errorHandlers = new Set<(message: string) => void>();
  private speakingHandlers = new Set<(speaking: boolean) => void>();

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
  private setSpeaking(next: boolean) {
    if (this.speaking === next) return;
    this.speaking = next;
    for (const handler of this.speakingHandlers) handler(next);
  }
  async startListening() {
    // Barge-in path: interrupt() stops TTS before a new recording starts.
    this.interrupt();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.stream = stream;
    const recorder = new MediaRecorder(stream);
    this.recorder = recorder;
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      if (this.stream === stream) this.stream = null;
      if (chunks.length) void this.transcribe(new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }));
    };
    recorder.start();
  }
  stop() {
    if (this.recorder?.state === 'recording') this.recorder.stop();
    this.recorder = null;
  }
  dispose() {
    if (this.recorder) this.recorder.onstop = null;
    this.stop();
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.interrupt();
  }
  private async transcribe(audio: Blob) {
    try {
      const response = await fetch('/voice/transcribe', {
        method: 'POST', headers: { authorization: `Bearer ${this.token}`, 'content-type': audio.type }, body: audio,
      });
      if (!response.ok) throw new Error();
      const data: { text: string } = await response.json();
      this.transcriptHandlers.forEach((handler) => handler(data.text, { final: true }));
    } catch {
      this.errorHandlers.forEach((handler) => handler('Не удалось распознать запись. Попробуйте ещё раз.'));
    }
  }
  async speak(text: string) {
    if (!text.trim()) return;
    const generation = ++this.generation;
    try {
      const response = await fetch('/voice/tts', {
        method: 'POST', headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ text: text.slice(0, 500) }),
      });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      if (generation !== this.generation) return;
      this.playback?.pause();
      if (this.audioUrl) URL.revokeObjectURL(this.audioUrl);
      this.audioUrl = URL.createObjectURL(blob);
      const audio = new Audio(this.audioUrl);
      this.playback = audio;
      const clear = () => {
        if (generation !== this.generation) return;
        this.setSpeaking(false);
      };
      audio.onended = clear;
      audio.onerror = clear;
      this.setSpeaking(true);
      await audio.play();
    } catch {
      if (generation === this.generation) {
        this.setSpeaking(false);
        this.errorHandlers.forEach((handler) => handler('Не удалось озвучить ответ.'));
      }
    }
  }
  interrupt() {
    this.generation++;
    this.playback?.pause();
    this.playback = null;
    if (this.audioUrl) URL.revokeObjectURL(this.audioUrl);
    this.audioUrl = null;
    this.setSpeaking(false);
  }
}
