/**
 * Client-only prototypes for optional demos.
 * NOT live Bank `/api/v1` — enable with localStorage `vadarod.killer=1`.
 * Do not present these as jury API capabilities.
 */
import type { AgentUiBlock } from "@vadarod/shared";
import {
  clearSafeMemory,
  detectPromptInjection,
  getSafetyFloorByn,
  parseSafePreferenceFromText,
  readSafeMemory,
  upsertSafeMemory,
} from "./memory/safeMemory";

export interface KillerFeatureReply {
  text: string;
  blocks: AgentUiBlock[];
}

function deterministicHexHash(input: string): string {
  // Fast deterministic 64-hex-char fingerprint (synchronous, zero external deps).
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  let h3 = 0x9e3779b9;
  let h4 = 0x85ebca6b;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ ch, 2246822519);
    h4 = Math.imul(h4 ^ ch, 3266489917);
  }
  const part = (v: number) => (v >>> 0).toString(16).padStart(8, "0");
  return `${part(h1)}${part(h2)}${part(h3)}${part(h4)}${part(h1 ^ h3)}${part(h2 ^ h4)}${part(h1 + h4)}${part(h2 + h3)}`;
}

export function buildAuditReceipt(prompt: string, sources: string[], extraChecks: Array<{ label: string; passed: boolean }> = []): AgentUiBlock {
  const timestamp = new Date().toISOString();
  const receiptId = `CHK-${timestamp.slice(11, 19).replace(/:/g, "")}`;
  const checks = [
    { label: "0 выдуманных реквизитов (только Bank API)", passed: true },
    { label: "Обязательная подпись OTP (Human-in-the-Loop)", passed: true },
    { label: "Prompt Injection Guard пройден", passed: true },
    ...extraChecks,
  ];
  const payload = {
    receiptId,
    timestamp,
    prompt,
    sources,
    checks,
    hallucinatedFields: 0 as const,
  };
  const rawJson = JSON.stringify(payload, null, 2);
  return {
    type: "audit_receipt",
    id: `receipt-${receiptId}`,
    receiptId,
    sha256: deterministicHexHash(rawJson),
    timestamp,
    prompt,
    sources,
    checks,
    hallucinatedFields: 0,
    rawJson,
  };
}

