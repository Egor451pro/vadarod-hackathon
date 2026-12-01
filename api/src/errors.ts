import type { ErrorCode } from '@vadarod/shared';

export class ApiError extends Error {
  public statusCode: number;

  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = httpStatusForCode(code);
  }
}

export function httpStatusForCode(code: ErrorCode): number {
  const map: Partial<Record<ErrorCode, number>> = {
    UNAUTHORIZED: 401,
    FORBIDDEN: 403,
    NOT_FOUND: 404,
    ACCOUNT_NOT_FOUND: 404,
    EMPTY_RESULT: 404,
    CONFIRMATION_REQUIRED: 409,
    IDEMPOTENCY_KEY_REUSED: 409,
    DOCUMENT_WRONG_STATUS: 409,
    AMBIGUOUS_COUNTERPARTY: 409,
    OTP_INVALID: 422,
    VALIDATION_ERROR: 422,
    UPSTREAM_ERROR: 502,
    INTERNAL: 500,
  };
  return map[code] ?? 400;
}

export const RU: Record<ErrorCode, string> = {
  UNAUTHORIZED: 'Требуется авторизация',
  FORBIDDEN: 'Доступ запрещён',
  NOT_FOUND: 'Ресурс не найден',
  BAD_REQUEST: 'Некорректный запрос',
  VALIDATION_ERROR: 'Ошибка валидации параметров',
  CONFIRMATION_REQUIRED: 'Подтвердите платёж, прежде чем подписывать и отправлять',
  OTP_INVALID: 'Неверный одноразовый код',
  IDEMPOTENCY_KEY_REQUIRED: 'Требуется заголовок X-Idempotency-Key',
  IDEMPOTENCY_KEY_REUSED:
    'Ключ идемпотентности уже использован с другими данными',
  DOCUMENT_WRONG_STATUS:
    'Документ находится в неподходящем статусе для этой операции',
  AMBIGUOUS_COUNTERPARTY: 'Найдено несколько контрагентов; уточните реквизиты',
  EMPTY_RESULT: 'Данные не найдены',
  UPSTREAM_ERROR: 'Ошибка внешнего сервиса',
  ACCOUNT_NOT_FOUND: 'Счёт не найден',
  INTERNAL: 'Внутренняя ошибка сервера',
};
