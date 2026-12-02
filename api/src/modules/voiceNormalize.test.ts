import assert from 'node:assert/strict';
import test from 'node:test';
import { correctVoiceTranscript, normalizeVoiceTranscript } from './voiceNormalize.js';
import { detectIntent, extractPaymentParams } from '../ai/nlu.js';

test('rewrites stretched О-о-о into ООО and drops trailing bangs on Альфа', () => {
  assert.equal(normalizeVoiceTranscript('О-о-о, Альфа!'), 'ООО, Альфа');
  assert.equal(normalizeVoiceTranscript('о о о Альфа'), 'ООО Альфа');
  assert.equal(normalizeVoiceTranscript('Переведи ООО Альфа 2000 BYN'), 'Переведи ООО Альфа 2000 BYN');
  assert.equal(normalizeVoiceTranscript('  Покажи баланс  '), 'Покажи баланс');
});

test('recovers the spoken five-hundred-ruble draft request', () => {
  const text = normalizeVoiceTranscript('Приведи пятихатку ООО «Айфа».');
  assert.equal(text, 'Переведи пятихатку ООО «Альфа».');
  assert.equal(detectIntent(text), 'create_payment');
  const payment = extractPaymentParams(text);
  assert.equal(payment.amount, 500);
  assert.match(payment.recipientHint ?? '', /Альфа/u);
  assert.equal(normalizeVoiceTranscript('Приведи пример для ООО Астра.'), 'Приведи пример для ООО Астра.');
});

test('fixes the calendar phrase locally even if DeepSeek is unavailable', async () => {
  const text = normalizeVoiceTranscript('Что такое календарь, Кэша?');
  assert.equal(text, 'Что такое календарь кэша?');
  assert.equal(await correctVoiceTranscript(text, 'key', async () => new Response(null, { status: 503 })), text);
});

test('preserves the month and allows glossary questions about payments', async () => {
  const mock = (text: string) => async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ text }) } }],
  });
  assert.equal(await correctVoiceTranscript('Прогноз до 5 марта', 'key', mock('Прогноз до 5 мая')), 'Прогноз до 5 марта');
  assert.equal(await correctVoiceTranscript('Прогноз до конца марта', 'key', mock('Прогноз с начала марта')), 'Прогноз до конца марта');
  assert.equal(await correctVoiceTranscript('Расходы Альфы за год', 'key', mock('Расходы Беты за год')), 'Расходы Альфы за год');
  assert.equal(await correctVoiceTranscript('Что такое платёжный калиндарь?', 'key', mock('Что такое платёжный календарь?')), 'Что такое платёжный календарь?');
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

test('normalizes Whisper BYN slang and Latin counterparty slips', () => {
  assert.equal(normalizeVoiceTranscript('Переведи один кабун OOO Astro.'), 'Переведи 1000 BYN ООО Астра.');
  assert.equal(normalizeVoiceTranscript('Переведи один K-Boon OOO Astro.'), 'Переведи 1000 BYN ООО Астра.');
  assert.equal(normalizeVoiceTranscript('Переведи один ка-бун-ООО-а-льфа.'), 'Переведи 1000 BYN ООО Альфа.');
  assert.equal(normalizeVoiceTranscript('Переведи 2 к бун OOO Alpha'), 'Переведи 2000 BYN ООО Альфа');
});
