/**
 * Gate: ban parseFloat / Number(amount) in payment & forecast business paths.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const BANNED = [
  'ai/demo.ts',
  'ai/runway.ts',
  'modules/agent/cashflow.ts',
  'modules/bank/guard.ts',
  'modules/bank/payment-validation.ts',
];

test('gate money: no parseFloat / Number(amount|balance) in payment/forecast paths', () => {
  const hits: string[] = [];
  for (const rel of BANNED) {
    const text = readFileSync(join(root, rel), 'utf8');
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      if (/chart UI|calendar UI|display majors/i.test(line)) return;
      if (/parseFloat\s*\(/.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
      if (/Number\s*\(\s*(amount|balance|account\.balance|record\.amount)/.test(line)) {
        hits.push(`${rel}:${i + 1}: ${line.trim()}`);
      }
      if (/toKop\s*\(\s*[^'"`a-zA-Z)][^)]*\*\s*100/.test(line)) {
        hits.push(`${rel}:${i + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(hits, []);
});

test('gate money: shared toKop rejects number type in signature via source', () => {
  const text = readFileSync(join(root, '../../packages/shared/src/money.ts'), 'utf8');
  assert.match(text, /export function toKop\(value: string\)/);
  assert.doesNotMatch(text, /Math\.round\(value \* 100\)/);
});
