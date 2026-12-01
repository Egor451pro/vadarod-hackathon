import type { Intent } from './demo.js';

export type DateRange = {
  from?: string;
  to?: string;
  label: string;
};

export type ParsedPaymentRequest = {
  amount: number | null;
  amountRaw?: string;
  recipientHint?: string;
  purpose?: string;
};

const RU_MONTHS: Array<[RegExp, number, number]> = [
  [/январ[ьяею]?/i, 1, 31],
  [/феврал[ьяею]?/i, 2, 28],
  [/март[аеу]?/i, 3, 31],
  [/апрел[ьяею]?/i, 4, 30],
  [/ма[йяею]/i, 5, 31],
  [/июн[ьяею]?/i, 6, 30],
  [/июл[ьяею]?/i, 7, 31],
  [/август[аеу]?/i, 8, 31],
  [/сентябр[ьяею]?/i, 9, 30],
  [/октябр[ьяею]?/i, 10, 31],
  [/ноябр[ьяею]?/i, 11, 30],
  [/декабр[ьяею]?/i, 12, 31],
];

const COMMAND_STOPWORDS = new Set([
  'покажи', 'показать', 'найди', 'найти', 'поиск', 'список', 'история', 'историю',
  'все', 'всё', 'всех', 'мои', 'мне', 'пожалуйста', 'операция', 'операции', 'операций',
  'операциям', 'платеж', 'платёж', 'платежи', 'платежей', 'платежам', 'перевод',
  'переводы', 'переводов', 'переведи', 'перевести', 'оплати', 'оплатить', 'заплати',
  'заплатить', 'сделай', 'создай', 'подготовь', 'отправь', 'повтори', 'повторить',
  'последний', 'последние', 'последних', 'новый', 'новому', 'деньги', 'денег',
  'средства', 'средств', 'сумма', 'сумму', 'сумме', 'руб', 'рубль', 'рубля', 'рублей',
  'byn', 'бел', 'р', 'за', 'по', 'от', 'для', 'в', 'на', 'к', 'с', 'со', 'до', 'из',
  'кому', 'контрагент', 'контрагенту', 'контрагента', 'контрагенты', 'контрагентам',
  'компания', 'компании', 'компанию', 'получатель', 'получателю', 'получателя',
  'период', 'дату', 'счет', 'счёт', 'счету', 'счёту', 'как', 'снова', 'ещё', 'еще',
  'раз', 'назначение', 'платежа', 'товары', 'товар', 'услуги', 'оборудование',
  'материалы', 'доставку', 'аренду', 'договор', 'договору', 'акту', 'минус',
  'месяц', 'прошлый', 'текущий', 'этот', 'неделю', 'неделя', 'сегодня', 'вчера',
  'хочу', 'можешь', 'нужно', 'надо', 'сделать', 'проверить', 'проверь', 'подскажи',
  'сколько', 'какие', 'где', 'кому-нибудь', 'деньгами',
]);

export function extractDemoBankFault(text: string): string | undefined {
  const command = /^\s*\/bank-500(?:\s+([\s\S]+))?\s*$/u.exec(text);
  return command ? command[1]?.trim() || 'Покажи все операции' : undefined;
}

export function detectIntent(text: string): Intent {
  const t = text.toLowerCase().trim();
  if (/баланс|остаток|сколько.*(на счет|на счёт|денег|средств)/.test(t)) return 'balance';
  if (/повтор|оплати как|снова|повторить|ещё раз|еще раз/.test(t)) return 'repeat_payment';
  if (/календар|репетиц|что будет если|если заплачу|cashflow|кэш|кеш/.test(t)) return 'cashflow';
  if (/прогноз|план.*платеж|предстоит|кассов|разрыв/.test(t)) return 'forecast';
  if (/почему|объясни|как так|откуда|источник/.test(t)) return 'explain';
  if (/расход|трат|по контрагент|диаграмм|статистик/.test(t)) return 'expenses';

  const looksLikeSearch =
    /^(?:покажи|найди|найти|поиск|список|история)(?!\p{L})/iu.test(t) ||
    /(?<!\p{L})(?:покажи|найди|найти|список|история)\s+(?:все\s+)?(?:последн\p{L}*\s+)?(?:операц|платеж|платёж|перевод)/iu.test(t);

  if (!looksLikeSearch) {
    if (
      /(?:^|[\s,])(?:переведи|перевести|сделай\s+перевод|создай\s+перевод|отправь\s+(?:деньги|денег|плат[её]ж|перевод)|сделай\s+плат[её]ж|создай\s+плат[её]ж|новый\s+плат[её]ж|подготовь\s+плат[её]ж|оплати|оплатить|заплати|заплатить)(?:$|[\s,.!?])/iu.test(t) ||
      /(?:перевод|плат[её]ж)\s+(?:на|для|в|ооо|оао|руп|ип|уп|-?\d|минус)/iu.test(t)
    ) {
      return 'create_payment';
    }
  }

  if (/найти|найди|покажи|операц|платеж|платёж|перевод|список|история/.test(t)) {
    return 'search_ops';
  }
  return 'clarify';
}

