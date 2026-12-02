import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { agentSessions, documents } from '../../db/schema.js';
import { ApiError } from '../../errors.js';
import { config } from '../../config.js';
import { reservePaymentAmount } from './reserve.js';

const SIGNABLE_STATUS_IDS = [0, 17010] as const;

/** Fail closed outside DEMO_MODE; in demo only accept fixed OTP `000000`. */
export function assertDemoOtp(code: string | undefined): void {
  if (!config.DEMO_MODE) {
    throw new ApiError(
      'OTP_INVALID',
      'Реальный OTP не подключён. Для демо включите DEMO_MODE=true.',
    );
  }
  if (code !== '000000') {
    throw new ApiError('OTP_INVALID', 'Неверный OTP. В DEMO_MODE используйте «000000»');
  }
}

export async function requireAgentAwaitingOtp(clientId: number, documentId: number) {
  const rows = await db
    .select()
    .from(agentSessions)
    .where(
      and(
        eq(agentSessions.clientId, clientId),
        eq(agentSessions.pendingDocumentId, documentId),
        eq(agentSessions.status, 'awaiting_otp'),
      ),
    )
    .limit(1);

  if (!rows[0]) {
    throw new ApiError(
      'CONFIRMATION_REQUIRED',
      'Подписание доступно только после явного confirm в сессии агента (статус awaiting_otp).',
    );
  }
  return rows[0];
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Allocate the next document id under an advisory lock (hold until insert commits). */
export async function withNextDocumentId<T>(
  fn: (documentId: number, tx: Tx) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(872014)`);
    const maxId = await tx.execute(
      sql`SELECT COALESCE(MAX(id), 20095221) + 1 AS nid FROM documents`,
    );
    const documentId = Number((maxId.rows[0] as { nid: string | number }).nid);
    return fn(documentId, tx);
  });
}

export type SignedDocument = {
  id: number;
  statusId: number;
  statusName: string;
  attributes: Array<{ enumName: string; value: string }>;
  acceptedAt: Date;
};

/**
 * Conditionally promote a draft to «Принят банком».
 * Returns null if the document is no longer signable (TOCTOU-safe).
 */
export async function signDocumentToAccepted(params: {
  documentId: number;
  clientId: number;
}): Promise<SignedDocument | null> {
  const now = new Date();
  const dateReceivedStr = `${now.getDate().toString().padStart(2, '0')}.${(now.getMonth() + 1)
    .toString()
    .padStart(2, '0')}.${now.getFullYear()} ${now.toTimeString().slice(0, 8)}`;

  const rows = await db
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.id, params.documentId),
        eq(documents.clientId, params.clientId),
      ),
    );

  if (!rows[0]) return null;
  if (!SIGNABLE_STATUS_IDS.includes(rows[0].statusId as 0 | 17010)) return null;

  const attrs = (rows[0].attributes as Array<{ enumName: string; value: string }>) ?? [];
  const updatedAttrs = attrs.filter((a) => a.enumName !== 'COMMON_COLUMNS_DATE_RECEIVED');
  updatedAttrs.push({ enumName: 'COMMON_COLUMNS_DATE_RECEIVED', value: dateReceivedStr });

  const [updated] = await db
    .update(documents)
    .set({
      statusId: 17020,
      statusName: 'Принят банком',
      statusColor: '#2196F3',
      statusIcon: 'Received',
      attributes: updatedAttrs,
      acceptedAt: now,
    })
    .where(
      and(
        eq(documents.id, params.documentId),
        eq(documents.clientId, params.clientId),
        inArray(documents.statusId, [...SIGNABLE_STATUS_IDS]),
      ),
    )
    .returning();

  if (!updated) return null;

  await reservePaymentAmount({ clientId: params.clientId, attributes: updatedAttrs });

  return {
    id: updated.id,
    statusId: updated.statusId,
    statusName: updated.statusName,
    attributes: updatedAttrs,
    acceptedAt: now,
  };
}

export async function rejectSignableDocument(params: {
  documentId: number;
  clientId: number;
}): Promise<boolean> {
  const updated = await db
    .update(documents)
    .set({
      statusId: 17050,
      statusName: 'Отклонён',
      statusColor: '#E53935',
      statusIcon: 'Reject',
    })
    .where(
      and(
        eq(documents.id, params.documentId),
        eq(documents.clientId, params.clientId),
        inArray(documents.statusId, [...SIGNABLE_STATUS_IDS]),
      ),
    )
    .returning({ id: documents.id });

  return Boolean(updated[0]);
}
