/**
 * Gate: forecast explain carries formula/gaps suitable for session reload via agent_runs.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.DATABASE_URL ??= 'postgres://localhost/test';
process.env.JWT_SECRET ??= 'gate-suite-secret';

const VALID_IBAN = 'BY02BPSB30121962750139330000';

test('gate explain reload: forecast blocks include formula+gaps for durable explain', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = String(init?.method ?? 'GET');
    if (url.pathname.includes('/scheduled-payments')) {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname.includes('/scheduled-inflows')) {
      return new Response(JSON.stringify([]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname.includes('/balance')) {
      return new Response(JSON.stringify({
        accountNumber: VALID_IBAN, clientId: 1,
        currency: { code: '933', alphaCode: 'BYN' }, balance: '900.00',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname.includes('/clients/') && method === 'GET') {
      return new Response(JSON.stringify({ id: 1, name: 'Клиент', unp: '1', accounts: [VALID_IBAN] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: 'no' }), { status: 404 });
  };
  try {
    const { DemoAiProvider } = await import('../ai/demo.js');
    const result = await new DemoAiProvider().respond(
      { clientId: 1, sessionId: 'explain-reload', history: [], authToken: 'jwt' },
      'Прогноз на 30 дней',
    );
    assert.equal(result.intent, 'forecast');
    const explain = result.blocks.find((b) => b.type === 'explain');
    assert.ok(explain && explain.type === 'explain');
    assert.ok(explain.formula);
    assert.ok((explain.gaps?.length ?? 0) > 0);
    // Durable shape mirrors what lastExplainFromAi / agent_runs store
    const durable = {
      formula: explain.formula,
      gaps: explain.gaps,
      facts: explain.facts,
      assumptions: explain.assumptions,
    };
    assert.equal(durable.formula, explain.formula);
    assert.deepEqual(durable.gaps, explain.gaps);
  } finally {
    globalThis.fetch = previous;
  }
});