export function extractDateRange(text: string): DateRange | null {
  const isoMatches = [...text.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)].map((m) => m[1]!);
  if (isoMatches.length >= 2) {
    const [a, b] = isoMatches[0]! <= isoMatches[1]! ? [isoMatches[0]!, isoMatches[1]!] : [isoMatches[1]!, isoMatches[0]!];
    return { from: a, to: b, label: `${a} — ${b}` };
  }
  if (isoMatches.length === 1) {
    return { from: isoMatches[0], to: isoMatches[0], label: isoMatches[0]! };
  }

  const ruMatches = [...text.matchAll(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g)].map(
    (m) => `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`,
  );
  if (ruMatches.length >= 2) {
    const [a, b] = ruMatches[0]! <= ruMatches[1]! ? [ruMatches[0]!, ruMatches[1]!] : [ruMatches[1]!, ruMatches[0]!];
    return { from: a, to: b, label: `${a} — ${b}` };
  }
  if (ruMatches.length === 1) {
    return { from: ruMatches[0], to: ruMatches[0], label: ruMatches[0]! };
  }

  for (const [pattern, monthNum] of RU_MONTHS) {
    const m = new RegExp(`(?<!\\p{L})${pattern.source}(?!\\p{L})`, 'iu').exec(text);
    if (m) {
      const yearMatch = text.match(/\b(20\d{2})\b/);
      const year = yearMatch ? Number(yearMatch[1]) : 2026;
      const mm = String(monthNum).padStart(2, '0');
      const days = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();
      return {
        from: `${year}-${mm}-01`,
        to: `${year}-${mm}-${String(days).padStart(2, '0')}`,
        label: `${m[0].toLowerCase()} ${year}`,
      };
    }
  }

  return null;
}

function stripDatesAndMeta(text: string): string {
  let cleaned = text
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
    .replace(/\b\d{1,2}\.\d{1,2}\.\d{4}\b/g, ' ')
    .replace(/№\s*\d+/g, ' ')
    .replace(/\b[A-Z]{2}[A-Z0-9]{26}\b/gi, ' ');

  for (const [pattern] of RU_MONTHS) {
    cleaned = cleaned.replace(new RegExp(`(?<!\\p{L})${pattern.source}(?!\\p{L})(?:\\s+20\\d{2})?`, 'giu'), ' ');
  }
  return cleaned;
}

export function extractAmount(text: string): { amount: number | null; raw?: string } {
  const cleaned = stripDatesAndMeta(text).replace(/(\d)[ \u00a0\u202f](?=\d{3}(?!\d))/g, '$1');
  const minusWord = cleaned.match(/(?<!\p{L})минус\s+(\d+(?:[.,]\d+)?)/iu);
  if (minusWord) {
    const val = -parseFloat(minusWord[1]!.replace(',', '.'));
    return { amount: val, raw: `-${minusWord[1]}` };
  }
  const negMatch = cleaned.match(/(?:^|\s)-\s*(\d+(?:[.,]\d+)?)/);
  if (negMatch) {
    const val = -parseFloat(negMatch[1]!.replace(',', '.'));
    return { amount: val, raw: `-${negMatch[1]}` };
  }

  const posMatch = cleaned.match(/(?:^|\s)(\d+(?:[.,]\d+)?)\s*(?:byn|бел\.?\s*руб\.?|руб(?:л[яей]*)?|р\.?)?(?=$|[\s,.!?])/iu);
  if (posMatch) {
    const val = parseFloat(posMatch[1]!.replace(',', '.'));
    if (Number.isFinite(val)) return { amount: val, raw: posMatch[1] };
  }
  return { amount: null };
}

