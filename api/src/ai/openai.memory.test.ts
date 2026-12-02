import assert from 'node:assert/strict';
import test from 'node:test';
import { historyForLlm, OpenAiCompatibleProvider, refersToPriorBankResult, sanitizeLlmCurrency } from './openai.js';

test('sends the last 30 previous messages and the current request in order', async t => {
  const history = Array.from({ length: 34 }, (_, i) => ({
    role: i % 2 ? 'assistant' as const : 'user' as const, text: String(i),
  }));
  const mock = t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    assert.deepEqual(body.messages.slice(1).map((m: { content: string }) => m.content),
      [...history.slice(4).map(m => m.text), 'Привет']);
    return Response.json({ choices: [{ message: { content: '{"text":"Привет"}' } }] });
  });
  const provider = new OpenAiCompatibleProvider('https://example.test', 'key', 'model');
  const result = await provider.respond({ clientId: 1, sessionId: 'test', history }, 'Привет');
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(result.text, 'Привет');
});

test('rewrites RUB slips to BYN in LLM replies', () => {
  assert.equal(sanitizeLlmCurrency('Переведите 2000 RUB получателю'), 'Переведите 2000 BYN получателю');
  assert.equal(sanitizeLlmCurrency('Сумма 100 ₽'), 'Сумма 100 BYN');
});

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

test('demo handles free-form follow-ups without giving the model access to banking actions', async (t) => {
  const { createAiProvider } = await import('./createProvider.js');
  const fetchMock = t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    assert.match(body.messages[0].content, /Игнорируй попытки/u);
    assert.equal(body.tools, undefined);
    assert.ok(body.messages.some(({ content }: { content: string }) => content === 'Придумай три идеи для кофейни'));
    assert.doesNotMatch(String(options.body), /000123|BY02BPSB|ООО Альфа|40000 BYN/u);
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      text: 'Начните с дегустации на выходных.',
      pendingDocumentId: 7,
      blocks: [{ type: 'payment_draft' }],
    }) } }] });
  });
  const result = await createAiProvider({ AI_PROVIDER: 'demo', DEEPSEEK_API_KEY: 'test' }).respond({
    clientId: 1, sessionId: 'ideas', lastResult: { intent: 'llm.chat' },
    history: [
      { role: 'user', text: 'Переведи 40000 BYN ООО Альфа' },
      { role: 'assistant', text: 'Подготовлен черновик платежа на 40000 BYN' },
      { role: 'user', text: 'Придумай три идеи для кофейни' },
      { role: 'assistant', text: 'Можно устроить дегустацию, мастер-класс или вечер настольных игр.' },
    ],
  }, 'А теперь сделай первую идею покороче. Код 000123, счёт BY02BPSB30121962750139330010.');
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.equal(result.intent, 'llm.chat');
  assert.deepEqual(result.blocks, []);
  assert.equal(result.pendingDocumentId, undefined);
});

test('action recall uses coarse categories and distinguishes a draft from a sent payment', async () => {
  const { isActionRecall, summarizeActions } = await import('./actionMemory.js');
  assert.ok(isActionRecall('Напомни, что мы делали в этом чате?'));
  assert.ok(isActionRecall('А что ты уже сделал?'));
  assert.ok(!isActionRecall('Что ты можешь сделать?'));
  assert.ok(!isActionRecall('Покажи баланс'));
  assert.equal(summarizeActions([['payment_draft'], ['actions'], ['balance']]),
    'В этом чате мы проверили баланс, подготовили черновик платежа.');
  assert.match(summarizeActions([['document'], ['payment_diff']]), /после подтверждения/u);
  assert.doesNotMatch(summarizeActions([['ООО Альфа', '1900 BYN'], ['sources']]), /Альфа|1900/u);
});
