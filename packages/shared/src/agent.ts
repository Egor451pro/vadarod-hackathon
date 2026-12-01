import { z } from "zod";
import { balanceSchema, counterpartySchema } from "./bank.js";
import { documentSchema } from "./documents.js";

export const agentUiBlockSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("text"),
    text: z.string(),
  }),
  z.object({
    type: z.literal("operations"),
    title: z.string().optional(),
    items: z.array(
      z.object({
        id: z.number(),
        date: z.string().optional(),
        amount: z.string().optional(),
        counterparty: z.string().optional(),
        purpose: z.string().optional(),
        source: z.string().optional(),
      }),
    ),
  }),
  z.object({
    type: z.literal("payment_draft"),
    documentId: z.number().optional(),
    sourceOperation: z.object({ id: z.number(), date: z.string().optional() }).optional(),
    requisites: z.record(z.string()),
    needsConfirmation: z.boolean(),
  }),
  z.object({
    type: z.literal("balance"),
    accounts: z.array(balanceSchema),
  }),
  z.object({
    type: z.literal("forecast"),
    horizonDays: z.number(),
    projectedBalance: z.string(),
    rationale: z.string(),
    facts: z.array(z.string()),
    assumptions: z.array(z.string()),
  }),
  z.object({
    type: z.literal("confirm_prompt"),
    message: z.string(),
    pendingAction: z.string(),
  }),
  z.object({
    type: z.literal("otp_prompt"),
    message: z.string(),
  }),
  z.object({
    type: z.literal("explain"),
    steps: z.array(z.string()),
    facts: z.array(z.string()),
    assumptions: z.array(z.string()),
  }),
  z.object({
    type: z.literal("counterparties"),
    items: z.array(counterpartySchema),
  }),
  z.object({
    type: z.literal("document"),
    document: documentSchema,
  }),
]);

export type AgentUiBlock = z.infer<typeof agentUiBlockSchema>;

export const agentMessageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant", "system"]),
  text: z.string().optional(),
  blocks: z.array(agentUiBlockSchema).default([]),
  createdAt: z.string(),
});

export type AgentMessage = z.infer<typeof agentMessageSchema>;

export const agentSessionSchema = z.object({
  id: z.string(),
  clientId: z.number(),
  status: z.enum(["active", "awaiting_confirm", "awaiting_otp", "closed"]),
  messages: z.array(agentMessageSchema),
  pendingDocumentId: z.number().nullable().optional(),
});

export type AgentSession = z.infer<typeof agentSessionSchema>;
