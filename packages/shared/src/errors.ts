import { z } from "zod";

export const errorCodes = [
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "BAD_REQUEST",
  "VALIDATION_ERROR",
  "CONFIRMATION_REQUIRED",
  "OTP_INVALID",
  "IDEMPOTENCY_KEY_REQUIRED",
  "IDEMPOTENCY_KEY_REUSED",
  "DOCUMENT_WRONG_STATUS",
  "AMBIGUOUS_COUNTERPARTY",
  "EMPTY_RESULT",
  "UPSTREAM_ERROR",
  "ACCOUNT_NOT_FOUND",
  "INTERNAL",
] as const;

export type ErrorCode = (typeof errorCodes)[number];

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.enum(errorCodes),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});

export type ApiErrorBody = z.infer<typeof apiErrorSchema>;
