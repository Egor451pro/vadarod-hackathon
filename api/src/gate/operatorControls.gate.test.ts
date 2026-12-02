/**
 * Gate: operator fail-next 502 consume + ai-stop flag.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { bumpFailNext, consumeOperatorFailNext, peekFailNext } from '../modules/operator/failNext.js';
import { isAiStopped, setAiStopped } from '../modules/operator/aiStop.js';

test('gate operator: fail-next 502 is consumed once', () => {
  while (consumeOperatorFailNext()) {
    // drain prior suite state
  }
  bumpFailNext(502, 1);
  assert.equal(peekFailNext().status502, 1);
  assert.equal(consumeOperatorFailNext(), '502');
  assert.equal(consumeOperatorFailNext(), undefined);
  assert.equal(peekFailNext().status502, 0);
});

test('gate operator: ai-stop flag toggles', () => {
  setAiStopped(false);
  assert.equal(isAiStopped(), false);
  setAiStopped(true);
  assert.equal(isAiStopped(), true);
  setAiStopped(false);
  assert.equal(isAiStopped(), false);
});
