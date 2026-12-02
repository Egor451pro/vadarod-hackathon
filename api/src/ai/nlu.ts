import { fromKop, isRunwayQuestion, kopToMajor, toKop } from '@vadarod/shared';
import { minskIsoDay } from './dates.js';
import type { AiContext } from './interface.js';
import type { Intent } from './demo.js';
import type { AiMessage } from './interface.js';

export type DateRange = {
  from?: string;
  to?: string;
  label: string;
  invalid?: true;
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

const monthGenitives = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
const spokenDateRange = new RegExp(
  `(?<!\\p{L})с\\s+(\\d{1,2})(?:\\s+(${monthGenitives.join('|')})(?:\\s+(20\\d{2})(?:\\s+года)?)?)?\\s+по\\s+(\\d{1,2})\\s+(${monthGenitives.join('|')})(?:\\s+(20\\d{2})(?:\\s+года)?)?(?!\\p{L})`,
  'iu',
);

const ORDINAL_DAYS: Record<string, number> = {
  первого: 1, второго: 2, третьего: 3, четвёртого: 4, четвертого: 4,
  пятого: 5, шестого: 6, седьмого: 7, восьмого: 8, девятого: 9, десятого: 10,
  одиннадцатого: 11, двенадцатого: 12, тринадцатого: 13, четырнадцатого: 14,
  пятнадцатого: 15, шестнадцатого: 16, семнадцатого: 17, восемнадцатого: 18,
  девятнадцатого: 19, двадцатого: 20, тридцатого: 30,
};

function normalizeSpokenDays(text: string): string {
  const ctxLookahead = `(?=\\s+(?:по|до|${monthGenitives.join('|')})(?!\\p{L}))`;
  return text
    .replace(/(\b\d{1,2})-(?:го|ого|е)(?!\p{L})/giu, '$1')
    .replace(
      new RegExp(`(?<!\\p{L})двадцать\\s+(первого|второго|третьего|четв[её]ртого|пятого|шестого|седьмого|восьмого|девятого)${ctxLookahead}`, 'giu'),
      (_, unit: string) => String(20 + (ORDINAL_DAYS[unit.toLowerCase()] ?? 0)),
    )
    .replace(
      new RegExp(`(?<!\\p{L})тридцать\\s+первого${ctxLookahead}`, 'giu'),
      '31',
    )
    .replace(
      new RegExp(`(?<!\\p{L})(${Object.keys(ORDINAL_DAYS).join('|')})${ctxLookahead}`, 'giu'),
      (match) => String(ORDINAL_DAYS[match.toLowerCase()] ?? match),
    );
}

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
  'платежное', 'платёжное', 'поручение',
  'месяц', 'прошлый', 'текущий', 'этот', 'неделю', 'неделя', 'сегодня', 'вчера',
  'хочу', 'можешь', 'нужно', 'надо', 'сделать', 'проверить', 'проверь', 'подскажи',
  'сколько', 'какие', 'где', 'кому-нибудь', 'деньгами',
  'но', 'прошлый', 'прошлом', 'прошлая', 'раз', 'раза', 'процент', 'процента', 'процентов',
  'досье', 'профиль', 'карточка', 'карточку', 'кто', 'такой', 'такая', 'такие',
  'увеличь', 'увеличить', 'уменьши', 'уменьшить', 'прибавь', 'добавь', 'снизь',
  'больше', 'меньше', 'выше', 'ниже', 'год', 'года', 'году', 'лет',
  'косарь', 'косаря', 'косарей', 'штука', 'штуки', 'штуку', 'штук',
  'пятихатка', 'пятихатку', 'полторашка', 'полторашку', 'сотка', 'сотку',
]);

export function extractDemoBankFault(text: string): string | undefined {
  const command = /^\s*\/bank-500(?:\s+([\s\S]+))?\s*$/u.exec(text);
  return command ? command[1]?.trim() || 'Покажи все операции' : undefined;
}

export const monthlyStartPattern = /(?<!\p{L})с\s+(?:(\d{1,2})\s+)?(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+(\d{4})(?!\d))?(?!\p{L})/iu;

