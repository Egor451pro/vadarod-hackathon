import { z } from "zod";

export const currencySchema = z.object({
  code: z.string(),
  alphaCode: z.string(),
});

export const balanceSchema = z.object({
  accountNumber: z.string(),
  clientId: z.number(),
  currency: currencySchema,
  /** Available = ledger - reserved (spendable). */
  balance: z.string(),
  /** Ledger / book balance before pending reserves. */
  ledger: z.string().optional(),
  /** Amount held for accepted-but-not-executed payments. */
  reserved: z.string().optional(),
  /** Alias of spendable balance (same as `balance`). */
  available: z.string().optional(),
});

export const counterpartySchema = z.object({
  counterparty_id: z.string(),
  name: z.string(),
  unp: z.string(),
  account: z.string(),
  bank: z.string(),
  bic: z.string(),
});

export const clientTypeSchema = z
  .object({
    id: z.number().nullable(),
    nameShort: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
  })
  .nullable()
  .optional();

export const clientSchema = z.object({
  id: z.number(),
  name: z.string(),
  unp: z.string(),
  branch: z
    .object({
      id: z.number().nullable().optional(),
      bic: z.string().nullable().optional(),
      nameBic: z.string().nullable().optional(),
    })
    .optional(),
  type: clientTypeSchema,
  lawAddress: z
    .object({
      address: z.string().optional(),
      country: z.string().optional(),
      region: z.string().optional(),
      zip: z.string().optional(),
    })
    .optional(),
  contacts: z
    .object({
      chiefName: z.string().optional(),
      chiefPhone: z.string().optional(),
    })
    .optional(),
  accounts: z.array(z.string()),
});

export type Client = z.infer<typeof clientSchema>;
export type Counterparty = z.infer<typeof counterpartySchema>;
export type AccountBalance = z.infer<typeof balanceSchema>;
