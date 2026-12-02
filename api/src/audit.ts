import { createHash } from 'node:crypto';
import { desc } from 'drizzle-orm';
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

/** Mask IBAN-like tokens in audit payloads (BY**…last4). */
export function maskIban(value: string): string {
  const compact = value.replace(/\s+/g, '');
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,}$/i.test(compact)) return value;
  const upper = compact.toUpperCase();
  return `${upper.slice(0, 2)}**${'*'.repeat(Math.max(0, upper.length - 6))}${upper.slice(-4)}`;
}

export function maskAuditValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return value.replace(/\b([A-Z]{2}\d{2}[A-Z0-9]{10,})\b/gi, (m) => maskIban(m));
  }
  if (Array.isArray(value)) return value.map(maskAuditValue);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = maskAuditValue(v);
    }
    return out;
  }
  return value;
}

function rowHash(params: {
  prevHash: string;
  clientId: number | null;
  action: string;
  objectType: string | null;
  objectId: string | null;
  result: string;
  requestId: string | null;
  meta: unknown;
}): string {
  const payload = JSON.stringify({
    prevHash: params.prevHash,
    clientId: params.clientId,
    action: params.action,
    objectType: params.objectType,
    objectId: params.objectId,
    result: params.result,
    requestId: params.requestId,
    meta: params.meta ?? null,
  });
  return createHash('sha256').update(payload).digest('hex');
}

export async function writeAudit(entry: AuditEntry): Promise<void> {
  try {
    const [last] = await db
      .select({ hash: auditLog.hash })
      .from(auditLog)
      .orderBy(desc(auditLog.id))
      .limit(1);
    const prevHash = last?.hash ?? 'GENESIS';
    const maskedMeta = maskAuditValue(entry.meta ?? null);
    const hash = rowHash({
      prevHash,
      clientId: entry.clientId ?? null,
      action: entry.action,
      objectType: entry.objectType ?? null,
      objectId: entry.objectId ?? null,
      result: entry.result,
      requestId: entry.requestId ?? null,
      meta: maskedMeta,
    });
    await db.insert(auditLog).values({
      clientId: entry.clientId ?? null,
      action: entry.action,
      objectType: entry.objectType ?? null,
      objectId: entry.objectId ?? null,
      result: entry.result,
      requestId: entry.requestId ?? null,
      meta: maskedMeta as null,
      prevHash,
      hash,
    });
  } catch (err) {
    console.error('[audit] write error:', err);
  }
}

export async function verifyAuditChain(limit = 500): Promise<{
  ok: boolean;
  checked: number;
  brokenAt?: number;
  lastHash?: string | null;
}> {
  const rows = await db
    .select()
    .from(auditLog)
    .orderBy(auditLog.id)
    .limit(limit);
  let prev = 'GENESIS';
  for (const row of rows) {
    const expected = rowHash({
      prevHash: prev,
      clientId: row.clientId,
      action: row.action,
      objectType: row.objectType,
      objectId: row.objectId,
      result: row.result ?? '',
      requestId: row.requestId,
      meta: row.meta,
    });
    if (!row.hash || row.hash !== expected || (row.prevHash ?? 'GENESIS') !== prev) {
      return { ok: false, checked: rows.length, brokenAt: row.id, lastHash: row.hash };
    }
    prev = row.hash;
  }
  return { ok: true, checked: rows.length, lastHash: rows.at(-1)?.hash ?? null };
}

export async function exportAuditJsonl(limit = 500): Promise<string> {
  const rows = await db
    .select()
    .from(auditLog)
    .orderBy(desc(auditLog.id))
    .limit(limit);
  return rows
    .reverse()
    .map((row) => JSON.stringify(maskAuditValue({
      id: row.id,
      createdAt: row.createdAt,
      clientId: row.clientId,
      action: row.action,
      objectType: row.objectType,
      objectId: row.objectId,
      result: row.result,
      requestId: row.requestId,
      meta: row.meta,
      hash: row.hash,
      prevHash: row.prevHash,
    })))
    .join('\n');
}