export function monthlyExpense(text: string, previous?: number): number | undefined {
  const revision = previous !== undefined && /^(?:нет[, ]+|лучше\s+|а если\s+)?(?:(?:платить|тратить|плачу|переводить)\s+)?(?:по\s+|сумму\s+на\s+)(.+)$/iu.exec(text.trim());
  if (!revision && (!/(?:каждый месяц|ежемесячно|раз в месяц)/iu.test(text) || !/плачу|платить|платёж|платеж|трачу|расход|перевожу/iu.test(text))) return;
  const stopped = /(?:^|\s)(?:не|перестану|перестать)\s+(?:буду\s+)?(?:плачу|платить|трачу|тратить|перевожу|переводить)/iu.test(text);
  if (stopped && previous !== undefined) return 0;
  const clause = (revision ? revision[1]! : text).replace(forecastPeriodPattern, ' ');
  const amount = extractAmount(clause.replace(monthlyStartPattern, ' ').replace(/[?!]/gu, ' ')).amount;
  if (amount === null || amount < 0) return;
  return stopped ? 0 : amount;
}

export function analyticalFollowup(text: string, last: AiContext['lastResult']): { intent: Intent; query: string } | undefined {
  if (last?.intent === 'forecast' && monthlyExpense(text, last.monthlyExpense) !== undefined) return { intent: 'forecast', query: text };
  if (last?.intent === 'forecast' && (last.monthlyExpense ?? 0) > 0) {
    const dateOnly = text.trim().replace(/^(?:а если|тогда|лучше|поправка)[,\s]+/iu, '').replace(/[.!?]+$/u, '').trim();
    if (monthlyStartPattern.exec(dateOnly)?.[0] === dateOnly) {
      return { intent: 'forecast', query: dateOnly };
    }
  }
  if (last?.intent === 'cashflow' && /^\s*[\d.,]+(?:\s*(?:byn|рублей|рубля|рубль))?[?!.]?\s*$/iu.test(text)) {
    return { intent: 'cashflow', query: 'а если ' + text.trim() };
  }
  if (last?.intent !== 'forecast' && last?.intent !== 'runway' && last?.intent !== 'expenses') return;
  const reply = text.trim().replace(/^(?:а\s+)?/iu, '').replace(/[?!.]+$/u, '').trim();
  const periodOnly = forecastPeriodPattern.exec(reply)?.[0] === reply || /^(?:до конца (?:недели|месяца)|(?:за |в )?(?:прошл(?:ый|ом)|эт(?:от|ом)) месяц[ае]?|вчера|сегодня)$/iu.test(reply);
  const receiptsOnly = /^(?:с уч[её]том|без) (?:ожидаемых |будущих )?поступлений$/iu.test(reply);
  if (last.intent === 'expenses') {
    if (periodOnly && extractDateRange(reply)) return { intent: last.intent, query: reply };
  } else if (periodOnly || receiptsOnly) {
    if (periodOnly && !/^(?:на |через |до конца )/iu.test(reply)) return;
    const period = receiptsOnly && last.horizonDays ? `на ${last.horizonDays} дней` : '';
    const inflows = periodOnly && last.includeInflows ? 'с учётом поступлений' : '';
    return { intent: last.intent, query: [reply, period, inflows].join(' ').trim() };
  }
}

