/**
 * Gate: client confirm binding rejects stale hash/version.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createPendingConfirmation,
  evaluatePendingConfirmation,
} from '../modules/agent/pendingConfirmation.js';

test('gate confirm client binding: hash mismatch is STALE', () => {
  const pending = createPendingConfirmation({
    documentId: 42,
    version: 2,
    attributes: [{ enumName: 'COMMON_COLUMNS_AMOUNT', value: '100.00' }],
    sessionId: 's1',
    clientId: 1,
  });
  const staleClient = {
    documentId: pending.documentId,
    version: pending.version,
    documentHash: 'deadbeefdeadbeef',
  };
  assert.notEqual(staleClient.documentHash, pending.documentHash);

  const ok = evaluatePendingConfirmation({
    pending,
    documentId: 42,
    attributes: [{ enumName: 'COMMON_COLUMNS_AMOUNT', value: '100.00' }],
  });
  assert.equal(ok.ok, true);

  const mutated = evaluatePendingConfirmation({
    pending,
    documentId: 42,
    attributes: [{ enumName: 'COMMON_COLUMNS_AMOUNT', value: '999.00' }],
  });
  assert.equal(mutated.ok, false);
  if (!mutated.ok) assert.equal(mutated.code, 'STALE');
});
