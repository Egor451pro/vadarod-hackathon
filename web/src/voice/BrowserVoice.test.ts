import assert from 'node:assert/strict';
import test from 'node:test';
import { BrowserVoice } from './BrowserVoice.js';

test('previews cumulative audio and only finalizes the completed recording', async (t) => {
  function mockGlobal(name: string, value: unknown) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : Reflect.deleteProperty(globalThis, name));
  }
  let recorder: Recorder;
  class Recorder {
    state = 'inactive';
    mimeType = 'audio/webm';
    ondataavailable?: (event: { data: Blob }) => void;
    onstop?: () => void;
    constructor() { recorder = this; }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.chunk('last');
      this.onstop?.();
    }
    chunk(value: string) { this.ondataavailable?.({ data: new Blob([value]) }); }
  }
  mockGlobal('MediaRecorder', Recorder);
  mockGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } });
  mockGlobal('AudioContext', class {
    createMediaStreamSource() { return { connect() {} }; }
    createAnalyser() { return { fftSize: 0, getByteTimeDomainData() {} }; }
    async close() {}
  });

  const requested: Promise<string>[] = [];
  const responses: ((value: Response) => void)[] = [];
  t.mock.method(globalThis, 'fetch', (_url: string, options: RequestInit) => {
    requested.push((options.body as Blob).text());
    return new Promise<Response>((resolve) => responses.push(resolve));
  });
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  const voice = new BrowserVoice('token');
  t.after(() => voice.dispose());
  const transcripts: [string, boolean | undefined][] = [];
  voice.onTranscript((text, meta) => transcripts.push([text, meta?.final]));

  await voice.startListening();
  recorder!.chunk('first-');
  assert.equal(requested.length, 0, 'wait for enough audio before requesting a preview');
  const audio = 'audio-'.repeat(500);
  const firstPreview = `first-${audio}`;
  recorder!.chunk(audio);
  assert.deepEqual(await Promise.all(requested), [firstPreview]);
  responses[0]!(Response.json({ text: 'preview' }));
  await flush();
  assert.deepEqual(transcripts, [['preview', false]]);

  recorder!.chunk('second-');
  recorder!.chunk('third-');
  assert.equal(requested.length, 2, 'at most one partial request in flight');
  voice.stop();
  assert.deepEqual(await Promise.all(requested), [firstPreview, `${firstPreview}second-`, `${firstPreview}second-third-last`]);

  responses[2]!(Response.json({ text: 'final' }));
  responses[1]!(Response.json({ text: 'stale' }));
  await flush();
  assert.deepEqual(transcripts, [['preview', false], ['final', true]]);
});