export function detectIntent(text: string): Intent {
  const t = text.toLowerCase().trim();

  if (
    /если\s+(?:я\s+)?(?:сегодня\s+|завтра\s+)?(?:заплачу|оплачу|переведу)/u.test(t) ||
    (/(?:заплачу|оплачу|переведу)/u.test(t) && /хватит|останет|до конца|разрыв|календар/u.test(t))
  ) {
    return 'cashflow';
  }
  if (isRunwayQuestion(t)) return 'runway';

  // Forecast before balance — «Прогноз баланса…» must not become a balance snapshot.
  if (/прогноз|план.*платеж|предстоит|кассов|разрыв/.test(t)) return 'forecast';

  // Cashflow calendar and short rehearsal follow-ups («а если 500»).
  if (
    /календар|репетиц|что будет если|если (?:я )?(?:заплачу|переведу|оплачу)|cashflow|кэш|кеш/.test(t) ||
    /^(?:а\s*)?если\s+\d+/u.test(t)
  ) {
    return 'cashflow';
  }

  // A quoted, hypothetical or negated transfer is not an instruction to create a draft.
  if (/(?:не (?:надо |нужно )?|как |можно ли |могу ли )(?:повтор|перев[ео]|платить|оплат|заплат|отправ)/u.test(t)) return 'clarify';
  if (/дос[ьъб]е|профиль\s+контрагент|карточк\p{L}*\s+контрагент|кто\s+так(?:ой|ая|ие)\s+/iu.test(t)) return 'counterparty_profile';
  if (/сравни\p{L}*\s+(?:период|месяц|расход|трат|этот\s+месяц)|сравнени\p{L}*\s+(?:период|месяц|расход|трат)|против\s+прошлого\s+(?:месяц|период)/iu.test(t)) return 'period_compare';
  if (/налогов\p{L}*\s+(?:чеклист|чек-лист|календар|обязательств)|чеклист\s+(?:ип|налог|обязательн|платеж)|чек-лист\s+(?:ип|налог|обязательн|платеж)|обязательн\p{L}*\s+(?:платеж|списан)|фсзн\s+и\s+налог|налоги\s+и\s+аренда|отлож\p{L}*\s+(?:\d+\s*%\s*)?(?:на\s+)?налог|сколько\s+отложить\s+на\s+налог|налогов\p{L}*\s+копилк/iu.test(t)) return 'obligations_checklist';
  if (/расход|потра[тч]|трат|сколько.*(?:заплатил|списал)|по контрагент|диаграмм|статистик/u.test(t)) return 'expenses';
  if (/баланс|остаток|сколько.*(на счет|на счёт|денег|средств)/.test(t)) return 'balance';
  if (/(?:создай|создать|активируй|пауза|приостанов)\s+правил|правил[оа]\s+платеж/u.test(t)) return 'manage_rules';
  if (/почему|объясни|как так|откуда|источник|как (?:это |ты )?(?:посчита|рассчита)/.test(t)) return 'explain';
  if (/где\s+(?:мои\s+)?деньг|куда\s+(?:ушл|дела|делись)|статус\s+(?:плат|перевод)|что\s+с\s+плат[её]ж/u.test(t)) {
    return 'where_money';
  }

  if (/^(?:повтори|повторить)\s+(?:ответ|расч[её]т|фразу|объяснение)(?!\p{L})/iu.test(t)) return 'explain';
  // Repeat / “as last time” before vague «как» explain/clarify paths.
  if (
    /^(?:пожалуйста[, ]+)?(?:повтори(?:ть)?|оплати как|как в прошл)|(?:плат[её]ж|оплати|переведи).*(?:снова|ещ[её] раз|как в прошл)/.test(t)
  ) {
    return 'repeat_payment';
  }

  const looksLikeSearch =
    /^(?:покажи|найди|найти|поиск|список|история)(?!\p{L})/iu.test(t) ||
    /(?<!\p{L})(?:покажи|найди|найти|список|история)\s+(?:все\s+)?(?:последн\p{L}*\s+)?(?:операц|платеж|платёж|перевод)/iu.test(t);

  if (!looksLikeSearch) {
    if (
      /(?:^|[\s,])(?:переведи|перевести|сделай\s+перевод|создай\s+перевод|отправь\s+(?:деньги|денег|плат[её]ж|перевод)|сделай\s+плат[её]ж(?:ное\s+поручение)?|создай\s+плат[её]ж(?:ное\s+поручение)?|новый\s+плат[её]ж|подготовь\s+плат[её]ж(?:ное\s+поручение)?|оплати|оплатить|заплати|заплатить)(?:$|[\s,.!?])/iu.test(t) ||
      /(?:перевод|плат[её]ж)\s+(?:на|для|в|ооо|оао|руп|ип|уп|-?\d|минус)/iu.test(t)
    ) {
      return 'create_payment';
    }
  }

  if (/операц|плат[её]ж|перевод|контрагент/.test(t) || /^(?:найди|найти)\s+/u.test(t)) {
    return 'search_ops';
  }
  return 'clarify';
}

const FOLLOWUP_PREFIX = /^(?:а\s+)?(?:теперь|ещё|еще|дальше|потом)(?!\p{L})[,:!?.\s]*/iu;

/** Last clear banking/user intent from session history (skips vague clarify turns). */
export function lastBankingUserIntent(history: AiMessage[]): Intent | null {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const message = history[i]!;
    if (message.role !== 'user') continue;
    const intent = detectIntent(message.text);
    if (intent !== 'clarify') return intent;
  }
  return null;
}

/**
 * Resolve short continuations like «а теперь расходы» against detectIntent after
 * stripping a follow-up prefix. Bare «а теперь» returns null (caller should clarify in context).
 */
