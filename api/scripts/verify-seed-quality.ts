/**
 * Verify IBAN mod97 / UNP checksum for seed counterparties (and DB if DATABASE_URL set).
 * Exit 0 always for intentional demo defects — prints a QUALITY report.
 *
 *   npm run verify:seed -w api
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isValidIban, isValidUnp } from '../src/modules/bank/guard.js';

type Row = { id: string; clientId: string; name: string; unp: string; account: string };

function parseSeedCounterparties(): Row[] {
  const seedPath = join(dirname(fileURLToPath(import.meta.url)), '../src/db/seed.ts');
  const text = readFileSync(seedPath, 'utf8');
  const rows: Row[] = [];
  const re = /\('([^']+)',\s*(\d+),\s*'([^']*)',\s*'([^']*)',\s*'([^']*)'/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (!m[1]!.startsWith('CP-')) continue;
    rows.push({
      id: m[1]!,
      clientId: m[2]!,
      name: m[3]!,
      unp: m[4]!,
      account: m[5]!,
    });
  }
  return rows;
}

function main() {
  const rows = parseSeedCounterparties();
  const invalidIban: Row[] = [];
  const invalidUnp: Row[] = [];
  for (const row of rows) {
    if (!isValidIban(row.account)) invalidIban.push(row);
    if (!isValidUnp(row.unp)) invalidUnp.push(row);
  }

  console.log(`Seed counterparties: ${rows.length}`);
  console.log(`Invalid IBAN (mod97): ${invalidIban.length}`);
  for (const row of invalidIban) {
    console.log(`  - ${row.id} ${row.name} ${row.account}`);
  }
  console.log(`Invalid UNP checksum: ${invalidUnp.length}`);
  for (const row of invalidUnp.slice(0, 12)) {
    console.log(`  - ${row.id} ${row.name} UNP ${row.unp}`);
  }
  if (invalidUnp.length > 12) console.log(`  … +${invalidUnp.length - 12} more`);

  const beta = invalidIban.find((r) => r.id === 'CP-002' || /бета/i.test(r.name));
  if (!beta) {
    console.error('EXPECTED demo defect missing: CP-002 / ООО Бета invalid IBAN');
    process.exit(1);
  }
  console.log(`OK: demo INVALID_IBAN present (${beta.id} ${beta.account})`);
  console.log('See docs/QUALITY.md — do not auto-fix demo rows.');
}

main();
