/**
 * Gate: HttpBankClient.signDocument posts /api/v1/.../sign with confirmed+otp.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.DATABASE_URL ??= 'postgres://localhost/test';
process.env.JWT_SECRET ??= 'gate-suite-secret';

test('gate HTTP sign: client posts confirmed OTP to bank sign route', async () => {
  const calls: string[] = [];
  const bodies: unknown[] = [];
  const { HttpBankClient } = await import('../bankClient/httpBank.js');
  const client = new HttpBankClient({
    baseUrl: 'http://bank.test',
    getToken: () => 'jwt',
    fetchImpl: async (input, init) => {
      const url = new URL(String(input));
      calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
      if (init?.body) bodies.push(JSON.parse(String(init.body)));
      if (url.pathname.endsWith('/sign')) {
        return new Response(JSON.stringify({ id: 42, status: 'Принят банком', statusId: 17020 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify([{
        id: 42,
        docType: 'PAYDOCBY',
        attributes: [],
        status: { id: 17020, name: 'Принят банком', statusColor: '#2196F3', iconName: 'Received' },
      }]), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  const signed = await client.signDocument(1, 42, { confirmed: true, otp: '000000' });
  assert.equal(signed.statusId, 17020);
  assert.ok(calls.some((c) => c === 'POST /api/v1/clients/1/documents/42/sign'));
  assert.ok(bodies.some((b) => (b as { confirmed?: boolean; otp?: string }).confirmed === true
    && (b as { otp?: string }).otp === '000000'));
  const doc = await client.getDocument(1, 42);
  assert.equal(doc?.status.id, 17020);
});
