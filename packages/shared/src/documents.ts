import { z } from "zod";

export const documentStatusIds = {
  draft: 0,
  readyToSign: 17010,
  awaitingSecondSign: 17015,
  acceptedByBank: 17020,
  executed: 17041,
  rejected: 17050,
} as const;

export const documentStatusSchema = z.object({
  id: z.number(),
  name: z.string(),
  businessDescription: z.string().optional(),
  iconName: z.string().optional(),
  statusColor: z.string().optional(),
});

export const attributeSchema = z.object({
  enumName: z.string(),
  value: z.string(),
});

export const documentSchema = z.object({
  id: z.number(),
  docType: z.literal("PAYDOCBY"),
  attributes: z.array(attributeSchema),
  status: documentStatusSchema,
  customerCreatorId: z.number().optional(),
  postClientCreatorId: z.number().optional(),
  serviceType: z.enum(["MOBILE_CLIENT", "INTERNET_CLIENT"]).optional(),
  isFavorite: z.boolean().optional(),
});

export type BankDocument = z.infer<typeof documentSchema>;
export type DocumentAttribute = z.infer<typeof attributeSchema>;

export function attrMap(attributes: DocumentAttribute[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of attributes) out[a.enumName] = a.value;
  return out;
}
