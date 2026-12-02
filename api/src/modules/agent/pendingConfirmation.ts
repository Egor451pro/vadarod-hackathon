import { createHash } from 'node:crypto';

export const DEFAULT_CONFIRM_TTL_MS = 15 * 60 * 1000;

export type PendingConfirmationState =
  | 'awaiting'
  | 'submitting'
  | 'accepted'
  | 'cancelled'
  | 'expired';

export type PendingConfirmation = {
  documentId: number;
  version: number;
  documentHash: string;
  expiresAt: string;
  state: PendingConfirmationState;
  sessionId: string;
  clientId: number;
};

export type ConfirmAttr = { enumName: string; value: string };

/** Stable hash over sorted payment attributes (ignores doc number/reference churn). */
export function hashDocumentAttributes(attributes: ConfirmAttr[]): string {
  const normalized = attributes
    .filter(({ enumName }) =>
      enumName !== 'COMMON_COLUMNS_DOC_NUMBER' && enumName !== 'COMMON_COLUMNS_DOC_REFERENCE',
    )
    .map(({ enumName, value }) => ({ enumName, value: String(value).trim() }))
    .sort((a, b) => a.enumName.localeCompare(b.enumName));
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

export function createPendingConfirmation(params: {
  documentId: number;
  version?: number;
  attributes: ConfirmAttr[];
  sessionId: string;
  clientId: number;
  now?: Date;
  ttlMs?: number;
}): PendingConfirmation {
  const now = params.now ?? new Date();
  const ttlMs = params.ttlMs ?? DEFAULT_CONFIRM_TTL_MS;
  return {
    documentId: params.documentId,
    version: params.version ?? 1,
    documentHash: hashDocumentAttributes(params.attributes),
    expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
    state: 'awaiting',
    sessionId: params.sessionId,
    clientId: params.clientId,
  };
}

export type ConfirmGateResult =
  | { ok: true; pending: PendingConfirmation }
  | { ok: false; code: 'EXPIRED' | 'STALE' | 'WRONG_DOCUMENT' | 'MISSING'; reason: string };

export function evaluatePendingConfirmation(params: {
  pending: PendingConfirmation | null | undefined;
  documentId: number;
  attributes: ConfirmAttr[];
  now?: Date;
}): ConfirmGateResult {
  const { pending, documentId, attributes } = params;
  const now = params.now ?? new Date();
  if (!pending) {
    return { ok: false, code: 'MISSING', reason: 'Нет привязанного подтверждения черновика.' };
  }
  if (pending.documentId !== documentId) {
    return { ok: false, code: 'WRONG_DOCUMENT', reason: 'Подтверждение относится к другому документу.' };
  }
  if (pending.state === 'expired' || Date.parse(pending.expiresAt) <= now.getTime()) {
    return { ok: false, code: 'EXPIRED', reason: 'Время подтверждения истекло. Подготовьте платёж заново.' };
  }
  const currentHash = hashDocumentAttributes(attributes);
  if (currentHash !== pending.documentHash) {
    return {
      ok: false,
      code: 'STALE',
      reason: 'Реквизиты черновика изменились после подготовки. Подтверждение отклонено.',
    };
  }
  return { ok: true, pending };
}
