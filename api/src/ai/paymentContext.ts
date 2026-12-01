import { z } from 'zod';
import { detectIntent, extractPaymentParams, type ParsedPaymentRequest } from './nlu.js';

const prefix = 'payment-details:';
const draftDetails = z.object({
  amount: z.number().finite().positive().nullable(),
  recipientHint: z.string().optional(),
  purpose: z.string().optional(),
});

export function rememberPaymentDetails({ amount, recipientHint, purpose }: ParsedPaymentRequest) {
  return prefix + JSON.stringify({ amount, recipientHint, purpose });
}

export function getPaymentFollowup(action: string | null | undefined, text: string): ParsedPaymentRequest | undefined {
  if (!action?.startsWith(prefix) || detectIntent(text) !== 'clarify' || (/[?]/u.test(text) || /^\s*(?:не|как|можно|могу|отмен[аи])(?:\s|$)/iu.test(text))) return undefined;
  let previous: z.infer<typeof draftDetails>;
  try {
    previous = draftDetails.parse(JSON.parse(action.slice(prefix.length)));
  } catch {
    return undefined;
  }

  const reply = text.trim().replace(/[.!…]+$/u, '').trim();
  const parsed = extractPaymentParams(reply);
  const spokenAmount = previous.amount === null && parsed.amount === null && /^\p{L}+(?:\s+\p{L}+)*$/u.test(reply)
    ? extractPaymentParams(reply + ' рублей')
    : undefined;
  if (spokenAmount && !spokenAmount.recipientHint && spokenAmount.amount !== null) {
    return { ...previous, amount: spokenAmount.amount, amountRaw: spokenAmount.amountRaw };
  }
  if (previous.amount === null && parsed.amount !== null) {
    return {
      amount: parsed.amount,
      amountRaw: parsed.amountRaw,
      recipientHint: previous.recipientHint ?? parsed.recipientHint,
      purpose: parsed.purpose ?? previous.purpose,
    };
  }
  if (!previous.recipientHint && parsed.amount === null && parsed.recipientHint &&
      /^(?:[\p{L}\p{N}«»".'’\-]+\s+){0,5}[\p{L}\p{N}«»".'’\-]+$/u.test(reply)) {
    return { ...previous, recipientHint: parsed.recipientHint };
  }
}

export function requestedRecipientAccount(text: string): string | undefined {
  const reply = text.trim().replace(/[.!…]+$/u, '');
  const iban = /^(?:выбираю сч[её]т\s+)?([a-z]{2}(?:\s*[a-z0-9]){26})$/iu.exec(reply)?.[1];
  if (iban) return iban.replace(/\s/g, '').toUpperCase();
  return /^(?:(?:выбираю\s+)?(?:сч[её]т|последние цифры|на|оканчивается на)\s+)?([0-9]{4}|[0-9](?:\s+[0-9]){3})$/iu
    .exec(reply)?.[1]?.replace(/\s/g, '');
}

export function findSelectedAccount<T extends { account: string }>(candidates: T[], account: string): T | undefined {
  const matching = candidates.filter((candidate) =>
    account.length === 4 ? candidate.account.endsWith(account) : candidate.account === account);
  return matching.length === 1 ? matching[0] : undefined;
}
