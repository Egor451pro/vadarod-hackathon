import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyIntent } from './deepseek.js';

test('classifies a request using the DeepSeek response', async () => {
  const mockFetch: typeof fetch = async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.thinking.type, 'disabled');
    return new Response(JSON.stringify({
    choices: [{ message: { content: '{"intent":"repeat_payment"}' } }],
    }), { status: 200 });
  };
  assert.equal(await classifyIntent('test-key', 'Повтори платёж', [], mockFetch), 'repeat_payment');
});

test('rejects unknown intent and provider errors', async () => {
  const mockFetch: typeof fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: '{"intent":"sign"}' } }],
  }), { status: 200 });
  await assert.rejects(classifyIntent('test-key', 'Отправь платёж', [], mockFetch));
  await assert.rejects(classifyIntent('test-key', 'Баланс', [], async () => new Response('', { status: 503 })));
});

test('retries an empty model response', async () => {
  let calls = 0;
  const mockFetch: typeof fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: ++calls === 1 ? '' : '{"intent":"balance"}' } }],
  }), { status: 200 });
  assert.equal(await classifyIntent('test-key', 'Баланс', [], mockFetch), 'balance');
  assert.equal(calls, 2);
});
