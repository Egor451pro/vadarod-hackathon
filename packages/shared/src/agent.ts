import { z } from "zod";
import { balanceSchema, counterpartySchema } from "./bank.js";
import { documentSchema } from "./documents.js";

export const agentActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("confirm") }),
  z.object({ type: z.literal("cancel") }),
  z.object({ type: z.literal("message"), text: z.string() }),
  z.object({
    type: z.literal("ui"),
    name: z.string(),
    payload: z.record(z.unknown()).optional(),
  }),
]);

export type AgentAction = z.infer<typeof agentActionSchema>;

export const agentUiButtonSchema = z.object({
  id: z.string(),
  label: z.string(),
  style: z.enum(["primary", "secondary", "danger"]).default("secondary"),
  action: agentActionSchema,
});

export type AgentUiButton = z.infer<typeof agentUiButtonSchema>;

export const agentStepSchema = z.object({
  id: z.string(),
  kind: z.enum(["plan", "api", "guard", "check", "nlu"]),
  title: z.string(),
  summary: z.string(),
  status: z.enum(["running", "done", "warn", "error"]),
  ref: z.string().optional(),
  requestId: z.string().optional(),
  ms: z.number().optional(),
  detail: z.string().optional(),
  checks: z.array(z.object({ ok: z.boolean(), text: z.string() })).optional(),
});

export type AgentStep = z.infer<typeof agentStepSchema>;

export const agentExplainFactSchema = z.union([
  z.string(),
  z.object({
    text: z.string(),
    ref: z.string().optional(),
    requestId: z.string().optional(),
  }),
]);

export type AgentExplainFact = z.infer<typeof agentExplainFactSchema>;

export const agentExplanationSchema = z.object({
  summary: z.string(),
  facts: z.array(agentExplainFactSchema),
  steps: z.array(agentStepSchema).default([]),
  formula: z.string().optional(),
  assumptions: z.array(z.string()).default([]),
  gaps: z.array(z.string()).default([]),
  decision: z.string().optional(),
  clarifyReason: z.string().optional(),
  error: z.string().optional(),
  next: z.array(z.string()).optional(),
});

export type AgentExplanation = z.infer<typeof agentExplanationSchema>;

export const cashflowEventSchema = z.object({
  type: z.enum(["inflow", "outflow", "rehearsal"]),
  amount: z.string(),
  title: z.string(),
});

export const cashflowDaySchema = z.object({
  date: z.string(),
  opening: z.string(),
  closing: z.string(),
  risk: z.boolean().optional(),
  events: z.array(cashflowEventSchema).default([]),
  expandable: z.boolean().default(true),
});

export type CashflowDay = z.infer<typeof cashflowDaySchema>;

