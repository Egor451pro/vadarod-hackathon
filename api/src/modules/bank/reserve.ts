import { and, eq } from 'drizzle-orm';
import { fromKop, toKop } from '@vadarod/shared';
import { db } from '../../db/client.js';
import { accounts } from '../../db/schema.js';

function attr(attributes: Array<{ enumName: string; value: string }>, name: string): string {
  return attributes.find((a) => a.enumName === name)?.value ?? '';
}

/** Move payment amount into account.reserved (ledger unchanged). */
export async function reservePaymentAmount(params: {
  clientId: number;
  attributes: Array<{ enumName: string; value: string }>;
}): Promise<boolean> {
  const iban = attr(params.attributes, 'COMMON_COLUMNS_CUSTOMER_ACCOUNT');
  const amount = attr(params.attributes, 'COMMON_COLUMNS_AMOUNT');
  if (!iban || !amount) return false;
  const [row] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.clientId, params.clientId), eq(accounts.iban, iban)))
    .limit(1);
  if (!row) return false;
  const nextReserved = fromKop(toKop(row.reserved) + toKop(amount));
  await db
    .update(accounts)
    .set({ reserved: nextReserved })
    .where(and(eq(accounts.clientId, params.clientId), eq(accounts.iban, iban)));
  return true;
}

/** ABS settle: debit ledger and release reserve for a payment amount. */
export async function settleReservedPayment(params: {
  clientId: number;
  attributes: Array<{ enumName: string; value: string }>;
}): Promise<boolean> {
  const iban = attr(params.attributes, 'COMMON_COLUMNS_CUSTOMER_ACCOUNT');
  const amount = attr(params.attributes, 'COMMON_COLUMNS_AMOUNT');
  if (!iban || !amount) return false;
  const [row] = await db
    .select()
    .from(accounts)
    .where(and(eq(accounts.clientId, params.clientId), eq(accounts.iban, iban)))
    .limit(1);
  if (!row) return false;
  const pay = toKop(amount);
  const nextLedger = fromKop(toKop(row.balance) - pay);
  const nextReserved = fromKop(Math.max(0, toKop(row.reserved) - pay));
  await db
    .update(accounts)
    .set({ balance: nextLedger, reserved: nextReserved })
    .where(and(eq(accounts.clientId, params.clientId), eq(accounts.iban, iban)));
  return true;
}

export function availableBalance(ledger: string, reserved: string): string {
  return fromKop(toKop(ledger) - toKop(reserved));
}
