# Intent → `/api/v1` mapping

Confirm policy: **B** (see [001-http-bank-client.md](001-http-bank-client.md)).

| Intent | HTTP chain (target) | Notes |
|---|---|---|
| `balance` | `GET /clients/{id}` → `GET /accounts/{iban}/balance` (per BYN account) | Replaces drizzle `getAccounts` |
| `search_ops` | `GET /clients/{id}/documents?statusId&dateFrom&dateTo&limit` (+ counterparties if needed) | |
| `expenses` | `GET /clients/{id}/documents?statusId=17041&limit=…` | Aggregate locally |
| `create_payment` | `GET /counterparties` → `GET /accounts/.../balance` → `POST /documents` → `PATCH .../documents/{id}` (attrs + 17010) | Then UI confirm → OTP → sign |
| `repeat_payment` | `GET /documents` (or by id) → counterparties/balance as needed → `POST /documents` → `PATCH` | Same draft lifecycle |
| `forecast` / `runway` / `cashflow` | balance + documents; scheduled in/out **Drizzle fallback** until routes exist | Phase A keeps fallback |
| `where_money` | `GET /clients/{id}/documents` | Timeline by status; reserve flags locally |
| `explain` | no bank write; uses `lastResult` / prior steps | Phase B adds `ref`/`requestId` |
| Confirm (B) | agent session only → `awaiting_otp` | Not a bank money move |
| OTP / sign | `POST /clients/{id}/documents/{documentId}/sign` | Requires agent gate + OTP |

## Existing bank routes

- `GET /api/v1/clients/:id`
- `GET /api/v1/clients/:id/counterparties`
- `GET /api/v1/clients/:id/documents`
- `POST /api/v1/clients/:id/documents` (idempotent)
- `PATCH /api/v1/clients/:id/documents/:documentId`
- `POST /api/v1/clients/:id/documents/:documentId/sign`
- `GET /api/v1/accounts/:accountNumber/balance`
