/**
 * Re-check LLM slots against the user utterance (parity with vadarod_hack _verify_model_slots).
 * Hallucinated amounts / UNP / IBAN that do not appear in the text are dropped;
 * scripted extract wins.
 */
import { fromKop, toKop } from '@vadarod/shared';
import { extractAmount, extractPaymentParams } from './nlu.js';

export type ModelSlots = {
  amount?: string | number | null;
  unp?: string | null;
  iban?: string | null;
  recipient?: string | null;
  recipientHint?: string | null;
};

export type VerifiedSlots = {
  amount: number | null;
  amountRaw?: string;
  unp?: string;
  iban?: string;
  recipientHint?: string;
};

function compact(text: string) {
  return text.replace(/\s+/g, '');
}

export function verifyModelSlots(message: string, model: ModelSlots): VerifiedSlots {
  const scripted = extractPaymentParams(message);
  const scriptedAmount = extractAmount(message);
  const out: VerifiedSlots = {
    amount: scripted.amount,
    amountRaw: scripted.amountRaw,
    recipientHint: scripted.recipientHint,
  };

  const modelAmt = model.amount;
  if (modelAmt !== undefined && modelAmt !== null && modelAmt !== '') {
    const modelStr = typeof modelAmt === 'number' ? String(modelAmt) : String(modelAmt);
    const real = scriptedAmount;
    if (
      real.amount === null
      || !real.raw
      || toKop(real.raw.replace(',', '.')) !== toKop(modelStr.replace(',', '.'))
    ) {
      // drop hallucinated amount; keep scripted if any
      out.amount = scripted.amount;
      out.amountRaw = scripted.amountRaw;
    } else {
      out.amount = real.amount;
      out.amountRaw = real.raw;
    }
  }

  const compactMsg = compact(message);
  if (model.unp && compactMsg.includes(compact(String(model.unp)))) {
    out.unp = String(model.unp);
  }
  if (model.iban && compactMsg.toUpperCase().includes(compact(String(model.iban)).toUpperCase())) {
    out.iban = String(model.iban);
  }

  const hint = model.recipientHint ?? model.recipient;
  if (hint && message.toLowerCase().includes(String(hint).toLowerCase())) {
    out.recipientHint = String(hint);
  } else if (scripted.recipientHint) {
    out.recipientHint = scripted.recipientHint;
  }

  return out;
}
