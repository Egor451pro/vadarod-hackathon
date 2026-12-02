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
  rehearsal?: { amount: number; date: string; title?: string };
  text: string;
  blocks: AgentUiBlock[];
  intent?: string;
  pendingDocumentId?: number | null;
  pendingAction?: string;
  explainSteps?: string[];
  includeInflows?: boolean;
  bankFailure?: { operation: string; statusCode: number };
}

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
  /** One-shot /bank-500 slash command. */
  simulateBankError?: number;
  /** Session-scoped jury panel faults (DEMO_MODE). */
  demoFaults?: DemoFaultFlags | null;
}

export interface AiProvider {
  respond(ctx: AiContext, userMessage: string): Promise<AiResponse>;
  /** Erica-style opener: called on session create without waiting for user text. */
  proactiveOpen(ctx: AiContext): Promise<AiResponse>;
}