export const agentUiBlockSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("text"),
    text: z.string(),
  }),
  z.object({
    type: z.literal("sources"),
    items: z.array(z.object({
      title: z.string().min(1),
      url: z.string().url().startsWith("https://"),
    })),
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
    id: z.string().optional(),
    documentId: z.number().optional(),
    version: z.number().optional(),
    documentHash: z.string().optional(),
    sourceOperation: z.object({ id: z.number(), date: z.string().optional() }).optional(),
    requisites: z.record(z.string()),
    needsConfirmation: z.boolean(),
  }),
  z.object({
    type: z.literal("payment_diff"),
    id: z.string().optional(),
    title: z.string().optional(),
    documentId: z.number().optional(),
    version: z.number().optional(),
    documentHash: z.string().optional(),
    sourceOperation: z.object({ id: z.number(), date: z.string().optional() }).optional(),
    needsConfirmation: z.boolean().default(true),
    fields: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        before: z.string().optional(),
        after: z.string(),
        source: z.string(),
        status: z.enum(["unchanged", "changed", "missing"]).default("unchanged"),
      }),
    ),
  }),
  z.object({
    type: z.literal("balance"),
    accounts: z.array(balanceSchema),
  }),
  z.object({
    type: z.literal("forecast"),
    id: z.string().optional(),
    horizonDays: z.number(),
    projectedBalance: z.string(),
    rationale: z.string(),
    facts: z.array(z.string()),
    assumptions: z.array(z.string()),
  }),
  z.object({
    type: z.literal("runway"),
    horizonDays: z.number().int().positive(),
    headline: z.string(),
    detail: z.string(),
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
    steps: z.array(z.string()).default([]),
    facts: z.array(agentExplainFactSchema).default([]),
    assumptions: z.array(z.string()).default([]),
    formula: z.string().optional(),
    gaps: z.array(z.string()).optional(),
    decision: z.string().optional(),
    clarifyReason: z.string().optional(),
    error: z.string().optional(),
    next: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal("trace"),
    title: z.string().optional(),
    steps: z.array(agentStepSchema),
  }),
  z.object({
    type: z.literal("counterparties"),
    selectionId: z.string().optional(),
    items: z.array(counterpartySchema),
  }),
  z.object({
    type: z.literal("document"),
    document: documentSchema,
  }),
  z.object({
    type: z.literal("actions"),
    title: z.string().optional(),
    buttons: z.array(agentUiButtonSchema),
  }),
  z.object({
    type: z.literal("chart"),
    id: z.string().optional(),
    title: z.string(),
    kind: z.enum(["bar", "line"]),
    series: z.array(z.object({ label: z.string(), value: z.number() })),
    unit: z.string().optional(),
  }),
  z.object({
    type: z.literal("calendar_cashflow"),
    id: z.string().optional(),
    title: z.string().optional(),
    month: z.string(),
    summary: z.string().optional(),
    collapsed: z.boolean().optional(),
    days: z.array(cashflowDaySchema),
  }),
  z.object({
    type: z.literal("rehearsal_controls"),
    id: z.string().optional(),
    title: z.string().optional(),
    amount: z.string(),
    date: z.string(),
    hint: z.string().optional(),
    minAmount: z.string().optional(),
    maxAmount: z.string().optional(),
    collapsed: z.boolean().optional(),
  }),
  z.object({
    type: z.literal("payment_rehearsal_demo"),
    amount: z.number(),
    date: z.string(),
    delayed: z.boolean(),
  }),
  z.object({
    type: z.literal("insight"),
    title: z.string(),
    severity: z.enum(["info", "warning", "critical"]).default("info"),
    body: z.string(),
    tags: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal("fraud_xray"),
    id: z.string().optional(),
    title: z.string(),
    counterparty: z.string(),
    amount: z.string(),
    iban: z.string(),
    riskLevel: z.enum(["low", "medium", "high"]),
    requiresManualAck: z.boolean().default(true),
    findings: z.array(z.object({
      field: z.string(),
      previous: z.string(),
      current: z.string(),
      severity: z.enum(["info", "warning", "critical"]),
      note: z.string(),
    })),
  }),
  z.object({
    type: z.literal("batch_queue"),
    id: z.string().optional(),
    title: z.string(),
    currentBalanceByn: z.number(),
    safetyFloorByn: z.number(),
    items: z.array(z.object({
      id: z.string(),
      counterparty: z.string(),
      purpose: z.string(),
      amountByn: z.number(),
      enabled: z.boolean(),
      note: z.string().optional(),
    })),
  }),
  z.object({
    type: z.literal("rescue_plans"),
    id: z.string().optional(),
    title: z.string(),
    gapDate: z.string(),
    gapAmountByn: z.number(),
    plans: z.array(z.object({
      id: z.string(),
      title: z.string(),
      subtitle: z.string(),
      impactLabel: z.string(),
      actionType: z.enum(["split", "shift", "overdraft"]),
      copyMessage: z.string().optional(),
      estimatedCostByn: z.number().optional(),
    })),
  }),
  z.object({
    type: z.literal("audit_receipt"),
    id: z.string().optional(),
    receiptId: z.string(),
    sha256: z.string(),
    timestamp: z.string(),
    prompt: z.string(),
    sources: z.array(z.string()),
    checks: z.array(z.object({
      label: z.string(),
      passed: z.boolean(),
    })),
    hallucinatedFields: z.literal(0),
    rawJson: z.string(),
  }),
  z.object({
    type: z.literal("memory_status"),
    id: z.string().optional(),
    action: z.enum(["saved", "blocked_injection", "list", "deleted"]),
    reason: z.string().optional(),
    blockedPattern: z.string().optional(),
    entries: z.array(z.object({
      key: z.string(),
      label: z.string(),
      value: z.string(),
      updatedAt: z.string(),
    })),
  }),
  z.object({
    type: z.literal("counterparty_profile"),
    id: z.string().optional(),
    name: z.string(),
    unp: z.string(),
    account: z.string(),
    bank: z.string(),
    bic: z.string(),
    totalPaidByn: z.string(),
    paymentsCount: z.number(),
    avgCheckByn: z.string(),
    lastPaymentDate: z.string().optional(),
    lastPaymentId: z.number().optional(),
    lastPaymentAmountByn: z.string().optional(),
    lastPurpose: z.string().optional(),
    ibanCheck: z.object({
      status: z.enum(["verified", "new_account", "changed"]),
      label: z.string(),
      matchedPayments: z.number(),
    }).optional(),
  }),
  z.object({
    type: z.literal("period_compare"),
    id: z.string().optional(),
    title: z.string(),
    currentLabel: z.string(),
    previousLabel: z.string(),
    currentTotalByn: z.string(),
    previousTotalByn: z.string(),
    deltaByn: z.string(),
    deltaPercent: z.number(),
    direction: z.enum(["up", "down", "flat"]),
    summary: z.string(),
    items: z.array(z.object({
      label: z.string(),
      currentByn: z.string(),
      previousByn: z.string(),
      deltaPercent: z.number(),
    })),
  }),
  z.object({
    type: z.literal("obligations_checklist"),
    id: z.string().optional(),
    title: z.string(),
    balanceByn: z.string(),
    totalObligationsByn: z.string(),
    coveragePercent: z.number(),
    shortfallByn: z.string().optional(),
    items: z.array(z.object({
      id: z.string(),
      title: z.string(),
      counterparty: z.string(),
      dueDate: z.string(),
      amountByn: z.string(),
      category: z.enum(["tax", "social", "rent", "supplier"]),
      status: z.enum(["covered", "tight", "shortfall"]),
      draftPrompt: z.string(),
    })),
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

export const demoFaultsSchema = z.object({
  api500: z.boolean().default(false),
  searchEmpty: z.boolean().default(false),
  slow: z.boolean().default(false),
});

export type DemoFaults = z.infer<typeof demoFaultsSchema>;

export const agentSessionSchema = z.object({
  id: z.string(),
  clientId: z.number(),
  status: z.enum(["active", "awaiting_confirm", "awaiting_otp", "closed"]),
  messages: z.array(agentMessageSchema),
  pendingDocumentId: z.number().nullable().optional(),
  pendingRecipientSelection: z.string().optional(),
  demoFaultsEnabled: z.boolean().optional(),
  demoFaults: demoFaultsSchema.optional(),
});

export type AgentSession = z.infer<typeof agentSessionSchema>;

export const agentUiActionRequestSchema = z.object({
  actionId: z.string(),
  payload: z.record(z.unknown()).optional(),
});

export type AgentUiActionRequest = z.infer<typeof agentUiActionRequestSchema>;
