import { toKop } from '@vadarod/shared';
import { ApiError } from '../../errors.js';
import { config } from '../../config.js';
import { isValidIban, isValidUnp, quarantinePaymentPurpose } from './guard.js';

export function validatePaymentAttributes(
  attributes: { enumName: string; value: string }[],
  ready: boolean,
) {
  const amounts = attributes.filter(({ enumName }) => enumName === 'COMMON_COLUMNS_AMOUNT');
  if ((ready && !amounts.length) || amounts.some(({ value }) => {
    const amount = value.trim().replace(',', '.');
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount)) return true;
    return toKop(amount) <= 0;
  })) {
    throw new ApiError('VALIDATION_ERROR', 'Укажите сумму платежа больше нуля с точностью до копеек');
  }
  if (ready && !attributes.some(({ enumName, value }) =>
    enumName === 'COMMON_COLUMNS_CONTRAGENT' && value.trim(),
  )) {
    throw new ApiError('VALIDATION_ERROR', 'Укажите получателя платежа');
  }

  if (!ready) return;

  const iban = attributes.find((a) => a.enumName === 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT')?.value?.trim();
  if (iban && !isValidIban(iban)) {
    throw new ApiError('VALIDATION_ERROR', `Некорректный IBAN получателя (mod97): ${iban}`, {
      code: 'INVALID_IBAN',
    });
  }
  const unp = attributes.find((a) => a.enumName === 'COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER')?.value?.trim();
  if (unp) {
    if (!/^\d{9}$/.test(unp)) {
      throw new ApiError('VALIDATION_ERROR', `УНП получателя должен состоять из 9 цифр: ${unp}`, {
        code: 'INVALID_UNP',
      });
    }
    // Synthetic seed UNPs often fail checksum; hard-fail only outside DEMO_MODE.
    if (!config.DEMO_MODE && !isValidUnp(unp)) {
      throw new ApiError('VALIDATION_ERROR', `Некорректный УНП получателя: ${unp}`, {
        code: 'INVALID_UNP',
      });
    }
  }
  const purposeIdx = attributes.findIndex((a) => a.enumName === 'PAYMENT_PURPOSE');
  if (purposeIdx >= 0) {
    const q = quarantinePaymentPurpose(attributes[purposeIdx]!.value);
    if (q.quarantined) attributes[purposeIdx]!.value = q.safePurpose;
  }
}
