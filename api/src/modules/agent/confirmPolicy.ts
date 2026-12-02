import { isConfirmText as matchConfirmPhrase } from './confirmText.js';

/** Confirm policy B: text «да» allowed when flag is true; A when false (button only). */
export function textConfirmAllowed(confirmTextEnabled: boolean): boolean {
  return confirmTextEnabled;
}

export function classifyConfirmAttempt(params: {
  confirmTextEnabled: boolean;
  via: 'message' | 'confirm' | 'ui-action';
  text?: string;
  sessionStatus: string;
  hasPendingDocument: boolean;
}): 'proceed' | 'idempotent_otp' | 'button_only' | 'no_pending' | 'ignore' {
  const { confirmTextEnabled, via, text, sessionStatus, hasPendingDocument } = params;
  if (!hasPendingDocument && sessionStatus !== 'awaiting_otp') return 'no_pending';
  if (sessionStatus === 'awaiting_otp') return 'idempotent_otp';
  if (via === 'message') {
    if (!text || !matchConfirmPhrase(text)) return 'ignore';
    if (!textConfirmAllowed(confirmTextEnabled)) return 'button_only';
  }
  return 'proceed';
}
