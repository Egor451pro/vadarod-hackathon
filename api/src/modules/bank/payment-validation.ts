import { ApiError } from '../../errors.js';

export function validatePaymentAttributes(
  attributes: { enumName: string; value: string }[],
  ready: boolean,
) {
  const amounts = attributes.filter(({ enumName }) => enumName === 'COMMON_COLUMNS_AMOUNT');
  if ((ready && !amounts.length) || amounts.some(({ value }) => {
    const amount = value.trim().replace(',', '.');
    return !/^\d+(?:\.\d{1,2})?$/.test(amount) || !Number.isFinite(Number(amount)) || Number(amount) <= 0;
  })) {
    throw new ApiError('VALIDATION_ERROR', 'Укажите сумму платежа больше нуля с точностью до копеек');
  }
  if (ready && !attributes.some(({ enumName, value }) =>
    enumName === 'COMMON_COLUMNS_CONTRAGENT' && value.trim(),
  )) {
    throw new ApiError('VALIDATION_ERROR', 'Укажите получателя платежа');
  }
}
