import { db } from './db/client.js';
import { auditLog } from './db/schema.js';

export interface AuditEntry {
  clientId?: number;
  action: string;
  objectType?: string;
  objectId?: string;
  result: 'ok' | 'error' | 'blocked';
  requestId?: string;
  meta?: unknown;
}

export async function writeAudit(entry: AuditEntry): Promise<void> {
  try {
    await db.insert(auditLog).values({
      clientId: entry.clientId ?? null,
      action: entry.action,
      objectType: entry.objectType ?? null,
      objectId: entry.objectId ?? null,
      result: entry.result,
      requestId: entry.requestId ?? null,
      meta: (entry.meta ?? null) as null,
    });
  } catch (err) {
    // audit failures must never crash the main request
    console.error('[audit] write error:', err);
  }
}
