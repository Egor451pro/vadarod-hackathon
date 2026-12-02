import assert from 'node:assert/strict';
import test from 'node:test';
import { BankUpstreamError } from '../ai/bankData.js';
import { HttpBankClient, createHttpBankDataSource } from './httpBank.js';

test('HttpBankClient sends Authorization, X-Request-ID and idempotency on mutations', async () => {
  const seen: Array<{ method: string; path: string; headers: Record<string, string>; body?: string }> = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    seen.push({ method: String(init?.method ?? 'GET'), path: url.pathname, headers, body: init?.body ? String(init.body) : undefined });
    if (url.pathname.endsWith('/documents') && init?.method === 'POST') {
      return new Response(JSON.stringify({ id: 42 }), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    if (init?.method === 'PATCH') {
      return new Response(JSON.stringify({
        id: 42,
        docType: 'PAYDOCBY',
        attributes: [],
        status: { id: 17010, name: 'Готов к подписанию', statusColor: '#FFA500', iconName: 'Pending' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ id: 1, name: 'ООО', unp: '1', accounts: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  const client = new HttpBankClient({
    baseUrl: 'http://127.0.0.1:3000',
    getToken: () => 'tok-abc',
    fetchImpl,
  });

  await client.request('GET', '/api/v1/clients/1');
  await client.request('POST', '/api/v1/clients/1/documents', {
    body: { docType: 'PAYDOCBY' },
    idempotencyKey: 'idem-1',
  });

  assert.equal(seen.length, 2);
  assert.equal(seen[0]!.headers.authorization, 'Bearer tok-abc');
  assert.match(seen[0]!.headers['x-request-id'] ?? '', /^[0-9a-f-]{36}$/i);
  assert.equal(seen[1]!.headers['x-idempotency-key'], 'idem-1');
  assert.notEqual(seen[0]!.headers['x-request-id'], seen[1]!.headers['x-request-id']);
});

test('HttpBankClient maps upstream errors to BankUpstreamError', async () => {
  const fetchImpl: typeof fetch = async () =>
    new Response(JSON.stringify({ error: { code: 'UPSTREAM_ERROR', message: 'boom' } }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });

  const client = new HttpBankClient({
    baseUrl: 'http://bank.test',
    getToken: () => 't',
    fetchImpl,
  });

  await assert.rejects(
    () => client.request('GET', '/api/v1/clients/1/documents'),
    (err: unknown) => {
      assert.ok(err instanceof BankUpstreamError);
      assert.equal(err.statusCode, 500);
      assert.match(err.operation, /GET .*\/documents/);
      assert.match(err.message, /boom/);
      return true;
    },
  );
});

test('createHttpBankDataSource createPaymentDraft does POST then PATCH', async () => {
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = String(init?.method ?? 'GET');
    calls.push(`${method} ${url.pathname}`);
    if (method === 'POST') {
      return new Response(JSON.stringify({ id: 77 }), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      id: 77,
      docType: 'PAYDOCBY',
      attributes: [],
      status: { id: 17010, name: 'Готов к подписанию', statusColor: '#FFA500', iconName: 'Pending' },
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const source = createHttpBankDataSource({
    baseUrl: 'http://127.0.0.1:3999',
    getToken: () => 'tok',
    fetchImpl,
  });

  const created = await source.createPaymentDraft({
    clientId: 1,
    attributes: [
      { enumName: 'COMMON_COLUMNS_DOC_AMOUNT', value: '10.00' },
      { enumName: 'COMMON_COLUMNS_DOC_NUMBER', value: 'OLD' },
    ],
  });

  assert.equal(created.id, 77);
  assert.deepEqual(calls, [
    'POST /api/v1/clients/1/documents',
    'PATCH /api/v1/clients/1/documents/77',
  ]);
});

test('DemoAiProvider with authToken uses HTTP bank for repeat payment draft', async () => {
  process.env.DATABASE_URL ??= 'postgres://localhost/test';
  process.env.JWT_SECRET ??= 'http-bank-test-secret';
  const { DemoAiProvider } = await import('../ai/demo.js');

  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = String(init?.method ?? 'GET');
    calls.push(`${method} ${url.pathname}`);
    if (url.pathname.includes('/documents') && method === 'GET') {
      return new Response(JSON.stringify([{
        id: 11,
        docType: 'PAYDOCBY',
        attributes: [
          { enumName: 'COMMON_COLUMNS_AMOUNT', value: '100.00' },
          { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО АСТРА' },
          { enumName: 'COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER', value: '200000101' },
          { enumName: 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT', value: 'BY02BPSB30121962750139330000' },
          { enumName: 'COMMON_COLUMNS_CONTRAGENT_BANK_BIC', value: 'BPSBBY2X' },
          { enumName: 'CONTRAGENT_BANK_NAME', value: 'Банк' },
          { enumName: 'COMMON_COLUMNS_CUSTOMER_ACCOUNT', value: 'BY00TEST30120000000000000000' },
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
        counterparty_id: 1,
        name: 'ООО АСТРА',
        unp: '200000101',
        account: 'BY02BPSB30121962750139330000',
        bank: 'Банк',
        bic: 'BPSBBY2X',
      }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname.includes('/clients/') && !url.pathname.includes('/documents') && method === 'GET') {
      return new Response(JSON.stringify({
        id: 1, name: 'Клиент', unp: '1', accounts: ['BY00TEST30120000000000000000'],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname.includes('/balance')) {
      return new Response(JSON.stringify({
        accountNumber: 'BY00TEST30120000000000000000',
        clientId: 1,
        currency: { code: '933', alphaCode: 'BYN' },
        balance: '5000.00',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (method === 'POST' && url.pathname.endsWith('/documents')) {
      return new Response(JSON.stringify({ id: 99 }), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    if (method === 'PATCH') {
      return new Response(JSON.stringify({
        id: 99,
        docType: 'PAYDOCBY',
        attributes: [],
        status: { id: 17010, name: 'Готов к подписанию', statusColor: '#FFA500', iconName: 'Pending' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ error: { message: `unexpected ${method} ${url.pathname}` } }), { status: 500 });
  };

  // Patch global fetch used by HttpBankClient default; DemoAiProvider builds client without custom fetch.
  const previous = globalThis.fetch;
  tMockFetch(fetchImpl);
  try {
    const provider = new DemoAiProvider({
      getClient: async () => null,
      getAccounts: async () => [],
      getCounterparties: async () => [],
      getDocuments: async () => [],
      getDocumentById: async () => null,
      createPaymentDraft: async () => {
        throw new Error('drizzle createPaymentDraft must not be used when authToken is set');
      },
      getScheduledPayments: async () => [],
      getScheduledInflows: async () => [],
    });

    const result = await provider.respond(
      {
        clientId: 1,
        sessionId: 's1',
        history: [],
        authToken: 'user-jwt',
      },
      'Повтори последний платёж',
    );

    assert.ok(result.pendingDocumentId === 99 || result.blocks.some((b) => b.type === 'payment_draft' || b.type === 'payment_diff' || b.type === 'actions'));
    assert.ok(calls.some((c) => c.startsWith('GET /api/v1/clients/1/documents')));
    assert.ok(calls.some((c) => c.startsWith('POST /api/v1/clients/1/documents')));
    assert.ok(calls.some((c) => c.startsWith('PATCH /api/v1/clients/1/documents/')));
    assert.ok(result.bankHttpCalls && result.bankHttpCalls.length >= 2);
    assert.ok(result.bankHttpCalls!.every((c) => c.requestId && c.path.includes('/api/v1/')));
    const trace = result.blocks.find((block) => block.type === 'trace');
    assert.ok(trace && trace.type === 'trace' && trace.steps.length >= 2);
    const explain = result.blocks.find((block) => block.type === 'explain');
    assert.ok(explain && explain.type === 'explain');
    assert.ok(explain.facts.some((fact) =>
      typeof fact === 'string' && fact.startsWith('Сумма в черновике'),
    ));
    assert.doesNotMatch(JSON.stringify(explain), /\/api\/v1|requestId|HTTP [0-9]{3}/u);
  } finally {
    globalThis.fetch = previous;
  }
});

function tMockFetch(impl: typeof fetch) {
  globalThis.fetch = impl;
}
