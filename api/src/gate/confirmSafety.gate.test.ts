import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyConfirmAttempt } from '../modules/agent/confirmPolicy.js';
import {
  createPendingConfirmation,
  evaluatePendingConfirmation,
} from '../modules/agent/pendingConfirmation.js';

const attrs = [
  { enumName: 'COMMON_COLUMNS_AMOUNT', value: '100.00' },
  { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО Альфа' },
];

test('gate confirm: stale hash rejected', () => {
  const pending = createPendingConfirmation({
    documentId: 42,
    attributes: attrs,
    sessionId: 's1',
    clientId: 1,
    now: new Date('2026-12-02T12:00:00Z'),
    ttlMs: 60_000,
  });
  const stale = evaluatePendingConfirmation({
    pending,
    documentId: 42,
    attributes: [{ enumName: 'COMMON_COLUMNS_AMOUNT', value: '999.00' }, attrs[1]!],
    now: new Date('2026-12-02T12:00:30Z'),
  });
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.code, 'STALE');
});

test('gate confirm: expired pending rejected', () => {
  const pending = createPendingConfirmation({
    documentId: 42,
    attributes: attrs,
    sessionId: 's1',
    clientId: 1,
    now: new Date('2026-12-02T12:00:00Z'),
    ttlMs: 1_000,
  });
  const expired = evaluatePendingConfirmation({
    pending,
    documentId: 42,
    attributes: attrs,
    now: new Date('2026-12-02T12:00:05Z'),
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.code, 'EXPIRED');
});

test('gate confirm: double confirm while awaiting_otp is idempotent', () => {
  assert.equal(
    classifyConfirmAttempt({
      confirmTextEnabled: true,
      via: 'confirm',
      sessionStatus: 'awaiting_otp',
      hasPendingDocument: true,
    }),
    'idempotent_otp',
  );
  assert.equal(
    classifyConfirmAttempt({
      confirmTextEnabled: true,
      via: 'message',
      text: 'да',
      sessionStatus: 'awaiting_otp',
      hasPendingDocument: true,
    }),
    'idempotent_otp',
  );
});

test('gate confirm: CONFIRM_TEXT_ENABLED=false blocks text «да»', () => {
  assert.equal(
    classifyConfirmAttempt({
      confirmTextEnabled: false,
      via: 'message',
      text: 'да',
      sessionStatus: 'active',
      hasPendingDocument: true,
    }),
    'button_only',
  );
  assert.equal(
    classifyConfirmAttempt({
      confirmTextEnabled: false,
      via: 'confirm',
      sessionStatus: 'active',
      hasPendingDocument: true,
    }),
    'proceed',
  );
});

test('gate confirm: jury Variant A default string parses to false', async () => {
  const { z } = await import('zod');
  const flag = z
    .string()
    .default('false')
    .transform((v) => v === 'true');
  assert.equal(flag.parse(undefined), false);
  assert.equal(flag.parse('false'), false);
  assert.equal(flag.parse('true'), true);
});

test('gate confirm: matching hash proceeds', () => {
  const pending = createPendingConfirmation({
    documentId: 7,
    attributes: attrs,
    sessionId: 's2',
    clientId: 1,
  });
  const ok = evaluatePendingConfirmation({
    pending,
    documentId: 7,
    attributes: attrs,
  });
  assert.equal(ok.ok, true);
});
