import { and, eq, lt } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { documents } from '../../db/schema.js';
import { config } from '../../config.js';
import { settleReservedPayment } from '../bank/reserve.js';

/**
 * ABS worker: 17020 (accepted/reserved) → 17041 (executed) after ABS_DELAY_SECONDS.
 * Settles ledger + releases reserve.
 */
export function startOperatorBackground(intervalMs?: number): NodeJS.Timeout {
  const delayMs = (config.ABS_DELAY_SECONDS || 5) * 1000;
  const tickMs = intervalMs ?? Math.min(5000, Math.max(1000, delayMs));
  return setInterval(async () => {
    try {
      const cutoff = new Date(Date.now() - delayMs);
      const ready = await db
        .select()
        .from(documents)
        .where(and(eq(documents.statusId, 17020), lt(documents.acceptedAt, cutoff)));

      for (const doc of ready) {
        const attrs = (doc.attributes as Array<{ enumName: string; value: string }>) ?? [];
        await settleReservedPayment({ clientId: doc.clientId, attributes: attrs });
        await db
          .update(documents)
          .set({
            statusId: 17041,
            statusName: 'Исполнен',
            statusColor: '#21A19A',
            statusIcon: 'Success',
            acceptedAt: null,
          })
          .where(and(eq(documents.id, doc.id), eq(documents.statusId, 17020)));
      }

      if (ready.length > 0) {
        console.log(`[operator] ABS settled ${ready.length} document(s):`, ready.map((r) => r.id));
      }

      const { runDuePaymentRules } = await import('../bank/rules.js');
      const rulesCreated = await runDuePaymentRules();
      if (rulesCreated > 0) {
        console.log(`[operator] payment rules materialized ${rulesCreated} draft(s)`);
      }
    } catch (err) {
      console.error('[operator] Background promotion error:', err);
    }
  }, tickMs);
}
