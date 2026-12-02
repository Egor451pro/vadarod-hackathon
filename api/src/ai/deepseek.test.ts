import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyIntent, DeepSeekAiProvider } from './deepseek.js';
import { DemoAiProvider } from './demo.js';

test('runs explicit search and payment requests through server validation with DeepSeek enabled', async t => {
  const provider = new DeepSeekAiProvider('test');
  const bank = t.mock.method(DemoAiProvider.prototype, 'respond', async () => ({ text: 'Обработано сервером', blocks: [] }));
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{ message: { content: '{"text":"Черновик открыт."}' } }],
  }));
  const ctx = { clientId: 1, sessionId: 'test', history: [] };
  await provider.respond(ctx, 'Переведи минус 500');
  await provider.respond(ctx, 'Найди операции за февраль 2001');
  await provider.respond(ctx, 'Почему ты так решил?');
  assert.deepEqual(bank.mock.calls.map(call => call.arguments[2]), ['create_payment', 'search_ops', 'explain']);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('rejects unsolicited draft tools and unverified payment status claims', async t => {
  const provider = new DeepSeekAiProvider('test');
  const bank = t.mock.method(DemoAiProvider.prototype, 'respond', async () => ({ text: 'Черновик', blocks: [] }));
  const replies = [
    { tool_calls: [{ function: { name: 'show_view', arguments: '{"view":"create_payment"}' } }] },
    { content: '{"text":"Я открыл черновик платежа."}' },
    { content: '{"text":"Платёж успешно отправлен."}' },
  ];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ message: replies.shift() }] }));
  const ctx = { clientId: 1, sessionId: 'test', history: [] };
  for (let i = 0; i < 3; i++) {
    const reply = await provider.respond(ctx, 'Помоги разобраться с переводами');
    assert.equal(reply.intent, 'clarify');
    assert.deepEqual(reply.blocks, []);
  }
  assert.equal(bank.mock.callCount(), 0);
});

test('routes an explicit recurring-expense forecast to the bank calculator', async t => {
  const provider = new DeepSeekAiProvider('test');
  const calculate = t.mock.method(DemoAiProvider.prototype, 'respond', async () => ({ text: 'Прогноз', blocks: [], intent: 'forecast' }));
  const reply = await provider.respond({ clientId: 1, sessionId: 'test', history: [] }, 'Прогноз на 90 дней, если каждый месяц плачу 4000');
  assert.equal(reply.intent, 'forecast');
  assert.equal(calculate.mock.calls[0]?.arguments[2], 'forecast');
});

test('accepts a plain-text answer in tool mode', async t => {
  const provider = new DeepSeekAiProvider('test');
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{ message: { content: 'Календарь кэша показывает движение денег.' } }],
  }));
  const reply = await provider.respond({ clientId: 1, sessionId: 'test', history: [] }, 'Зачем нужен календарь кэша?');
  assert.equal(reply.text, 'Календарь кэша показывает движение денег.');
  assert.deepEqual(reply.blocks, []);
});

test('calendar definition stays conversational and a model tool call opens the calendar', async t => {
  const provider = new DeepSeekAiProvider('test');
  const ctx = { clientId: 1, sessionId: 'test', history: [] };
  const render = t.mock.method(DemoAiProvider.prototype, 'respond', async () => ({ text: 'Календарь', blocks: [], intent: 'cashflow' }));
  const responses = [
    { content: JSON.stringify({ text: 'Это календарь поступлений и расходов.' }) },
    { tool_calls: [{ function: { name: 'show_view', arguments: JSON.stringify({ view: 'cashflow' }) } }] },
  ];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (responses.length === 2) {
      assert.equal(body.tools, undefined);
      assert.equal(body.response_format.type, 'json_object');
    } else {
      assert.equal(body.tools[0].function.name, 'show_view');
    }
    return Response.json({ choices: [{ message: responses.shift() }] });
  });
  const definition = await provider.respond(ctx, 'Что такое календарь кэша?');
  assert.equal(definition.text, 'Это календарь поступлений и расходов.');
  assert.equal(render.mock.callCount(), 0);
  await provider.respond(ctx, 'Покажи мой календарь');
  assert.equal(render.mock.calls[0]?.arguments[2], 'cashflow');
});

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

test('classifyIntent sends only current utterance — no banking history IBAN', async () => {
  const history = [
    { role: 'assistant' as const, text: 'Остаток 900.00 BYN на BY02BPSB30121962750139330000' },
    { role: 'user' as const, text: 'Повтори' },
  ];
  const mockFetch: typeof fetch = async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    const joined = JSON.stringify(body.messages);
    assert.equal(body.messages.filter((m: { role: string }) => m.role === 'user').length, 1);
    assert.equal(body.messages.at(-1)?.content, 'Повтори последний платёж');
    assert.doesNotMatch(joined, /BY02BPSB|900\.00/);
    return new Response(JSON.stringify({
      choices: [{ message: { content: '{"intent":"repeat_payment"}' } }],
    }), { status: 200 });
  };
  assert.equal(
    await classifyIntent('test-key', 'Повтори последний платёж', history, mockFetch),
    'repeat_payment',
  );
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
