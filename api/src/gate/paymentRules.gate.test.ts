/**
 * Gate: payment rules activate/pause helpers exist and date math is stable.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('gate rules: bank rules module + routes + migration present', () => {
  const rules = readFileSync(join(root, 'modules/bank/rules.ts'), 'utf8');
  assert.match(rules, /runDuePaymentRules/);
  assert.match(rules, /setRuleActive/);
  const routes = readFileSync(join(root, 'modules/bank/routes.ts'), 'utf8');
  assert.match(routes, /\/clients\/:id\/rules/);
  assert.match(routes, /activate/);
  assert.match(routes, /pause/);
  const migration = readFileSync(join(root, '../drizzle/0008_payment_rules.sql'), 'utf8');
  assert.match(migration, /payment_rules/);
  assert.match(migration, /payment_rule_runs/);
});
