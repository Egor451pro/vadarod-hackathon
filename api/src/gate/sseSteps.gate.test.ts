/**
 * Gate: live onBankCall emits HTTP step metadata during DemoAiProvider run.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.DATABASE_URL ??= 'postgres://localhost/test';
process.env.JWT_SECRET ??= 'gate-suite-secret';

const VALID_IBAN = 'BY02BPSB30121962750139330000';

function mockBankFetch(): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    const method = String(init?.method ?? 'GET');
    if (url.pathname.includes('/documents') && method === 'GET') {
      return new Response(JSON.stringify([{
        id: 11,
        docType: 'PAYDOCBY',
        attributes: [
          { enumName: 'COMMON_COLUMNS_AMOUNT', value: '100.00' },
          { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО Альфа' },
          { enumName: 'COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER', value: '200000101' },
          { enumName: 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT', value: VALID_IBAN },
          { enumName: 'COMMON_COLUMNS_CONTRAGENT_BANK_BIC', value: 'BPSBBY2X' },
          { enumName: 'CONTRAGENT_BANK_NAME', value: 'Банк' },
          { enumName: 'COMMON_COLUMNS_CUSTOMER_ACCOUNT', value: VALID_IBAN },
          { enumName: 'PAYMENT_PURPOSE', value: 'Оплата' },
          { enumName: 'COMMON_COLUMNS_DOC_DATE', value: '01.11.2026' },
          { enumName: 'COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE', value: '933' },
        ],
        status: { id: 17041, name: 'Исполнен', statusColor: '#0a0', iconName: 'Ok' },
        isFavorite: false,
      }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname.includes('/counterparties')) {
      return new Response(JSON.stringify([{
        counterparty_id: 1, name: 'ООО Альфа', unp: '200000101',
        account: VALID_IBAN, bank: 'Банк', bic: 'BPSBBY2X',
      }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname.includes('/documents') && method === 'POST') {
      return new Response(JSON.stringify({ id: 99 }), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname.includes('/documents/') && method === 'PATCH') {
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname.includes('/balance')) {
      return new Response(JSON.stringify({
        accountNumber: VALID_IBAN, clientId: 1,
        currency: { code: '933', alphaCode: 'BYN' }, balance: '1000.00',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
  };
}

test('gate SSE: onBankCall receives live /api/v1 steps during repeat payment', async () => {
  const previous = globalThis.fetch;
  globalThis.fetch = mockBankFetch();
  const live: Array<{ method: string; path: string; requestId: string }> = [];
  try {
    const { DemoAiProvider } = await import('../ai/demo.js');
    const drizzleStub = {
      getClient: async () => ({ id: 1, name: 'x', unp: '1' }),
      getAccounts: async () => [],
      getCounterparties: async () => [],
      getDocuments: async () => [],
      getDocumentById: async () => null,
      createPaymentDraft: async () => {
        throw new Error('drizzle path must not run with authToken');
      },
      getScheduledPayments: async () => [],
      getScheduledInflows: async () => [],
    };
    await new DemoAiProvider(drizzleStub).respond(
      {
        clientId: 1,
        sessionId: 'sse-1',
        history: [],
        authToken: 'jwt',
        onBankCall: (call) => live.push({ method: call.method, path: call.path, requestId: call.requestId }),
      },
      'Повтори последний платёж',
    );
    assert.ok(live.some((c) => c.path.includes('/api/v1/') && c.path.includes('/documents')));
    assert.ok(live.every((c) => c.requestId.length > 0));
  } finally {
    globalThis.fetch = previous;
  }
});
