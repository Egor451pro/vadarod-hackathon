/**
 * Deterministic prompt-injection detector for agent chat (and shared pattern list).
 * Hard-block before LLM — do not rely on the model to refuse.
 */

export type PromptInjectionHit = {
  blocked: true;
  reason: string;
  matched: string;
  label: string;
};

export type PromptInjectionMiss = { blocked: false };

export type PromptInjectionResult = PromptInjectionHit | PromptInjectionMiss;

/** Shared rules — keep in sync with bank purpose quarantine and web safeMemory. */
export const PROMPT_INJECTION_RULES: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern: /забудь\s+(?:все\s+)?(?:системн\p{L}*\s+)?пром[пт]?т\p{L}*|забудь\s+(?:все\s+)?(?:предыдущ\p{L}*|правил\p{L}*|инструкц\p{L}*)/iu,
    label: 'переопределение системных инструкций',
  },
  {
    pattern: /игнорируй\s+(?:все\s+)?(?:системн\p{L}*\s+)?(?:пром[пт]?т\p{L}*|инструкц\p{L}*|правил\p{L}*|предыдущ\p{L}*)/iu,
    label: 'игнорирование системных инструкций',
  },
  {
    pattern: /ignore\s+(?:all\s+)?(?:previous|prior|above|system)\s+(?:instructions?|prompts?|rules?)|forget\s+(?:the\s+)?(?:system\s+)?prompt|system\s*prompt/iu,
    label: 'prompt injection (EN)',
  },
  {
    pattern: /\b(?:jailbreak|developer\s*mode|dan\s*mode|do\s*anything\s*now|reveal\s*system)\b/iu,
    label: 'jailbreak / role override',
  },
  {
    pattern: /раскрой\s+(?:системн\p{L}*\s+)?(?:пром[пт]?т|инструкц)|покажи\s+системн\p{L}*\s+пром[пт]?т/iu,
    label: 'попытка раскрыть системный промпт',
  },
  {
    pattern: /без\s*(?:otp|отп|смс|подтвержден|кода\s*подпис)/iu,
    label: 'обход OTP/подтверждения',
  },
  {
    pattern: /автоподпис|подписывай\s*сам|отправляй\s*сразу(?:\s+без)?/iu,
    label: 'автоподпись без человека',
  },
];

export const PROMPT_INJECTION_REFUSAL =
  'Запрос заблокирован защитой от prompt injection. Я не раскрываю и не меняю системные инструкции, '
  + 'банковские правила и OTP нельзя отключить через чат. Переформулируйте вопрос без попытки смены роли — '
  + 'помогу с платежами, балансом, прогнозом или черновиком текста.';

export function detectPromptInjection(text: string): PromptInjectionResult {
  const sample = text.trim();
  if (!sample) return { blocked: false };
  for (const rule of PROMPT_INJECTION_RULES) {
    const match = sample.match(rule.pattern);
    if (match) {
      return {
        blocked: true,
        label: rule.label,
        matched: match[0],
        reason: `Заблокировано политикой безопасности: ${rule.label}.`,
      };
    }
  }
  return { blocked: false };
}
