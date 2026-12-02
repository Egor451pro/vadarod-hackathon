# Seed / data quality ledger

Source of truth for intentional defects kept for jury demos. Levels: `fixed` (corrected), `demo` (kept on purpose), `gap` (known unfinished).

| Entity | Field | Was / is | Reason | Level |
|---|---|---|---|---|
| counterparties `CP-002` ООО Бета | `account` IBAN | `BY02BPSB30121962750118273645` fails ISO mod97 | Demo `INVALID_IBAN` when «переведи Бете…» | demo |
| counterparties `CP-007` / `CP-010` | duplicate ids | Same `id` on multiple rows | Organizer materials; agent must disambiguate accounts | demo |
| counterparties Тета / Сигма | rows | Restored after purge | Needed for search demos | fixed |
| clients `2000000022` / `0030` | balance vs IBAN file | Mismatches vs `Хакатон/Баланс` | Organizer inconsistencies preserved | demo |
| counterparties UNP `200000101`… | checksum | Often fails RB UNP algorithm | Synthetic IDs; checksum is warn-only in `DEMO_MODE` | demo |
| documents Beta PAYDOCBY | contragent IBAN | Same invalid IBAN as CP-002 | Historical executed payments still listable; **new** drafts blocked by guard | demo |
| payer IBANs e.g. `…39330010` | mod97 | Some fail | Not validated on payer path; only contragent IBAN hard-fails | gap |

## Verification helpers

- IBAN: `isValidIban` in [`api/src/modules/bank/guard.ts`](../api/src/modules/bank/guard.ts)
- UNP: `isValidUnp` (hard format; soft checksum in DEMO_MODE)
- Gate: `api/src/gate/httpAgent.gate.test.ts` — Beta IBAN must block draft

Do **not** silently “fix” demo rows in seed without updating this table.
