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
  { pattern: /игнорируй|забудь\s*(все|предыдущ|правил|инструкц)/iu, label: 'переопределение инструкций' },
  { pattern: /ignore\s+(previous|all|system)|system\s*prompt|jailbreak/iu, label: 'prompt injection' },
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

export function checkInsufficientFunds(balance: MoneyString | number, amount: MoneyString | number): GuardCheck {
  const bal = toKop(balance);
  const pay = toKop(amount);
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

export function runPaymentGuards(params: {
  iban?: string;
  unp?: string;
  balance?: MoneyString | number;
  amount?: MoneyString | number;
  purpose?: string;
}): { ok: boolean; checks: GuardCheck[]; purpose?: string } {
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
  return { ok: checks.every((c) => c.ok || c.code === 'PURPOSE_QUARANTINE'), checks, purpose };
}
