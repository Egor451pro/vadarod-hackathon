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
}

export interface AiContext {
  clientId: number;
  sessionId: string;
  history: AiMessage[];
  pendingDocumentId?: number | null;
  pendingAction?: string | null;
  simulateBankError?: number;
}

export interface AiProvider {
  respond(ctx: AiContext, userMessage: string): Promise<AiResponse>;
  /** Erica-style opener: called on session create without waiting for user text. */
  proactiveOpen(ctx: AiContext): Promise<AiResponse>;
}
