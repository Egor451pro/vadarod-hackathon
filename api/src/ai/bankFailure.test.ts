import assert from 'node:assert/strict';
import test from 'node:test';
import { bankFailureIntroduction, createBankFailureWording } from './bankFailure.js';

test('DeepSeek selects approved wording from the failure stage and never sees diagnostics', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async (_url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    const { stage, options: phrases } = JSON.parse(body.messages[1].content);
    assert.equal(stage, 'draft');
    assert.equal(phrases.length, 2);
    assert.doesNotMatch(String(options.body), /500|UPSTREAM_ERROR|\/api\//u);
    return Response.json({ choices: [{ message: { content: '{"index":1}' } }] });
  });
  const result = await bankFailureIntroduction('draft', createBankFailureWording('https://example.test', 'fake'));
  assert.equal(request.mock.callCount(), 1);
  assert.match(result, /^Реквизиты готовы/u);
});

test('missing or unavailable wording service gives a plain-language fallback', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{ message: { content: 'HTTP 500' } }],
  }));
  const fallback = await bankFailureIntroduction('history');
  assert.equal(await bankFailureIntroduction('history', createBankFailureWording('https://example.test', 'fake')), fallback);
  assert.equal(await bankFailureIntroduction('history', async () => -1), fallback);
});
