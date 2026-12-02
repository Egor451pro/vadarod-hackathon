# ADR 001 — HTTP Bank Client (loopback `/api/v1`)

## Status

Accepted (Phase 0 / Phase A of catch-up plan).

## Context

Jury rubric rewards a real multi-step bank API chain. Today `DemoAiProvider` talks to Postgres through `BankDataSource` / Drizzle and only *labels* operations as `/api/v1/...`. Competitor-grade demos need actual HTTP calls with `Authorization`, `X-Request-ID`, and idempotency on mutations.

## Decision

1. Keep bank routes in the same Fastify process under `/api/v1` (no split container in Phase A).
2. Agent uses `HttpBankClient` → `BANK_BASE_URL` (default `http://127.0.0.1:${PORT}`).
3. Auth: reuse the **user session JWT** already issued at login (`role=client`, `sub=clientId`). Pass it as `AiContext.authToken`. Owner checks on bank routes stay unchanged.
4. Every call sends a fresh `X-Request-ID` (UUID). Mutations send `X-Idempotency-Key`.
5. Errors map to `BankUpstreamError` (`operation`, `statusCode`, optional `requestId`).
6. `DEMO_MODE` faults: HTTP layer forwards `x-demo-bank-error: 500` when session faults request it; `wrapBankDataSource` remains for unit tests with in-memory banks.
7. Confirm policy: **Variant B** — chat/voice «да» may move the session to `awaiting_otp`, but **sign** happens only via OTP UI / OTP submit. Flag `CONFIRM_TEXT_ENABLED` (default `true`) can disable text confirm (Variant A) without code rewrite.

## Consequences

- Payment draft creation becomes `POST /documents` + `PATCH` (attributes + status 17010), not a single Drizzle insert.
- Scheduled payments / inflows still have no `/api/v1` routes; cashflow/runway may keep a narrow Drizzle fallback until those endpoints exist.
- Trace/explain (Phase B) will attach `requestId` / `ref` from the HTTP client.

## Confirm policy (B)

| Step | Chat «да» / voice confirm | UI Confirm button | OTP submit |
|---|---|---|---|
| Draft ready | → `awaiting_otp` (if `CONFIRM_TEXT_ENABLED`) | → `awaiting_otp` | — |
| Awaiting OTP | ignored / reminder | ignored | → bank `POST .../sign` |
| Sign without OTP gate | blocked by bank `CONFIRMATION_REQUIRED` | — | — |
