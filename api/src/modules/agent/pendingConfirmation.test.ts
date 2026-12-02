import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPendingConfirmation,
  evaluatePendingConfirmation,
  hashDocumentAttributes,
} from './pendingConfirmation.js';

const attrs = [
  { enumName: 'COMMON_COLUMNS_AMOUNT', value: '100.00' },
  { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО АСТРА' },
  { enumName: 'COMMON_COLUMNS_DOC_NUMBER', value: 'R1' },
];

test('hashDocumentAttributes ignores doc number/reference and sorts keys', () => {
  const a = hashDocumentAttributes(attrs);
  const b = hashDocumentAttributes([
    { enumName: 'COMMON_COLUMNS_DOC_REFERENCE', value: 'DRAFT-1' },
    { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: 'ООО АСТРА' },
    { enumName: 'COMMON_COLUMNS_AMOUNT', value: '100.00' },
    { enumName: 'COMMON_COLUMNS_DOC_NUMBER', value: 'R9' },
  ]);
  assert.equal(a, b);
});

test('evaluatePendingConfirmation rejects expired and stale hashes', () => {
  const now = new Date('2026-12-02T12:00:00.000Z');
  const pending = createPendingConfirmation({
    documentId: 42,
    attributes: attrs,
    sessionId: 's1',
    clientId: 1,
    now,
    ttlMs: 60_000,
  });

  const ok = evaluatePendingConfirmation({
    pending,
    documentId: 42,
    attributes: attrs,
    now: new Date(now.getTime() + 30_000),
  });
  assert.equal(ok.ok, true);

  const expired = evaluatePendingConfirmation({
    pending,
    documentId: 42,
    attributes: attrs,
    now: new Date(now.getTime() + 120_000),
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.code, 'EXPIRED');

  const stale = evaluatePendingConfirmation({
    pending,
    documentId: 42,
    attributes: [
      ...attrs.filter((a) => a.enumName !== 'COMMON_COLUMNS_AMOUNT'),
      { enumName: 'COMMON_COLUMNS_AMOUNT', value: '999.00' },
    ],
    now: new Date(now.getTime() + 30_000),
  });
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.code, 'STALE');
});
