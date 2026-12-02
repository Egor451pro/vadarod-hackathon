/**
 * Gate: SERVICE_MODE bank vs agent route surface.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

process.env.DATABASE_URL ??= 'postgres://localhost/test';
process.env.JWT_SECRET ??= 'gate-suite-secret';

test('gate service mode: bank exposes /api/v1 health, not /agent', async () => {
  const { buildApp } = await import('../app.js');
  const app = await buildApp({ mode: 'bank' });
  await app.ready();
  const health = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(health.statusCode, 200);
  assert.equal(health.json().mode, 'bank');
  const agent = await app.inject({ method: 'GET', url: '/agent/sessions' });
  assert.equal(agent.statusCode, 404);
  await app.close();
});

test('gate service mode: agent exposes /agent, not /api/v1 documents', async () => {
  const { buildApp } = await import('../app.js');
  const app = await buildApp({ mode: 'agent' });
  await app.ready();
  const health = await app.inject({ method: 'GET', url: '/health' });
  assert.equal(health.statusCode, 200);
  assert.equal(health.json().mode, 'agent');
  const bank = await app.inject({ method: 'GET', url: '/api/v1/clients/1/documents' });
  assert.equal(bank.statusCode, 404);
  await app.close();
});
