import assert from 'node:assert/strict';
import test from 'node:test';
import { historyForLlm, OpenAiCompatibleProvider, refersToPriorBankResult } from './openai.js';

test('routes «а теперь» after balance to bank clarify instead of an empty-history LLM ask', async (t) => {
  let llmCalls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    llmCalls += 1;
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ text: 'Уточните юрисдикцию и обстоятельства.' }) } }],
    }), { status: 200 });
  });

  const provider = new OpenAiCompatibleProvider('https://llm.example', 'key', 'test-model');
  const history = [
    { role: 'user' as const, text: 'сколько у меня денег' },
    { role: 'assistant' as const, text: 'Последний известный остаток — 44780,00 BYN.' },
  ];
  const reply = await provider.respond(
    { clientId: 1, sessionId: 'mem', history },
    'а теперь',
  );

  assert.equal(llmCalls, 0);
  assert.equal(reply.intent, 'clarify');
  assert.match(reply.text, /После баланса/u);
  assert.doesNotMatch(reply.text, /юрисдикц/iu);
});

test('does not feed [сумма]/[реквизит] placeholders into LLM history', () => {
  const history = historyForLlm([
    { role: 'user', text: 'сколько у меня денег' },
    {
      role: 'assistant',
      text: 'Последний известный остаток по счетам — 44780,00 BYN. Данные на 1 декабря 2026 года.',
    },
  ]);
  assert.deepEqual(history, [
    { role: 'user', content: 'сколько у меня денег' },
    { role: 'assistant', content: 'Ассистент показал банковские данные в интерфейсе.' },
  ]);
  assert.ok(!JSON.stringify(history).includes('[сумма]'));
  assert.ok(!JSON.stringify(history).includes('[реквизит]'));
});

test('recalls prior balance via bank path without placeholder echo', async (t) => {
  let llmCalls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    llmCalls += 1;
    return new Response(JSON.stringify({
      choices: [{
        message: {
          content: JSON.stringify({
            text: 'В предыдущем действии я показал остаток — [сумма] на 1 декабря [реквизит] года.',
          }),
        },
      }],
    }), { status: 200 });
  });

  assert.equal(refersToPriorBankResult('что ты показал в предыдущем действии?'), true);

  const provider = new OpenAiCompatibleProvider('https://llm.example', 'key', 'test-model');
  const history = [
    { role: 'user' as const, text: 'сколько у меня денег' },
    { role: 'assistant' as const, text: 'Последний известный остаток — 44780,00 BYN. Данные на 1 декабря 2026.' },
  ];
  const reply = await provider.respond(
    { clientId: 1, sessionId: 'mem', history },
    'что ты показал в предыдущем действии?',
  );

  assert.equal(llmCalls, 0);
  assert.notEqual(reply.intent, 'llm.chat');
  assert.notEqual(reply.intent, 'knowledge');
  assert.doesNotMatch(reply.text, /\[сумма\]|\[реквизит\]/u);
});
