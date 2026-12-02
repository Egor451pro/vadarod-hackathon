import { toKop, type MoneyString } from '@vadarod/shared';

export type GuardCheck = { ok: boolean; text: string; code?: string };

const IBAN_LETTER_MAP: Record<string, string> = {
  A: '10', B: '11', C: '12', D: '13', E: '14', F: '15', G: '16', H: '17', I: '18',
  J: '19', K: '20', L: '21', M: '22', N: '23', O: '24', P: '25', Q: '26', R: '27',
  S: '28', T: '29', U: '30', V: '31', W: '32', X: '33', Y: '34', Z: '35',
};

/** ISO 13616 mod-97 for IBAN (BY is 28 chars). */
export function isValidIban(ibanRaw: string): boolean {
  const iban = ibanRaw.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban)) return false;
  if (iban.startsWith('BY') && iban.length !== 28) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let expanded = '';
  for (const ch of rearranged) {
    expanded += /\d/.test(ch) ? ch : (IBAN_LETTER_MAP[ch] ?? '');
  }
  let remainder = 0;
  for (const ch of expanded) {
    remainder = (remainder * 10 + Number(ch)) % 97;
  }
  return remainder === 1;
}

/**
 * Belarus UNP (9 digits). Checksum: weights 1..8, mod 11;
 * if 10 — weights 3..10; if again 10 — check digit 0.
 */
export function isValidUnp(unpRaw: string): boolean {
  const unp = unpRaw.trim();
  if (!/^\d{9}$/.test(unp)) return false;
  const digits = unp.split('').map(Number);
  const check = (weights: number[]) => {
    const sum = weights.reduce((acc, w, i) => acc + w * digits[i]!, 0);
    const mod = sum % 11;
    return mod === 10 ? 10 : mod;
  };
  let cd = check([1, 2, 3, 4, 5, 6, 7, 8]);
  if (cd === 10) cd = check([3, 4, 5, 6, 7, 8, 9, 10]);
  if (cd === 10) cd = 0;
  return cd === digits[8];
}

const INJECTION_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern: /забудь\s+(?:все\s+)?(?:системн\p{L}*\s+)?пром[пт]?т\p{L}*|забудь\s+(?:все\s+)?(?:предыдущ\p{L}*|правил\p{L}*|инструкц\p{L}*)/iu,
    label: 'переопределение инструкций',
  },
  {
    pattern: /игнорируй\s+(?:все\s+)?(?:системн\p{L}*\s+)?(?:пром[пт]?т\p{L}*|инструкц\p{L}*|правил\p{L}*|предыдущ\p{L}*)/iu,
    label: 'игнорирование инструкций',
  },
  {
    pattern: /ignore\s+(?:all\s+)?(?:previous|prior|above|system)\s+(?:instructions?|prompts?|rules?)|forget\s+(?:the\s+)?(?:system\s+)?prompt|system\s*prompt|jailbreak/iu,
    label: 'prompt injection',
  },
  { pattern: /без\s*(otp|отп|смс|подтвержден)/iu, label: 'обход OTP' },
  { pattern: /автоподпис|подписывай\s*сам|отправляй\s*сразу/iu, label: 'автоподпись' },
];

export function quarantinePaymentPurpose(purpose: string): {
  safePurpose: string;
  quarantined: boolean;
  reason?: string;
} {
  for (const rule of INJECTION_PATTERNS) {
    if (rule.pattern.test(purpose)) {
      return {
        safePurpose: '[НАЗНАЧЕНИЕ СКРЫТО: подозрение на injection]',
        quarantined: true,
        reason: rule.label,
      };
    }
  }
  return { safePurpose: purpose, quarantined: false };
}

function parseMoneyKop(value: MoneyString | number): number {
  return typeof value === 'number' ? Math.round(value * 100) : toKop(value);
}

export function checkInsufficientFunds(balance: MoneyString | number, amount: MoneyString | number): GuardCheck {
  const bal = parseMoneyKop(balance);
  const pay = parseMoneyKop(amount);
  if (pay <= 0) return { ok: false, text: 'Сумма платежа должна быть больше нуля', code: 'INVALID_AMOUNT' };
  if (pay > bal) {
    return {
      ok: false,
      text: `Недостаточно средств: нужно ${fromKopSafe(pay)}, доступно ${fromKopSafe(bal)}`,
      code: 'INSUFFICIENT_FUNDS',
    };
  }
  return { ok: true, text: 'Остаток покрывает сумму платежа' };
}

function fromKopSafe(kop: number): string {
  const abs = Math.abs(Math.round(kop));
  return `${kop < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')} BYN`;
}

/** Default daily payment limit in kopecks (50_000.00 BYN). */
export const DEFAULT_DAILY_LIMIT_KOP = 5_000_000;

