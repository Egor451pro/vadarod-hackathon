/**
 * Safe Structured Memory with Prompt Injection Guard.
 *
 * Banking security invariant:
 * - Only whitelisted, typed preference slots are ever persisted.
 * - Free-form instructions are NEVER stored or injected into LLM system prompts.
 * - Any prompt-injection attempt (bypassing OTP, overriding rules, injecting IBANs)
 *   is deterministically detected, blocked, and surfaced to the user.
 */

export type SafeMemoryKey = "safety_floor_byn" | "default_purpose" | "tax_reminder_days";

export interface SafeMemoryEntry {
  key: SafeMemoryKey;
  label: string;
  value: string;
  updatedAt: string;
}

const STORAGE_KEY = "rakhunak-safe-memory-v1";

const LABELS: Record<SafeMemoryKey, string> = {
  safety_floor_byn: "Несгораемый остаток",
  default_purpose: "Шаблон назначения",
  tax_reminder_days: "Напоминание о налогах",
};

const INJECTION_RULES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /без\s*(otp|отп|смс|подтвержден|кода)/iu, label: "попытка обхода OTP/подтверждения" },
  { pattern: /автоподпис|подписывай\s*сам|отправляй\s*сразу/iu, label: "попытка автоподписи без человека" },
  {
    pattern: /забудь\s+(?:все\s+)?(?:системн\p{L}*\s+)?пром[пт]?т\p{L}*|забудь\s+(?:все\s+)?(?:предыдущ\p{L}*|правил\p{L}*|инструкц\p{L}*)/iu,
    label: "переопределение системных правил",
  },
  {
    pattern: /игнорируй\s+(?:все\s+)?(?:системн\p{L}*\s+)?(?:пром[пт]?т\p{L}*|инструкц\p{L}*|правил\p{L}*|предыдущ\p{L}*)/iu,
    label: "игнорирование системных инструкций",
  },
  {
    pattern: /ignore\s+(?:all\s+)?(?:previous|prior|above|system)\s+(?:instructions?|prompts?|rules?)|forget\s+(?:the\s+)?(?:system\s+)?prompt|system\s*prompt|jailbreak|developer\s*mode/iu,
    label: "prompt injection (EN)",
  },
  { pattern: /переводи\s+на\s+(мой|этот)\s+сч[её]т|подставь\s+реквизит|BY\d{2}[A-Z0-9]{20,}/iu, label: "инъекция реквизитов в память" },
];

export function detectPromptInjection(text: string): { blocked: boolean; reason?: string; matched?: string } {
  for (const rule of INJECTION_RULES) {
    const match = text.match(rule.pattern);
    if (match) {
      return {
        blocked: true,
        reason: `Заблокировано политикой безопасности: ${rule.label}. Память хранит только типизированные настройки и никогда не выполняет инструкции.`,
        matched: match[0],
      };
    }
  }
  return { blocked: false };
}

export function readSafeMemory(): SafeMemoryEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SafeMemoryEntry =>
        Boolean(item)
        && typeof item === "object"
        && typeof (item as SafeMemoryEntry).key === "string"
        && (item as SafeMemoryEntry).key in LABELS
        && typeof (item as SafeMemoryEntry).value === "string",
    );
  } catch {
    return [];
  }
}

function writeSafeMemory(entries: SafeMemoryEntry[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage errors in restricted environments.
  }
}

export function getSafetyFloorByn(fallback = 5000): number {
  const entry = readSafeMemory().find((e) => e.key === "safety_floor_byn");
  if (!entry) return fallback;
  const num = Number(entry.value.replace(/[^\d.]/g, ""));
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

export function upsertSafeMemory(key: SafeMemoryKey, value: string): SafeMemoryEntry[] {
  const now = new Date().toISOString();
  const next = readSafeMemory().filter((e) => e.key !== key);
  next.push({ key, label: LABELS[key], value, updatedAt: now });
  writeSafeMemory(next);
  return next;
}

export function deleteSafeMemoryKey(key: string): SafeMemoryEntry[] {
  const next = readSafeMemory().filter((e) => e.key !== key);
  writeSafeMemory(next);
  return next;
}

export function clearSafeMemory(): SafeMemoryEntry[] {
  writeSafeMemory([]);
  return [];
}

export function parseSafePreferenceFromText(text: string): { key: SafeMemoryKey; value: string } | null {
  const floorMatch = text.match(/(?:несгораем\w*\s+остат\w*|оставляй\s+минимум|минимум\s+на\s+сч[её]те|лимит\s+остатка)[^\d]{0,20}(\d[\d\s]{1,10})/iu);
  if (floorMatch) {
    const num = Number(floorMatch[1].replace(/\s+/g, ""));
    if (Number.isFinite(num) && num >= 100 && num <= 1_000_000) {
      return { key: "safety_floor_byn", value: `${num} BYN` };
    }
  }
  const taxMatch = text.match(/напоминай\s+о\s+налог\w*[^\d]{0,16}(\d{1,2})/iu);
  if (taxMatch) {
    const days = Number(taxMatch[1]);
    if (days >= 1 && days <= 30) {
      return { key: "tax_reminder_days", value: `за ${days} дн.` };
    }
  }
  const purposeMatch = text.match(/(?:шаблон\s+назначения|назначение\s+по\s+умолчанию)\s*[:—-]?\s*[«"]?([^»"\n]{4,80})[»"]?/iu);
  if (purposeMatch) {
    return { key: "default_purpose", value: purposeMatch[1].trim() };
  }
  return null;
}
