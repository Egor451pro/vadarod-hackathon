import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeVoiceTranscript } from './voiceNormalize.js';

test('rewrites stretched О-о-о into ООО and drops trailing bangs on Альфа', () => {
  assert.equal(normalizeVoiceTranscript('О-о-о, Альфа!'), 'ООО, Альфа');
  assert.equal(normalizeVoiceTranscript('о о о Альфа'), 'ООО Альфа');
  assert.equal(normalizeVoiceTranscript('Переведи ООО Альфа 2000 BYN'), 'Переведи ООО Альфа 2000 BYN');
  assert.equal(normalizeVoiceTranscript('  Покажи баланс  '), 'Покажи баланс');
});
