import assert from 'node:assert/strict';
import test from 'node:test';
import { BrowserVoice } from './BrowserVoice.js';

test('reads long replies from beginning to end in order', async (t) => {
  const originalAudio = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
  Object.defineProperty(globalThis, 'Audio', {
    configurable: true,
    value: class {
      onended: (() => void) | null = null;
      async play() { this.onended?.(); }
    },
  });
  t.after(() => originalAudio
    ? Object.defineProperty(globalThis, 'Audio', originalAudio)
    : Reflect.deleteProperty(globalThis, 'Audio'));
  const chunks: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const { text } = JSON.parse(String(options.body)) as { text: string };
    chunks.push(text);
    return new Response('synthetic audio');
  });
  const reply = 'Первый абзац. '.repeat(40) + 'Последнее предложение.';
  await new BrowserVoice('token').speak(reply, 'xenia');
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every(chunk => chunk.length <= 400));
  assert.equal(chunks.join(' '), reply);
});

test('previews cumulative audio and only finalizes the completed recording', async (t) => {
  function mockGlobal(name: string, value: unknown) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => previous ? Object.defineProperty(globalThis, name, previous) : Reflect.deleteProperty(globalThis, name));
  }
  let recorder: Recorder;
  let stoppedTracks = 0;
  let recorderUnavailable = false;
  let level = 128;
  let tick = () => {};
  let now = 100;
  mockGlobal('performance', { now: () => now });
  mockGlobal('setInterval', (callback: () => void) => { tick = callback; return 1; });
  class Recorder {
    state = 'inactive';
    mimeType = 'audio/webm';
    ondataavailable?: (event: { data: Blob }) => void;
    onstop?: () => void;
    constructor() {
      if (recorderUnavailable) throw new Error('Recorder unavailable');
      recorder = this;
    }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.chunk('last');
      this.onstop?.();
    }
    chunk(value: string) { this.ondataavailable?.({ data: new Blob([value]) }); }
  }
  mockGlobal('MediaRecorder', Recorder);
  mockGlobal('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() { stoppedTracks++; } }] }) } });
  mockGlobal('AudioContext', class {
    createMediaStreamSource() { return { connect() {} }; }
    createAnalyser() { return { fftSize: 0, getByteTimeDomainData(data: Uint8Array) { data.fill(level); } }; }
    async close() {}
  });

  const requested: Promise<string>[] = [];
  const paths: string[] = [];
  const responses: ((value: Response) => void)[] = [];
  let paused = false;
  mockGlobal('Audio', class {
    async play() {}
    pause() { paused = true; }
  });
  t.mock.method(globalThis, 'fetch', (url: string, options: RequestInit) => {
    if (url === '/voice/tts') return Promise.resolve(new Response('synthetic audio'));
    paths.push(url);
    requested.push((options.body as Blob).text());
    return new Promise<Response>((resolve) => responses.push(resolve));
  });
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  const voice = new BrowserVoice('token');
  t.after(() => voice.dispose());
  const transcripts: [string, boolean | undefined][] = [];
  voice.onTranscript((text, meta) => transcripts.push([text, meta?.final]));

  await voice.startListening();
  level = 160;
  tick();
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
  assert.deepEqual(paths, ['/voice/transcribe', '/voice/transcribe', '/voice/transcribe?final=true']);

  await voice.startListening(true);
  level = 128;
  now += 20_000;
  tick();
  assert.equal(voice.microphoneStream !== null, true);
  assert.equal(recorder!.state, 'inactive', 'silence after the reply is not recorded');
  level = 160;
  tick();
  assert.equal(recorder!.state, 'recording', 'next utterance starts without a click');
  recorder!.chunk(audio);
  now += 500;
  level = 128;
  tick();
  now += 1000;
  tick();
  assert.equal(recorder!.state, 'recording');
  now += 1800;
  tick();
  assert.equal(paths.at(-1), '/voice/transcribe?final=true');
  const beforeRetry = paths.length;
  responses.at(-1)!(new Response(null, { status: 502 }));
  await flush();
  assert.equal(paths.length, beforeRetry + 1, 'a transient gateway error retries the final recording');
  responses.at(-1)!(Response.json({ text: 'retry transcript' }));
  await flush();
  assert.deepEqual(transcripts.at(-1), ['retry transcript', true]);

  await voice.startListening();
  now += 14_500;
  level = 160;
  tick();
  now += 1000;
  tick();
  assert.equal(recorder!.state, 'recording', 'speech starting near the idle limit gets a full turn');

  voice.dispose();
  const playback = voice.speak('Ответ ассистента', 'xenia');
  await flush();
  await voice.startListening(true);
  level = 128;
  tick();
  assert.equal(recorder!.state, 'inactive', 'silence during playback is not sent to Whisper');
  level = 160;
  tick();
  now += 350;
  tick();
  await playback;
  assert.equal(paused, true, 'speaking over the assistant interrupts playback');
  assert.equal(recorder!.state, 'recording');

  await voice.startListening();
  level = 128;
  const requestsBeforeSilence = paths.length;
  recorder!.chunk(audio);
  now += 16_000;
  tick();
  assert.equal(paths.length, requestsBeforeSilence, 'silence is not sent to Whisper');

  await voice.startListening();
  recorder!.chunk(audio);
  voice.stop();
  assert.equal(paths.length, requestsBeforeSilence, 'manually stopping before speech does not submit silence');
  const stoppedBeforeFailure = stoppedTracks;
  recorderUnavailable = true;
  await assert.rejects(voice.startListening(), /Recorder unavailable/);
  assert.equal(stoppedTracks, stoppedBeforeFailure + 1);
  assert.equal(voice.microphoneStream, null);
  recorderUnavailable = false;
  await voice.startListening();
  assert.equal(recorder!.state, 'recording');

  const vadBeforeHold = tick;
  const finalsBeforeHold = paths.filter(path => path.endsWith('final=true')).length;
  await voice.startListening(false, true);
  assert.equal(tick, vadBeforeHold, 'hold mode does not start the silence timer');
  recorder!.chunk(audio);
  assert.equal(paths.filter(path => path.endsWith('final=true')).length, finalsBeforeHold);
  assert.equal(recorder!.state, 'recording');
  voice.stop();
  assert.equal(paths.filter(path => path.endsWith('final=true')).length, finalsBeforeHold + 1);
  responses.at(-1)!(Response.json({ text: 'held turn' }));
  await flush();
  assert.deepEqual(transcripts.at(-1), ['held turn', true]);

  await voice.startListening(false, true);
  recorder!.chunk(audio);
  voice.cancelListening();
  assert.equal(paths.filter(path => path.endsWith('final=true')).length, finalsBeforeHold + 1);
  assert.equal(voice.microphoneStream, null);
});
