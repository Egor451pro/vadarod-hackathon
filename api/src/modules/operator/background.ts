import { and, eq, lt } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { documents } from '../../db/schema.js';

/**
 * Background operator: promotes documents from status 17020 (Принят банком)
 * to status 17041 (Исполнен) after they have been accepted for more than 5 seconds.
 */
export function startOperatorBackground(intervalMs = 5000): NodeJS.Timeout {
  return setInterval(async () => {
    try {
      const fiveSecondsAgo = new Date(Date.now() - 5000);
      const result = await db
        .update(documents)
        .set({
          statusId: 17041,
          statusName: 'Исполнен',
          statusColor: '#21A19A',
          statusIcon: 'Success',
          acceptedAt: null,
        })
        .where(
          and(
            eq(documents.statusId, 17020),
            lt(documents.acceptedAt, fiveSecondsAgo),
          ),
        )
        .returning({ id: documents.id });

      if (result.length > 0) {
        console.log(`[operator] Promoted ${result.length} document(s) to Исполнен:`, result.map((r) => r.id));
      }
    } catch (err) {
      console.error('[operator] Background promotion error:', err);
    }
  }, intervalMs);
}
