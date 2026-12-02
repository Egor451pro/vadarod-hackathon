import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';

test('voice synthesis accepts a supported speaker and defaults to xenia', async (t) => {
  process.env.DATABASE_URL ??= 'postgres://localhost/test';
  process.env.JWT_SECRET ??= 'voice-test';
  process.env.VOICE_SERVICE_URL = 'http://voice.test';
  const { signToken } = await import('../auth/jwt.js');
  const { registerVoiceRoutes } = await import('./voice.js');
  const sent: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    sent.push(JSON.parse(String(options.body)));
    return new Response('RIFF');
  });
  const app = Fastify();
  t.after(() => app.close());
  await app.register(registerVoiceRoutes);
  const authorization = `Bearer ${await signToken(1)}`;
  for (const payload of [{ text: 'Тест', speaker: 'aidar' }, { text: 'Тест' }]) {
    const response = await app.inject({ method: 'POST', url: '/tts', headers: { authorization }, payload });
    assert.equal(response.statusCode, 200);
  }
  const invalid = await app.inject({
    method: 'POST', url: '/tts', headers: { authorization }, payload: { text: 'Тест', speaker: 'unknown' },
  });
  assert.equal(invalid.statusCode, 400);
  assert.deepEqual(sent, [{ text: 'Тест', speaker: 'aidar' }, { text: 'Тест', speaker: 'xenia' }]);
  await app.inject({ method: 'POST', url: '/tts', headers: { authorization }, payload: {
    text: 'Ивану Иванову, ООО Астра, УНП 123456789. Остаток: 1200 BYN.',
  } });
  assert.deepEqual(sent.at(-1), { speaker: 'xenia', text: 'Ивану Иванову, ООО Астра, УНП 123456789. Остаток: одна тысяча двести рублей.' });
});

test('preserves the full reply and expands currency only in place', async () => {
  const { prepareSpeechText } = await import('./spokenSummary.js');
  const reply = 'Могу показать прогноз, календарь кэша или помочь с черновиком письма.\nОбъясню каждый шаг.';
  assert.equal(prepareSpeechText(reply), reply);
  assert.equal(prepareSpeechText('24 декабря останется −1 231,02 BYN. Проверьте прогноз.'),
    '24 декабря останется минус одна тысяча двести тридцать один рубль две копейки. Проверьте прогноз.');
});
