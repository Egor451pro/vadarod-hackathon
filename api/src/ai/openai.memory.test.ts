import assert from 'node:assert/strict';
import test from 'node:test';
import { OpenAiCompatibleProvider } from './openai.js';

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
