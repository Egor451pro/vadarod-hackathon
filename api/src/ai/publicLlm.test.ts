import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertPublicLlmAllowed,
  isLocalLlmHost,
  ModelBlockedError,
  setAllowPublicLlm,
} from './publicLlm.js';

test('local hosts are always allowed', () => {
  assert.equal(isLocalLlmHost('http://127.0.0.1:11434'), true);
  assert.equal(isLocalLlmHost('http://localhost:8080'), true);
  assert.doesNotThrow(() => assertPublicLlmAllowed({ baseUrl: 'http://127.0.0.1:11434', allowPublic: false }));
});

test('public hosts blocked without allow_public', () => {
  setAllowPublicLlm(false);
  assert.throws(
    () => assertPublicLlmAllowed({ baseUrl: 'https://api.deepseek.com', allowPublic: false }),
    ModelBlockedError,
  );
  assert.doesNotThrow(() => assertPublicLlmAllowed({ baseUrl: 'https://api.deepseek.com', allowPublic: true }));
  setAllowPublicLlm(true);
  assert.doesNotThrow(() => assertPublicLlmAllowed({ baseUrl: 'https://api.openai.com', allowPublic: false }));
  setAllowPublicLlm(false);
});