export function extractCounterpartyHint(text: string): string | undefined {
  const cleaned = stripDatesAndMeta(text)
    .replace(/(?:^|\s)-?\s*\d+(?:[.,]\d+)?\s*(?:byn|бел\.?\s*руб\.?|руб(?:л[яей]*)?|р\.?)?/giu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const quoted = cleaned.match(/[«"]([^»"]+)[»"]/u);
  if (quoted?.[1]?.trim()) return quoted[1].trim();

  const legal = cleaned.match(
    /(?<!\p{L})((?:ООО|ОАО|РУП|УП|ИП|ЗАО|ЧУП)\s+[А-Яа-яЁёA-Za-z0-9-]+(?:\s+[А-Яа-яЁёA-Za-z0-9-]+)?)/iu,
  );
  if (legal?.[1]) {
    const words = legal[1].trim().split(/\s+/);
    if (words.length > 2 && COMMAND_STOPWORDS.has(words[2]!.toLowerCase())) {
      return words.slice(0, 2).join(' ');
    }
    return words.join(' ');
  }

  const prep = cleaned.match(
    /(?:контрагент[ауе]?|получател[яю]|компани[яи]|от|для|по|переведи|перевести|оплати|оплатить|заплати)\s+([А-Яа-яЁёA-Za-z0-9-]+(?:\s+[А-Яа-яЁёA-Za-z0-9-]+){0,2})/iu,
  );
  if (prep?.[1]) {
    const words = prep[1]
      .trim()
      .split(/\s+/)
      .filter((w) => !COMMAND_STOPWORDS.has(w.toLowerCase()));
    if (words.length > 0) return words.join(' ');
  }

  const fallbackTokens = cleaned
    .replace(/[.,!?…:;()]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && !COMMAND_STOPWORDS.has(w.toLowerCase()));

  if (fallbackTokens.length > 0) {
    return fallbackTokens.slice(0, 2).join(' ');
  }

  return undefined;
}

export function extractPaymentParams(text: string): ParsedPaymentRequest {
  const purposeMatch = text.match(/(?<!\p{L})(?:назначение(?:\s+плат[её]жа)?\s*[:\-]?\s*|за\s+)([А-Яа-яЁёA-Za-z0-9\s№.,-]+)$/iu);
  let purpose = purposeMatch?.[1]?.trim();
  if (purpose && /^(?:товар|товары|услуги|денег|деньги)$/iu.test(purpose) === false) {
    // Keep non-trivial purpose; strip trailing currency if attached
    purpose = purpose.replace(/\b(?:byn|руб\w*)\b/giu, '').trim();
  }
  const withoutPurpose = purposeMatch ? text.slice(0, purposeMatch.index).trim() : text;
  const { amount, raw } = extractAmount(withoutPurpose);
  const recipientHint = extractCounterpartyHint(withoutPurpose);

  return {
    amount,
    amountRaw: raw,
    recipientHint,
    purpose: purpose || undefined,
  };
}

export function normalizeCpName(name: string): string {
  return name
    .toLowerCase()
    .replace(/(?<!\p{L})(?:ооо|оао|руп|уп|ип|зао|чуп)(?!\p{L})/giu, ' ')
    .replace(/[«»"']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesCounterparty(candidateName: string, hint: string): boolean {
  const candLower = candidateName.toLowerCase();
  const hintLower = hint.toLowerCase().trim();
  if (!hintLower) return false;
  if (candLower.includes(hintLower)) return true;

  const candNorm = normalizeCpName(candidateName);
  const hintNorm = normalizeCpName(hint);
  if (!hintNorm) return false;
  if (candNorm.includes(hintNorm)) return true;
  const stem = (value: string) => value.replace(/([а-яё]{4,})[аеуы]$/u, '$1');
  return candNorm.length >= 5 && stem(candNorm) === stem(hintNorm);
}

export function docDateToIso(docDate: string | undefined): string | null {
  if (!docDate) return null;
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(docDate.trim());
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}
