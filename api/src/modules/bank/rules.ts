import { and, eq, lte } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { documents, paymentRuleRuns, paymentRules } from '../../db/schema.js';
import { minskIsoDay } from '../../ai/dates.js';
import { withNextDocumentId } from './sign.js';

export type RuleInput = {
  clientId: number;
  title: string;
  amount: string;
  counterpartyName: string;
  account: string;
  purpose?: string;
  intervalDays?: number;
  nextDate: string;
};

export async function listRules(clientId: number) {
  return db.select().from(paymentRules).where(eq(paymentRules.clientId, clientId));
}

export async function createRule(input: RuleInput) {
  const [row] = await db.insert(paymentRules).values({
    clientId: input.clientId,
    title: input.title,
    amount: input.amount,
    counterpartyName: input.counterpartyName,
    account: input.account,
    purpose: input.purpose ?? 'Оплата по правилу',
    intervalDays: input.intervalDays ?? 30,
    nextDate: input.nextDate,
    active: true,
  }).returning();
  return row!;
}

export async function setRuleActive(clientId: number, ruleId: number, active: boolean) {
  const [row] = await db.update(paymentRules)
    .set({ active })
    .where(and(eq(paymentRules.id, ruleId), eq(paymentRules.clientId, clientId)))
    .returning();
  return row ?? null;
}

function addDaysIso(date: string, days: number) {
  const ms = Date.parse(date + 'T12:00:00Z') + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Materialize due active rules into draft documents (status 17010). */
export async function runDuePaymentRules(today = minskIsoDay(new Date())): Promise<number> {
  const due = await db.select().from(paymentRules)
    .where(and(eq(paymentRules.active, true), lte(paymentRules.nextDate, today)));

  let created = 0;
  for (const rule of due) {
    const existing = await db.select().from(paymentRuleRuns)
      .where(and(eq(paymentRuleRuns.ruleId, rule.id), eq(paymentRuleRuns.runDate, rule.nextDate)))
      .limit(1);
    if (existing[0]) {
      await db.update(paymentRules)
        .set({ nextDate: addDaysIso(rule.nextDate, rule.intervalDays) })
        .where(eq(paymentRules.id, rule.id));
      continue;
    }

    const doc = await withNextDocumentId(async (documentId, tx) => {
      const [row] = await tx.insert(documents).values({
        id: documentId,
        clientId: rule.clientId,
        docType: 'PAYDOCBY',
        statusId: 17010,
        statusName: 'Черновик',
        statusColor: '#9E9E9E',
        statusIcon: 'Draft',
        attributes: [
          { enumName: 'COMMON_COLUMNS_AMOUNT', value: rule.amount },
          { enumName: 'COMMON_COLUMNS_CONTRAGENT', value: rule.counterpartyName },
          { enumName: 'COMMON_COLUMNS_CUSTOMER_ACCOUNT', value: rule.account },
          { enumName: 'PAYMENT_PURPOSE', value: rule.purpose },
          { enumName: 'COMMON_COLUMNS_DOC_NUMBER', value: `RULE-${rule.id}` },
          { enumName: 'COMMON_COLUMNS_DOC_REFERENCE', value: `RULE-${rule.id}-${rule.nextDate}` },
        ],
      }).returning({ id: documents.id });
      return row!;
    });

    await db.insert(paymentRuleRuns).values({
      ruleId: rule.id,
      runDate: rule.nextDate,
      documentId: doc.id,
    });

    await db.update(paymentRules)
      .set({ nextDate: addDaysIso(rule.nextDate, rule.intervalDays) })
      .where(eq(paymentRules.id, rule.id));
    created += 1;
  }
  return created;
}
