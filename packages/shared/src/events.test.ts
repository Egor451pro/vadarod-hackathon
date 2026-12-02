import assert from "node:assert/strict";
import test from "node:test";
import { agentExplanationSchema, agentSseEventSchema } from "./index.js";

test("SSE contract: step + done parse", () => {
  const step = agentSseEventSchema.parse({
    type: "step",
    runId: "r1",
    step: {
      id: "s1",
      kind: "api",
      title: "GET documents",
      summary: "list",
      status: "done",
      ref: "GET /api/v1/clients/1/documents",
      requestId: "req-1",
      ms: 12,
    },
  });
  assert.equal(step.type, "step");
  const done = agentSseEventSchema.parse({ type: "done", runId: "r1", status: "ok", ms: 40 });
  assert.equal(done.type, "done");
});

test("AgentExplanation: formula + gaps + clarifyReason", () => {
  const expl = agentExplanationSchema.parse({
    summary: "Прогноз",
    facts: [{ text: "Остаток 100", ref: "GET /api/v1/accounts/x/balance", requestId: "a" }],
    steps: [],
    formula: "available - scheduled",
    assumptions: ["Без будущих поступлений"],
    gaps: ["Нет истории расходов"],
    clarifyReason: undefined,
    error: undefined,
    decision: "Хватит на 30 дней",
    next: ["Уточните горизонт"],
  });
  assert.equal(expl.formula, "available - scheduled");
  assert.deepEqual(expl.gaps, ["Нет истории расходов"]);
});