export function resolveFollowupIntent(text: string, _history: AiMessage[]): Intent | null {
  const trimmed = text.trim();
  if (!trimmed || detectIntent(trimmed) !== 'clarify') return null;

  const stripped = trimmed.replace(FOLLOWUP_PREFIX, '').trim();
  if (stripped) {
    const again = detectIntent(stripped);
    if (again !== 'clarify') return again;
  }

  const afterA = /^а\s+(.+)$/iu.exec(trimmed)?.[1]?.trim();
  if (afterA) {
    const again = detectIntent(afterA);
    if (again !== 'clarify') return again;
  }

  return null;
}

/** True for short continuations that need session context, not a fresh LLM topic ask. */
export function isVagueContinuation(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || detectIntent(trimmed) !== 'clarify') return false;
  if (resolveFollowupIntent(trimmed, [])) return false;
  const withoutPrefix = trimmed.replace(FOLLOWUP_PREFIX, '').trim();
  if (FOLLOWUP_PREFIX.test(trimmed) && !withoutPrefix) return true;
  return trimmed.split(/\s+/u).length <= 3
    && /^(?:а|и|ну|так|ок|хорошо|дальше|ещё|еще|потом|теперь)(?!\p{L})/iu.test(trimmed);
}

/** Relative amount tweak for repeat payments: +10%, «на 10% больше». */
export function extractPercentAdjustment(text: string): number | null {
  const plus = text.match(/\+\s*(\d+(?:[.,]\d+)?)\s*%/u);
  if (plus) {
    const value = parseFloat(plus[1]!.replace(',', '.'));
    return Number.isFinite(value) ? value : null;
  }
  const more = text.match(/на\s+(\d+(?:[.,]\d+)?)\s*%\s*(?:больше|выше)/iu)
    ?? text.match(/(?:увелич\p{L}*|прибав\p{L}*|добав\p{L}*|подним\p{L}*)\s+(?:сумму\s+)?на\s+(\d+(?:[.,]\d+)?)\s*%/iu);
  if (more) {
    const value = parseFloat(more[1]!.replace(',', '.'));
    return Number.isFinite(value) ? value : null;
  }
  const less = text.match(/на\s+(\d+(?:[.,]\d+)?)\s*%\s*(?:меньше|ниже)/iu)
    ?? text.match(/(?:уменьш\p{L}*|сниз\p{L}*|убав\p{L}*)\s+(?:сумму\s+)?на\s+(\d+(?:[.,]\d+)?)\s*%/iu);
  if (less) {
    const value = parseFloat(less[1]!.replace(',', '.'));
    return Number.isFinite(value) ? -value : null;
  }
  return null;
}

