import type { AgentUiBlock } from '@vadarod/shared';

export interface AiMessage {
  role: 'user' | 'assistant' | 'system';
  text: string;
}

export interface AiResponse {
  text: string;
  blocks: AgentUiBlock[];
  intent?: string;
  pendingDocumentId?: number | null;
  pendingAction?: string;
  explainSteps?: string[];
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
