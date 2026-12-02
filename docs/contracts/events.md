# Agent SSE events (v2)

Live stream from `POST /agent/sessions/:id/messages?stream=1` (or `Accept: text/event-stream`).

Wire format: `text/event-stream`, each event is JSON matching `agentSseEventSchema` in `@vadarod/shared`.

| `type` | When | Key fields |
|---|---|---|
| `run` | Start of a turn | `runId`, `sessionId`, `intent?`, `startedAt` |
| `plan` | Planned high-level steps | `steps: string[]` |
| `step` | One HTTP/guard/NLU step (live) | `step` (`agentStepSchema`: method/path via `ref`, `requestId`, `ms`, `status`) |
| `message` | Assistant text/blocks (may be partial or final) | `text`, `blocks?` |
| `clarify` | Need user input | `text`, `reason?` |
| `confirm_request` | Draft ready for UI confirm | `documentId`, `message`, `expiresAt?` |
| `error` | Failure | `code?`, `text`, `unchanged?` (what did not change in bank) |
| `explanation` | Structured «почему?» | `explanation` (`AgentExplanation`) |
| `done` | End of stream | `status`, `ms?` |

## Rules

1. Every bank HTTP call must emit a `step` with real `ref` (`METHOD /api/v1/...`), `requestId`, and `ms`.
2. Do not invent steps without HTTP (except `kind: plan|nlu|guard|check`).
3. Final UI may still include a `trace` block; SSE is the live channel.
4. Zod source of truth: `packages/shared/src/events.ts`.
