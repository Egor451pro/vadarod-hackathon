# ADR 002 — Live SSE agent steps

## Status

Accepted (parity Phase 0 / Phase 2).

## Context

Post-hoc `trace` blocks in the final chat message are not enough for jury explainability: steps must appear **during** the run with `X-Request-ID` and latency.

## Decision

1. Stream agent turns via Server-Sent Events (`?stream=1` or `Accept: text/event-stream`).
2. Event schema is versioned in `@vadarod/shared` (`agentSseEventSchema`) and documented in `docs/contracts/events.md`.
3. `HttpBankClient.onCall` emits SSE `step` events as each `/api/v1` call completes.
4. Persist durable explain/trace on `agent_runs` (Phase 2); `GET .../explain` reads the latest run after reload.
5. Confirm default for jury is **Variant A** (`CONFIRM_TEXT_ENABLED=false`): only UI «Подтвердить» opens OTP. See ADR 001 update.

## Consequences

- Web ChatSheet must consume the stream and update «Ход агента» incrementally.
- Non-stream clients keep the existing JSON response path.
- Fake/step-less demos are disallowed for payment intents.
