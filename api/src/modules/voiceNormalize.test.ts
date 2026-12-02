import assert from 'node:assert/strict';
import test from 'node:test';
import { correctVoiceTranscript, normalizeVoiceTranscript } from './voiceNormalize.js';

test('rewrites stretched О-о-о into ООО and drops trailing bangs on Альфа', () => {
  assert.equal(normalizeVoiceTranscript('О-о-о, Альфа!'), 'ООО, Альфа');
  assert.equal(normalizeVoiceTranscript('о о о Альфа'), 'ООО Альфа');
  assert.equal(normalizeVoiceTranscript('Переведи ООО Альфа 2000 BYN'), 'Переведи ООО Альфа 2000 BYN');
  assert.equal(normalizeVoiceTranscript('  Покажи баланс  '), 'Покажи баланс');
});

test('fixes the calendar phrase locally even if DeepSeek is unavailable', async () => {
  const text = normalizeVoiceTranscript('Что такое календарь, Кэша?');
  assert.equal(text, 'Что такое календарь кэша?');
  assert.equal(await correctVoiceTranscript(text, 'key', async () => new Response(null, { status: 503 })), text);
});

test('accepts a transcript correction and rejects changed figures or negation', async () => {
  const mock = (text: string) => async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ text }) } }],
  });
  const text = 'Не меняй прогнос на 90 дней с расходом 4000 BYN.';
  const corrected = text.replace('прогнос', 'прогноз');
  assert.equal(await correctVoiceTranscript(text, 'key', mock(corrected)), corrected);
  assert.equal(await correctVoiceTranscript(text, 'key', mock(corrected.replace('4000', '3000'))), text);
  assert.equal(await correctVoiceTranscript(text, 'key', mock(corrected.replace('Не ', ''))), text);
  const payment = 'Переведи 4000 BYN Альфе';
  assert.equal(await correctVoiceTranscript(payment, 'key', async () => { assert.fail('Unexpected provider call'); }), payment);
});
