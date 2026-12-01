import assert from 'node:assert/strict';
import test from 'node:test';
import { DemoAiProvider } from './demo.js';
import { formatMinskDateTime } from './dates.js';
import { isKnowledgeQuestion } from './knowledge.js';
import { OpenAiCompatibleProvider } from './openai.js';

const ctx = { clientId: 1, sessionId: 'demo', history: [] };

test('formats snapshot dates in Minsk, including rollover after midnight', () => {
  const value = new Date('2026-12-01T22:06:48.966Z');
  assert.equal(formatMinskDateTime(value), '2 декабря 2026 года в 01:06 по Минску');
});

test('answers supported legal and banking questions in demo and remembers the topic', async () => {
  const provider = new DemoAiProvider();
  const question = 'Как подключить электронную подпись в СберБизнесе?';
  const reply = await provider.respond(ctx, question);
  assert.match(reply.text, /ГосСУОК/);
  const followup = await provider.respond({
    ...ctx,
    history: [{ role: 'user', text: question }, { role: 'assistant', text: reply.text }],
  }, 'А где взять документы?');
  assert.ok(followup.blocks.some((block) => block.type === 'sources' && block.items.some(({ url }) => url.startsWith('https://sber.by/'))));
  assert.equal(isKnowledgeQuestion('Найди платежи в налоговую'), false);
  assert.equal(isKnowledgeQuestion('Подготовь платёжное поручение на 500 BYN'), false);
});

test('passes official material and conversational history to a configured model and takes sources only from the server', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    assert.match(body.messages[0].content, /Справочные материалы.*ГосСУОК/s);
    assert.ok(body.messages.some(({ content }: { content: string }) => content === 'Как подключить ЭЦП?'));
    assert.ok(!body.messages.some(({ content }: { content: string }) => content.includes('12345 BYN')));
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      text: 'Уточните, какой способ подписи подходит вашей организации.',
      blocks: [{ type: 'payment_draft', documentId: 3 }],
    }) } }] });
  });
  const reply = await new OpenAiCompatibleProvider('https://example.test', 'fake', 'model').respond({
    ...ctx,
    history: [
      { role: 'user', text: 'Покажи баланс' },
      { role: 'assistant', text: 'Остаток 12345 BYN' },
      { role: 'user', text: 'Как подключить ЭЦП?' },
    ],
  }, 'А где взять документы?');
  assert.match(reply.text, /способ подписи/);
  assert.deepEqual(reply.blocks.map(({ type }) => type), ['sources']);
  assert.equal(reply.pendingDocumentId, undefined);
});

test('demo sends only the public legal topic and excerpts to DeepSeek', async (t) => {
  const { createAiProvider } = await import('./createProvider.js');
  const currentQuestion = 'Что такое трудовой договор для ИП Васин, счёт BY02BPSB30121962750139330010?';
  const fetchMock = t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    assert.equal(body.messages.length, 2);
    assert.match(body.messages[0].content, /Трудовой кодекс/u);
    assert.match(body.messages[1].content, /трудовые договоры/u);
    assert.doesNotMatch(String(options.body), /Васин|BY02BPSB|Секретное поручение/u);
    return Response.json({ choices: [{ message: { content: '{"text":"Трудовой договор устанавливает условия работы."}' } }] });
  });
  const reply = await createAiProvider({ AI_PROVIDER: 'demo', DEEPSEEK_API_KEY: 'test' }).respond({
    ...ctx,
    history: [{ role: 'user', text: 'Секретное поручение' }],
  }, currentQuestion);
  assert.equal(fetchMock.mock.callCount(), 1);
  assert.match(reply.text, /устанавливает условия работы/u);
  assert.ok(reply.blocks.some(block => block.type === 'sources'));
});
