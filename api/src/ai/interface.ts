import type { AgentUiBlock } from '@vadarod/shared';
export const historyMessageLimit = 30;

export interface AiMessage {
  role: 'user' | 'assistant' | 'system';
  text: string;
}

export interface AiResponse {
  preserveLastResult?: boolean;
  monthlyExpense?: number;
  monthlyStart?: string;
  riskExplanation?: string;
  rehearsal?: { amount: string; date: string; title?: string };
  text: string;
  blocks: AgentUiBlock[];
  intent?: string;
  pendingDocumentId?: number | null;
  pendingAction?: string;
  explainSteps?: string[];
  includeInflows?: boolean;
  bankFailure?: { operation: string; statusCode: number };
  /** Real HTTP `/api/v1` calls made during this turn (when authToken wired). */
  bankHttpCalls?: BankHttpCall[];
  /** LLM / router calls for audit accordion (no secrets, truncated prompts). */
  llmCalls?: LlmCallAudit[];
}

export type LlmCallAudit = {
  purpose: string;
  provider: string;
  model?: string;
  endpoint?: string;
  status?: number;
  ms?: number;
  promptPreview?: string;
  toolCall?: string;
};

export type BankHttpCall = {
  method: string;
  path: string;
  requestId: string;
  status: number;
  ms: number;
};

export type DemoFaultFlags = {
  api500?: boolean;
  searchEmpty?: boolean;
  slow?: boolean;
};

export interface AiContext {
  clientId: number;
  sessionId: string;
  history: AiMessage[];
  lastResult?: { monthlyExpense?: number; monthlyStart?: string; riskExplanation?: string; rehearsal?: AiResponse['rehearsal']; intent?: string | null; horizonDays?: number; includeInflows?: boolean; steps?: string[]; facts?: string[]; assumptions?: string[] } | null;
  pendingDocumentId?: number | null;
  pendingAction?: string | null;
  /** User session JWT — when set, DemoAiProvider uses HTTP `/api/v1` bank client. */
  authToken?: string;
  /** One-shot /bank-500 slash command. */
  simulateBankError?: number;
  /** Session-scoped jury panel faults (DEMO_MODE). */
  demoFaults?: DemoFaultFlags | null;
  /** Live SSE / UI: each bank HTTP call (or db_fallback) during the turn. */
  onBankCall?: (call: BankHttpCall) => void;
}

export interface AiProvider {
  respond(ctx: AiContext, userMessage: string): Promise<AiResponse>;
  /** Erica-style opener: called on session create without waiting for user text. */
  proactiveOpen(ctx: AiContext): Promise<AiResponse>;
}
