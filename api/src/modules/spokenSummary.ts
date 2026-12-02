import { spokenMoney } from './spokenNumbers.js';

/** Preserve the reply and expand currency amounts for Russian pronunciation. */
export function prepareSpeechText(text: string): string {
  return text.replace(
    /(?<![\p{L}\d.,])([−-]?(?:\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,3}|\d{1,12})(?:[.,]\d{1,2})?)\s*BYN(?!\p{L})/giu,
    (_, amount: string) => spokenMoney(amount),
  );
}
