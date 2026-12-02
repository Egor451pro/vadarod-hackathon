import { z } from "zod";
import { agentExplanationSchema, agentStepSchema, agentUiBlockSchema } from "./agent.js";

/** Live SSE contract v2 (agent run stream). See docs/contracts/events.md */

export const agentSseRunSchema = z.object({
  type: z.literal("run"),
  runId: z.string(),
  sessionId: z.string(),
  intent: z.string().optional(),
  startedAt: z.string(),
});

export const agentSsePlanSchema = z.object({
  type: z.literal("plan"),
  runId: z.string(),
  steps: z.array(z.string()).min(1),
});

export const agentSseStepSchema = z.object({
  type: z.literal("step"),
  runId: z.string(),
  step: agentStepSchema,
});

export const agentSseMessageSchema = z.object({
  type: z.literal("message"),
  runId: z.string(),
  role: z.enum(["assistant", "system"]),
  text: z.string(),
  blocks: z.array(agentUiBlockSchema).optional(),
});

export const agentSseClarifySchema = z.object({
  type: z.literal("clarify"),
  runId: z.string(),
  text: z.string(),
  reason: z.string().optional(),
});

export const agentSseConfirmRequestSchema = z.object({
  type: z.literal("confirm_request"),
  runId: z.string(),
  documentId: z.number().int().positive(),
  message: z.string(),
  expiresAt: z.string().optional(),
});

export const agentSseErrorSchema = z.object({
  type: z.literal("error"),
  runId: z.string(),
  code: z.string().optional(),
  text: z.string(),
  unchanged: z.array(z.string()).optional(),
});

export const agentSseExplanationSchema = z.object({
  type: z.literal("explanation"),
  runId: z.string(),
  explanation: agentExplanationSchema,
});

export const agentSseDoneSchema = z.object({
  type: z.literal("done"),
  runId: z.string(),
  status: z.enum(["ok", "error", "cancelled"]).default("ok"),
  ms: z.number().nonnegative().optional(),
});

export const agentSseEventSchema = z.discriminatedUnion("type", [
  agentSseRunSchema,
  agentSsePlanSchema,
  agentSseStepSchema,
  agentSseMessageSchema,
  agentSseClarifySchema,
  agentSseConfirmRequestSchema,
  agentSseErrorSchema,
  agentSseExplanationSchema,
  agentSseDoneSchema,
]);

export type AgentSseEvent = z.infer<typeof agentSseEventSchema>;
