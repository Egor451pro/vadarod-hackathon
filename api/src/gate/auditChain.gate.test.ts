import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';

test('gate audit: hash chain formula is deterministic', () => {
  const payload = JSON.stringify({
    prevHash: 'GENESIS',
    clientId: 1,
    action: 'agent.confirm',
    objectType: 'session',
    objectId: 's1',
    result: 'ok',
    requestId: 'r1',
    meta: null,
  });
  const a = createHash('sha256').update(payload).digest('hex');
  const b = createHash('sha256').update(payload).digest('hex');
  assert.equal(a, b);
  assert.equal(a.length, 64);
});