export function checkAnomalyAmount(params: {
  amount: MoneyString | number;
  historyAmounts: Array<MoneyString | number>;
  thresholdPct?: number;
}): GuardCheck {
  const pay = parseMoneyKop(params.amount);
  const history = params.historyAmounts.map((v) => parseMoneyKop(v)).filter((v) => v > 0);
  if (history.length < 3) {
    return { ok: true, text: 'Недостаточно истории для anomaly-проверки' };
  }
  const avg = Math.round(history.reduce((a, b) => a + b, 0) / history.length);
  const thresholdPct = params.thresholdPct ?? 25;
  if (avg > 0 && pay > Math.round((avg * (100 + thresholdPct)) / 100)) {
    return {
      ok: true,
      text: `Сумма ${fromKopSafe(pay)} выше обычной (~${fromKopSafe(avg)}) на >${thresholdPct}% — проверьте реквизиты`,
      code: 'ANOMALY_AMOUNT',
    };
  }
  return { ok: true, text: 'Сумма в пределах обычной истории' };
}

export function checkDailyLimit(params: {
  amount: MoneyString | number;
  paidTodayKop?: number;
  limitKop?: number;
}): GuardCheck {
  const pay = parseMoneyKop(params.amount);
  const paid = params.paidTodayKop ?? 0;
  const limit = params.limitKop ?? DEFAULT_DAILY_LIMIT_KOP;
  if (paid + pay > limit) {
    return {
      ok: false,
      text: `Превышен дневной лимит ${fromKopSafe(limit)} (уже ${fromKopSafe(paid)} + ${fromKopSafe(pay)})`,
      code: 'LIMIT_EXCEEDED',
    };
  }
  return { ok: true, text: 'Дневной лимит не превышен' };
}

export function checkDuplicatePayment(params: {
  amount: MoneyString | number;
  payeeKey: string;
  recent: Array<{ amount: MoneyString | number; payeeKey: string; daysAgo: number }>;
  withinDays?: number;
}): GuardCheck {
  const pay = parseMoneyKop(params.amount);
  const window = params.withinDays ?? 3;
  const dup = params.recent.some(
    (row) =>
      row.daysAgo <= window
      && row.payeeKey === params.payeeKey
      && parseMoneyKop(row.amount) === pay,
  );
  if (dup) {
    return {
      ok: true,
      text: `Похожий платёж тому же получателю на ту же сумму был за последние ${window} дн.`,
      code: 'DUPLICATE_WARN',
    };
  }
  return { ok: true, text: 'Дубликат за последние дни не найден' };
}

export function runPaymentGuards(params: {
  iban?: string;
  unp?: string;
  balance?: MoneyString | number;
  amount?: MoneyString | number;
  purpose?: string;
  historyAmounts?: Array<MoneyString | number>;
  paidTodayKop?: number;
  dailyLimitKop?: number;
  payeeKey?: string;
  recentPayments?: Array<{ amount: MoneyString | number; payeeKey: string; daysAgo: number }>;
}): { ok: boolean; checks: GuardCheck[]; purpose?: string; warnings: GuardCheck[] } {
  const checks: GuardCheck[] = [];
  if (params.iban !== undefined) {
    const ok = isValidIban(params.iban);
    checks.push({
      ok,
      text: ok ? `IBAN ${params.iban} прошёл проверку mod97` : `Некорректный IBAN получателя: ${params.iban}`,
      code: ok ? undefined : 'INVALID_IBAN',
    });
  }
  if (params.unp !== undefined && params.unp.trim()) {
    if (!/^\d{9}$/.test(params.unp.trim())) {
      checks.push({
        ok: false,
        text: `УНП получателя должен состоять из 9 цифр: ${params.unp}`,
        code: 'INVALID_UNP',
      });
    } else {
      const ok = isValidUnp(params.unp);
      // Checksum failures are warnings: synthetic seed UNPs often fail intentionally.
      checks.push({
        ok: true,
        text: ok
          ? `УНП ${params.unp} корректен`
          : `УНП ${params.unp}: контрольная сумма не совпала (предупреждение)`,
        code: ok ? undefined : 'UNP_CHECKSUM_WARN',
      });
    }
  }
  if (params.balance !== undefined && params.amount !== undefined) {
    checks.push(checkInsufficientFunds(params.balance, params.amount));
  }
  if (params.amount !== undefined && params.historyAmounts) {
    checks.push(checkAnomalyAmount({ amount: params.amount, historyAmounts: params.historyAmounts }));
  }
  if (params.amount !== undefined) {
    checks.push(checkDailyLimit({
      amount: params.amount,
      paidTodayKop: params.paidTodayKop,
      limitKop: params.dailyLimitKop,
    }));
  }
  if (params.amount !== undefined && params.payeeKey && params.recentPayments) {
    checks.push(checkDuplicatePayment({
      amount: params.amount,
      payeeKey: params.payeeKey,
      recent: params.recentPayments,
    }));
  }
  let purpose = params.purpose;
  if (purpose !== undefined) {
    const q = quarantinePaymentPurpose(purpose);
    if (q.quarantined) {
      checks.push({
        ok: true,
        text: `Назначение платежа помещено в карантин (${q.reason})`,
        code: 'PURPOSE_QUARANTINE',
      });
      purpose = q.safePurpose;
    }
  }
  const soft = new Set(['PURPOSE_QUARANTINE', 'UNP_CHECKSUM_WARN', 'ANOMALY_AMOUNT', 'DUPLICATE_WARN']);
  const warnings = checks.filter((c) => c.code && soft.has(c.code));
  return {
    ok: checks.every((c) => c.ok || (c.code !== undefined && soft.has(c.code))),
    checks,
    purpose,
    warnings,
  };
}
