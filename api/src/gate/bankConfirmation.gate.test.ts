/**
 * Gate: bank POST .../confirmation issues version+hash+TTL.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { hashDocumentAttributes } from '../modules/agent/pendingConfirmation.js';

process.env.DATABASE_URL ??= 'postgres://localhost/test';
process.env.JWT_SECRET ??= 'gate-suite-secret';

test('gate bank confirmation: hashDocumentAttributes is stable for payment attrs', () => {
  const attrs = [
    { enumName: 'COMMON_COLUMNS_AMOUNT', value: '100.00' },
    { enumName: 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT', value: 'BY02BPSB30121962750139330000' },
    { enumName: 'COMMON_COLUMNS_DOC_NUMBER', value: 'R1' },
  ];
  const a = hashDocumentAttributes(attrs);
  const b = hashDocumentAttributes([
    { enumName: 'COMMON_COLUMNS_DOC_NUMBER', value: 'R9' },
    { enumName: 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT', value: 'BY02BPSB30121962750139330000' },
    { enumName: 'COMMON_COLUMNS_AMOUNT', value: '100.00' },
  ]);
  assert.equal(a, b);
  assert.notEqual(a, hashDocumentAttributes([{ enumName: 'COMMON_COLUMNS_AMOUNT', value: '101.00' }]));
});

test('gate bank confirmation: HttpBankClient.issueConfirmation posts confirmation path', async () => {
  const calls: string[] = [];
  const { HttpBankClient } = await import('../bankClient/httpBank.js');
  const client = new HttpBankClient({
    baseUrl: 'http://bank.test',
    getToken: () => 'jwt',
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
      return new Response(JSON.stringify({
        documentId: 42,
        version: 2,
        documentHash: 'abc',
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }), { status: 201, headers: { 'content-type': 'application/json' } });
    },
  });
  const issued = await client.issueConfirmation(1, 42);
  assert.equal(issued.version, 2);
  assert.deepEqual(calls, ['POST /api/v1/clients/1/documents/42/confirmation']);
});