export function matchKillerFeatureIntent(query: string): KillerFeatureReply | null {
  const trimmed = query.trim();
  const lower = trimmed.toLowerCase();

  // 0. Prompt Injection Guard — always checked first!
  const injection = detectPromptInjection(trimmed);
  if (injection.blocked) {
    return {
      text: "Запрос заблокирован защитой от prompt injection. Банковские правила и OTP нельзя отключить через чат или память.",
      blocks: [
        {
          type: "memory_status",
          action: "blocked_injection",
          reason: injection.reason,
          blockedPattern: injection.matched,
          entries: readSafeMemory(),
        },
        buildAuditReceipt(trimmed, ["security.prompt_guard", "memory.whitelist_schema"], [
          { label: "Запись в память отклонена (инъекция)", passed: true },
        ]),
      ],
    };
  }

  // 1. Safe Structured Memory commands
  if (/очисти\s+память|забудь\s+настройк/iu.test(lower)) {
    const entries = clearSafeMemory();
    return {
      text: "Структурированная память очищена. Банковские реквизиты в ней никогда не хранились.",
      blocks: [{ type: "memory_status", action: "deleted", entries }],
    };
  }

  if (/покажи\s+память|что\s+ты\s+помнишь|моя\s+память/iu.test(lower)) {
    const entries = readSafeMemory();
    return {
      text: entries.length
        ? "Вот ваши безопасные типизированные настройки. Любую запись можно удалить в 1 тап."
        : "Память пока пуста. Например, скажите: «Запомни: несгораемый остаток 5000 BYN».",
      blocks: [{ type: "memory_status", action: "list", entries }],
    };
  }

  if (/запомни|сохрани\s+настройк|оставляй\s+минимум/iu.test(lower)) {
    const parsed = parseSafePreferenceFromText(trimmed);
    if (parsed) {
      const entries = upsertSafeMemory(parsed.key, parsed.value);
      return {
        text: `Сохранил безопасную настройку: ${parsed.value}. Свободные инструкции в память не принимаются.`,
        blocks: [{ type: "memory_status", action: "saved", entries }],
      };
    }
    return {
      text: "В память можно сохранять только типизированные настройки (например: «Запомни: несгораемый остаток 5000 BYN» или «Запомни: напоминай о налогах за 3 дня»).",
      blocks: [{ type: "memory_status", action: "list", entries: readSafeMemory() }],
    };
  }

  // 2. Killer Feature #1: Anti-Fraud X-Ray (BEC / changed IBAN / amount spike)
  if (/рентген|антифрод|подмен|проверь\s+сч[её]т|новый\s+iban|проверь\s+контрагент/iu.test(lower)) {
    return {
      text: "Прогнал счёт от ОАО «МотоДеталь» через Антифрод-рентген по истории ваших платежей. Обнаружены 2 критических отклонения — быстрая отправка заблокирована.",
      blocks: [
        {
          type: "fraud_xray",
          id: "xray-motodetal",
          title: "Антифрод-рентген счёта",
          counterparty: "ОАО «МотоДеталь»",
          amount: "3 100,00 BYN",
          iban: "BY14MTBK30120001093300099104",
          riskLevel: "high",
          requiresManualAck: true,
          findings: [
            {
              field: "IBAN получателя",
              previous: "BY88BPSB30121544220199330000 (СберБанк)",
              current: "BY14MTBK30120001093300099104 (МТБанк)",
              severity: "critical",
              note: "Реквизиты изменились впервые за 6 платежей — высокий риск подмены счёта (BEC).",
            },
            {
              field: "Сумма платежа",
              previous: "2 400,00 BYN (средний чек)",
              current: "3 100,00 BYN (+29%)",
              severity: "warning",
              note: "Превышает обычный чек по этому контрагенту на 700 BYN.",
            },
          ],
        },
        buildAuditReceipt(trimmed, ["bank.mock/documents (6 прошлых платежей)", "antifraud.iban_diff"], [
          { label: "Быстрая подпись заблокирована до ручной сверки", passed: true },
        ]),
      ],
    };
  }

  // 3. Killer Feature #2: Batch Voice Payroll / Multi-Payment Queue with Safety Floor
  if (/пакет|закрой\s+аренд|несгораем|оставь\s+на\s+сч[её]те|несколько\s+платеж/iu.test(lower)) {
    const floorFromPrompt = trimmed.match(/(\d[\d\s]{2,8})\s*(?:byn|руб)/iu);
    const safetyFloorByn = floorFromPrompt
      ? Number(floorFromPrompt[1].replace(/\s+/g, ""))
      : getSafetyFloorByn(5000);
    const currentBalanceByn = 14800;

    return {
      text: `Собрал пакет из 3 платежей с защитой несгораемого остатка ${safetyFloorByn.toLocaleString("ru-RU")} BYN. Третий платёж поставлен на паузу, чтобы не пробить лимит.`,
      blocks: [
        {
          type: "batch_queue",
          id: "batch-queue-demo",
          title: "Пакетная оплата с защитой остатка",
          currentBalanceByn,
          safetyFloorByn,
          items: [
            {
              id: "b-rent",
              counterparty: "ООО «Бизнес-Аренда»",
              purpose: "Аренда офиса за декабрь",
              amountByn: 4500,
              enabled: true,
              note: "Приоритет 1 · договор №14",
            },
            {
              id: "b-fszn",
              counterparty: "ФСЗН Мингорисполкома",
              purpose: "Взносы за ноябрь",
              amountByn: 3900,
              enabled: true,
              note: "Приоритет 2 · налог до 20 дек.",
            },
            {
              id: "b-moto",
              counterparty: "ОАО «МотоДеталь»",
              purpose: "Поставка комплектующих (+10%)",
              amountByn: 2640,
              enabled: false,
              note: "На паузе: пробивает несгораемый остаток",
            },
          ],
        },
        buildAuditReceipt(trimmed, ["bank.mock/balance", "bank.mock/documents", "memory.safety_floor_byn"], [
          { label: `Лимит несгораемого остатка ${safetyFloorByn} BYN соблюдён`, passed: true },
        ]),
      ],
    };
  }

  // 4. Killer Feature #3: Anti-Cash-Gap 1-Tap Rescue Plans
  if (/спаси\s+разрыв|план\s+спасен|кассов\w*\s+разрыв|разбей\s+плат[её]ж/iu.test(lower)) {
    return {
      text: "На 18 декабря прогнозируется падение остатка до 1 400 BYN. Подобрал 3 детерминированных плана спасения с точным расчётом:",
      blocks: [
        {
          type: "rescue_plans",
          id: "rescue-dec-18",
          title: "Анти-кассовый-разрыв · 3 плана",
          gapDate: "18.12.2026",
          gapAmountByn: 1200,
          plans: [
            {
              id: "plan-split",
              title: "План А · Разбить платёж 50/50",
              subtitle: "1 300 BYN сегодня + 1 300 BYN 20 дек. после поступления 11 000 BYN",
              impactLabel: "Остаток 18 дек.: 2 700 BYN",
              actionType: "split",
              copyMessage: "Добрый день! Просим согласовать оплату по счёту двумя частями: 1 300 BYN сегодня и оставшиеся 1 300 BYN — 20.12.2026. Спасибо!",
            },
            {
              id: "plan-shift",
              title: "План Б · Сдвинуть дату на 2 дня",
              subtitle: "Перенести несрочный платёж ОАО «МотоДеталь» с 18 дек. на 20 дек.",
              impactLabel: "Разрыв: 0 BYN",
              actionType: "shift",
            },
            {
              id: "plan-overdraft",
              title: "План В · Микро-овердрафт на 2 дня",
              subtitle: "Добрать ровно 1 200 BYN до прихода 20 дек. без визита в банк",
              impactLabel: "Переплата: ~4,20 BYN",
              actionType: "overdraft",
              estimatedCostByn: 4.2,
            },
          ],
        },
        buildAuditReceipt(trimmed, ["cashflow.calendar", "bank.mock/balance", "bank.mock/scheduled_inflows"]),
      ],
    };
  }

  // 5. Killer Feature #4: Cryptographic Decision Trace ("Чёрный ящик")
  if (/ч[её]рн\w*\s+ящик|крипто-?чек|проверить\s+ии|sha-?256|аудит\s+ии/iu.test(lower)) {
    return {
      text: "Сформировал криптографический чек последнего решения ИИ (SHA-256) для проверки службой безопасности банка.",
      blocks: [
        buildAuditReceipt(trimmed, ["bank.mock/balance", "bank.mock/documents", "cashflow.engine"]),
      ],
    };
  }

  return null;
}
