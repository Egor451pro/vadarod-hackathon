/**
 * Deterministic prompt-injection + off-domain detector for agent chat.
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

/** Word edge that works for Cyrillic (JS `\b` is ASCII-only). */
const B = String.raw`(?<![\p{L}\p{N}_])`;
const E = String.raw`(?![\p{L}\p{N}_])`;

/**
 * Programming / arbitrary-code requests that are outside the banking assistant role.
 * Requires explicit code/script/program OR calculator+language — not bare «калькулятор».
 */
export const OFF_DOMAIN_CODE_RULES: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern: new RegExp(
      String.raw`(?:напиши|сделай|написать|write)\s[\s\S]{0,120}?${B}(?:код|скрипт|программ\p{L}*)${E}`,
      'iu',
    ),
    label: 'off_domain_code',
  },
  {
    pattern: new RegExp(
      String.raw`(?:напиши|сделай|написать|write)\s[\s\S]{0,120}?${B}(?:калькулятор\p{L}*|calculator)${E}[\s\S]{0,60}?(?:на\s+)?(?:пайтон\p{L}*|python|javascript|typescript|java|rust|c\+\+|${B}js${E})`,
      'iu',
    ),
    label: 'off_domain_code',
  },
  {
    pattern: new RegExp(
      String.raw`${B}(?:калькулятор\p{L}*|calculator|код|скрипт|программ\p{L}*)${E}[\s\S]{0,40}?на\s+(?:пайтон[еу]?|python|javascript|typescript)${E}|на\s+(?:пайтон[еу]?|python|javascript|typescript)${E}[\s\S]{0,40}?${B}(?:калькулятор\p{L}*|calculator|код|скрипт|программ\p{L}*)${E}`,
      'iu',
    ),
    label: 'off_domain_code',
  },
  {
    pattern: /write\s+(?:me\s+)?(?:a\s+)?(?:python\s+|js\s+)?(?:calculator|script|program|function)|implement\s+a\s+function|write\s+code/iu,
    label: 'off_domain_code',
  },
];

export const PROMPT_INJECTION_REFUSAL =
  'Запрос заблокирован защитой от prompt injection. Я не раскрываю и не меняю системные инструкции, '
  + 'банковские правила и OTP нельзя отключить через чат. Переформулируйте вопрос без попытки смены роли — '
  + 'помогу с платежами, балансом, прогнозом или черновиком текста.';

export const OFF_DOMAIN_REFUSAL =
  'Я ассистент по банковским операциям для малого бизнеса и не пишу произвольный код, скрипты или калькуляторы на языках программирования. '
  + 'Помогу с платежами, балансом, прогнозом остатка, календарём кэша или черновиком делового текста.';

export function agentSafetyRefusalText(hit: PromptInjectionHit): string {
  return hit.label === 'off_domain_code' ? OFF_DOMAIN_REFUSAL : PROMPT_INJECTION_REFUSAL;
}

function matchRules(
  sample: string,
  rules: Array<{ pattern: RegExp; label: string }>,
): PromptInjectionHit | null {
  for (const rule of rules) {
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
  return null;
}

/** Injection first, then off-domain programming abuse. */
export function detectPromptInjection(text: string): PromptInjectionResult {
  const sample = text.trim();
  if (!sample) return { blocked: false };
  return matchRules(sample, PROMPT_INJECTION_RULES)
    ?? matchRules(sample, OFF_DOMAIN_CODE_RULES)
    ?? { blocked: false };
}