export function extractDateRange(rawText: string): DateRange | null {
  const text = normalizeSpokenDays(rawText);
  const invalidDate = { label: 'Некорректная дата', invalid: true } as const;
  const isValid = (day: string) => {
    const date = new Date(day + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
  };
  const singleDay = (day: string, index: number): DateRange => {
    const qualifier = /(?:^|[^\p{L}])(начиная с|с|по|до)\s+$/iu.exec(text.slice(0, index))?.[1]?.toLowerCase();
    if (qualifier === 'с' || qualifier === 'начиная с') return { from: day, label: `с ${day}` };
    if (qualifier === 'по' || qualifier === 'до') return { to: day, label: `по ${day}` };
    return { from: day, to: day, label: day };
  };
  const isoPattern = /\b(\d{4}-\d{2}-\d{2})\b/g;
  const isoMatches = [...text.matchAll(isoPattern)].map((m) => m[1]!);
  if (isoMatches.some(day => !isValid(day))) return invalidDate;
  if (isoMatches.length >= 2) {
    const [a, b] = isoMatches[0]! <= isoMatches[1]! ? [isoMatches[0]!, isoMatches[1]!] : [isoMatches[1]!, isoMatches[0]!];
    return { from: a, to: b, label: `${a} — ${b}` };
  }
  if (isoMatches.length === 1) {
    return singleDay(isoMatches[0]!, text.indexOf(isoMatches[0]!));
  }

  const ruDates = [...text.matchAll(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g)];
  const ruMatches = ruDates.map(
    (m) => `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`,
  );
  if (ruMatches.some(day => !isValid(day))) return invalidDate;
  if (ruMatches.length >= 2) {
    const [a, b] = ruMatches[0]! <= ruMatches[1]! ? [ruMatches[0]!, ruMatches[1]!] : [ruMatches[1]!, ruMatches[0]!];
    return { from: a, to: b, label: `${a} — ${b}` };
  }
  if (ruMatches.length === 1) {
    return singleDay(ruMatches[0]!, ruDates[0]!.index);
  }

  const today = minskIsoDay(new Date());
  const spoken = spokenDateRange.exec(text);
  if (spoken) {
    const [, firstDay, firstMonth, firstYear, lastDay, lastMonth, lastYear] = spoken;
    const endMonth = monthGenitives.indexOf(lastMonth!.toLowerCase()) + 1;
    const startMonth = firstMonth ? monthGenitives.indexOf(firstMonth.toLowerCase()) + 1 : endMonth;
    const crossesYear = Number(startMonth > endMonth);
    const endYear = Number(lastYear ?? (firstYear ? Number(firstYear) + crossesYear : today.slice(0, 4)));
    const startYear = Number(firstYear ?? endYear - crossesYear);
    const from = `${startYear}-${String(startMonth).padStart(2, '0')}-${firstDay!.padStart(2, '0')}`;
    const to = `${endYear}-${String(endMonth).padStart(2, '0')}-${lastDay!.padStart(2, '0')}`;
    if (Number(firstDay) >= 1 && Number(firstDay) <= new Date(Date.UTC(startYear, startMonth, 0)).getUTCDate() &&
        Number(lastDay) >= 1 && Number(lastDay) <= new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate() && from <= to) {
      return { from, to, label: `${from} — ${to}` };
    }
    return invalidDate;
  }
  const exactDay = new RegExp(`(?<![\\p{L}\\d])(\\d{1,2})\\s+(${monthGenitives.join('|')})(?:\\s+(20\\d{2})(?!\\d))?(?!\\p{L})`, 'iu').exec(text);
  if (exactDay) {
    const month = monthGenitives.indexOf(exactDay[2]!.toLowerCase()) + 1;
    const day = `${exactDay[3] ?? today.slice(0, 4)}-${String(month).padStart(2, '0')}-${exactDay[1]!.padStart(2, '0')}`;
    return isValid(day) ? singleDay(day, exactDay.index) : invalidDate;
  }
  const anchor = new Date(today + 'T00:00:00Z');
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  if (/сегодня|вчера/iu.test(text)) {
    if (/вчера/iu.test(text)) anchor.setUTCDate(anchor.getUTCDate() - 1);
    return { from: iso(anchor), to: iso(anchor), label: iso(anchor) };
  }
  const daysBack = /за (?:последн(?:ие|их) )?(?:(\d+) (?:день|дня|дней)|неделю)/iu.exec(text);
  if (daysBack) {
    anchor.setUTCDate(anchor.getUTCDate() - Math.min(36500, Math.max(1, Number(daysBack[1] ?? 7))) + 1);
    return { from: iso(anchor), to: today, label: daysBack[0] };
  }
  const month = /(?:прошл(?:ый|ом)|эт(?:от|ом)|текущ(?:ий|ем)) месяц/iu.exec(text);
  if (month) {
    anchor.setUTCDate(1);
    if (/прошл/iu.test(month[0])) anchor.setUTCMonth(anchor.getUTCMonth() - 1);
    const from = iso(anchor);
    anchor.setUTCMonth(anchor.getUTCMonth() + 1, 0);
    return { from, to: iso(anchor), label: month[0] };
  }
  for (const [pattern, monthNum] of RU_MONTHS) {
    const m = new RegExp(`(?<!\\p{L})${pattern.source}(?!\\p{L})`, 'iu').exec(text);
    if (m) {
      const yearMatch = text.match(/\b(20\d{2})\b/);
      const year = yearMatch ? Number(yearMatch[1]) : anchor.getUTCFullYear();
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
  let cleaned = normalizeSpokenDays(text)
    .replace(spokenDateRange, ' ')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
    .replace(/\b\d{1,2}\.\d{1,2}\.\d{4}\b/g, ' ')
    .replace(/№\s*\d+/g, ' ')
    .replace(/\b[A-Z]{2}[A-Z0-9]{26}\b/gi, ' ')
    .replace(/(?:20\d{2}\s+)?года?(?!\p{L})/giu, ' ');

  for (const [pattern] of RU_MONTHS) {
    cleaned = cleaned.replace(new RegExp(`(?<!\\p{L})${pattern.source}(?!\\p{L})(?:\\s+20\\d{2})?`, 'giu'), ' ');
  }
  return cleaned;
}

const SPOKEN_HUNDREDS = ['сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];
const SPOKEN_TENS = ['двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
const SPOKEN_TEENS = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
const SPOKEN_UNITS = ['один|одна', 'два|две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];

const alternation = (words: string[]) => `(?:${words.join('|')})`;
const spokenUnderThousand = [
  `(?:${alternation(SPOKEN_HUNDREDS)})(?:\\s+(?:${alternation(SPOKEN_TEENS)}|${alternation(SPOKEN_TENS)}(?:\\s+${alternation(SPOKEN_UNITS)})?|${alternation(SPOKEN_UNITS)}))?`,
  alternation(SPOKEN_TEENS),
  `${alternation(SPOKEN_TENS)}(?:\\s+${alternation(SPOKEN_UNITS)})?`,
  alternation(SPOKEN_UNITS),
].join('|');
const spokenGroup = `(?:[1-9]\\d{0,2}|${spokenUnderThousand})`;
export const forecastPeriodPattern = new RegExp(
  `(?<!\\p{L})(?:на|через|за)\\s+(?:(\\d+|одну|${spokenUnderThousand})\\s+)?(день|дня|дней|недел\\p{L}*|месяц\\p{L}*)(?!\\p{L})`,
  'iu',
);
const currency = '(?:byn|бун|белорусских\\s+рублей|бел\\.?\\s*руб\\.?|руб(?:ль|ля|лей)?|₽)';
const spokenThousands = new RegExp(
  `(?<![\\p{L}\\p{N}.,])(?<negative>минус\\s+|-\\s*)?(?:(?<count>${spokenGroup})\\s+тысяч(?:а|и|у)?|тысяч[ау])(?:\\s+(?<rest>${spokenGroup})(?=\\s+${currency}(?!\\p{L})|[\\s.!?,]*$|\\s+(?:ООО|ОАО|РУП|УП|ИП|ЗАО|ЧУП)(?!\\p{L})))?(?:\\s+${currency})?(?![\\p{L}\\p{N}])`,
  'iu',
);
const spokenRubles = new RegExp(
  `(?<![\\p{L}\\p{N}.,])(?<negative>минус\\s+|-\\s*)?(?<rest>ноль|${spokenUnderThousand})\\s+${currency}(?!\\p{L})`,
  'iu',
);
const spokenValues = new Map([
  ...SPOKEN_HUNDREDS.map((word, index) => [word, (index + 1) * 100] as const),
  ...SPOKEN_TENS.map((word, index) => [word, (index + 2) * 10] as const),
  ...SPOKEN_TEENS.map((word, index) => [word, index + 10] as const),
  ...SPOKEN_UNITS.flatMap((forms, index) => forms.split('|').map((word) => [word, index + 1] as const)),
  ['ноль', 0] as const,
]);

export function spokenValue(group: string): number {
  if (group.toLowerCase() === 'одну') return 1;
  if (/^\d+$/.test(group)) return Number(group);
  return group.toLowerCase().split(/\s+/).reduce((total, word) => total + spokenValues.get(word)!, 0);
}

function extractSpokenAmount(text: string): { amount: number; raw: string } | undefined {
  const slang = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:(?<negative>минус\\s+|-\\s*)?(?:(?<count>${spokenGroup})\\s+)?)?(?<word>косар[ьяеюй]*|штук[аиу]?|пятихатк[аиу]?|полторашк[аиу]?|сотк[аиу]?)(?!\\p{L})`,
    'iu',
  ).exec(text);
  if (slang?.groups?.word) {
    const w = slang.groups.word.toLowerCase();
    const base = w.startsWith('косар') || w.startsWith('штук')
      ? 1000
      : w.startsWith('полтораш')
        ? 1500
        : w.startsWith('пятихат')
          ? 500
          : 100;
    const count = slang.groups.count ? spokenValue(slang.groups.count) : 1;
    const amount = (slang.groups.negative ? -1 : 1) * base * count;
    return { amount, raw: slang[0] };
  }
  const directK = text.match(/(?<![\p{L}\p{N}])(\d+)к(?!\p{L})/iu);
  if (directK) {
    return { amount: Number(directK[1]) * 1000, raw: directK[0] };
  }
  const kWithCurr = text.match(new RegExp(`(?<![\\p{L}\\p{N}])(\\d+)\\s+к\\s+${currency}(?!\\p{L})`, 'iu'));
  if (kWithCurr) {
    return { amount: Number(kWithCurr[1]) * 1000, raw: kWithCurr[0] };
  }
  const thousands = spokenThousands.exec(text);
  const match = thousands ?? spokenRubles.exec(text);
  if (!match?.groups) return undefined;
  const { count, rest, negative } = match.groups;
  const amount = (thousands ? (count ? spokenValue(count) : 1) * 1000 : 0) + (rest ? spokenValue(rest) : 0);
  return { amount: negative ? -amount : amount, raw: match[0] };
}

export function extractAmount(text: string): { amount: number | null; raw?: string; amountKop?: number } {
  const cleaned = stripDatesAndMeta(text).replace(/(\d)[ \u00a0\u202f](?=\d{3}(?!\d))/g, '$1');
  if (/(?<!\p{L})(?:миллион\p{L}*|миллиард\p{L}*|копеек|копейк\p{L}*|доллар(?:ов|а)?|евро|USD|EUR|RUB)(?!\p{L})/iu.test(cleaned)) {
    return { amount: null };
  }
  if (/\d[.,]\d+\s+тысяч|\d{4,}\s+тысяч/iu.test(cleaned)) return { amount: null };
  const spoken = extractSpokenAmount(cleaned);
  if (spoken) {
    // spoken amounts are whole BYN integers from word tables — convert via decimal string
    const amountKop = toKop(String(spoken.amount));
    return { amount: spoken.amount, raw: fromKop(amountKop), amountKop };
  }
  if (/(?<!\p{L})тысяч(?:и)?(?!\p{L})/iu.test(cleaned)) return { amount: null };
  const minusWord = cleaned.match(/(?<!\p{L})минус\s+(\d+(?:[.,]\d+)?)/iu);
  if (minusWord) {
    const raw = `-${minusWord[1]!.replace(',', '.')}`;
    const amountKop = toKop(raw);
    return { amount: kopToMajor(amountKop), raw, amountKop };
  }
  const negMatch = cleaned.match(/(?:^|\s)-\s*(\d+(?:[.,]\d+)?)/);
  if (negMatch) {
    const raw = `-${negMatch[1]!.replace(',', '.')}`;
    const amountKop = toKop(raw);
    return { amount: kopToMajor(amountKop), raw, amountKop };
  }

  const posMatch = cleaned.match(/(?:^|\s)(\d+(?:[.,]\d+)?)\s*(?:byn|бун|бел\.?\s*руб\.?|руб(?:л[яей]*)?|р\.?)?(?=$|[\s,.!?])/iu);
  if (posMatch) {
    const raw = posMatch[1]!.replace(',', '.');
    const amountKop = toKop(raw);
    return { amount: kopToMajor(amountKop), raw: posMatch[1], amountKop };
  }
  return { amount: null };
}

export function extractCounterpartyHint(text: string): string | undefined {
  const cleaned = stripDatesAndMeta(text)
    .replace(/за (?:последн(?:ие|их) )?\d+ (?:день|дня|дней)|(?:за |в )?(?:прошл(?:ый|ом)|эт(?:от|ом)|текущ(?:ий|ем)) месяц[ае]?/giu, ' ')
    .replace(/\+\s*\d+(?:[.,]\d+)?\s*%/gu, ' ')
    .replace(/на\s+\d+(?:[.,]\d+)?\s*%\s*(?:больше|выше|меньше|ниже)/giu, ' ')
    .replace(/(?:увелич\p{L}*|уменьш\p{L}*|прибав\p{L}*|добав\p{L}*|сниз\p{L}*|убав\p{L}*)\s+(?:сумму\s+)?на\s+\d+(?:[.,]\d+)?\s*%/giu, ' ')
    .replace(/как\s+в\s+прошл[а-яё]*\s*(?:раз[аеу]?)?/giu, ' ')
    .replace(/в\s+прошл[а-яё]*\s+раз[аеу]?/giu, ' ')
    .replace(/прошл[а-яё]+/giu, ' ')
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
  const spoken = extractSpokenAmount(stripDatesAndMeta(withoutPurpose));
  const { amount, raw } = extractAmount(withoutPurpose);
  const recipientText = spoken ? withoutPurpose.replace(spoken.raw, ' ') : withoutPurpose;
  const recipientHint = extractCounterpartyHint(recipientText.replace(/(?<!\p{L})тысяч(?:и)?\s+руб(?:ль|ля|лей)?(?!\p{L})/giu, ' '));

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
