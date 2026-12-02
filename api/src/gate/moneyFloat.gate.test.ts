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
      if (/chart UI|calendar UI/i.test(line)) return;
      if (/parseFloat\s*\(/.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
      if (/Number\s*\(\s*(amount|balance|account\.balance|record\.amount)/.test(line)) {
        hits.push(`${rel}:${i + 1}: ${line.trim()}`);
      }
    });
  }
  assert.deepEqual(hits, []);
});
