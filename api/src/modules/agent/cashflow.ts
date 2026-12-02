import { toKop } from '@vadarod/shared';
import { extractAmount } from '../../ai/nlu.js';
export type CashflowEventInput = {
  date: string; // YYYY-MM-DD
  amount: number;
  title: string;
  type: 'inflow' | 'outflow' | 'rehearsal';
};

export function asksAboutRisk(text: string) {
  return /почему.*(?:этот день|этот минимум|так мало|минимум|остаток)/iu.test(text);
}

export type CashflowDayResult = {
  date: string;
  opening: string;
  closing: string;
  risk?: boolean;
  events: Array<{ type: 'inflow' | 'outflow' | 'rehearsal'; amount: string; title: string }>;
  expandable: boolean;
};

export type CashflowResult = {
  month: string;
  days: CashflowDayResult[];
  summary: string;
  riskDate?: string;
  riskClosing?: string;
};

export type RehearsalInput = {
  amount: number;
  date: string;
  title?: string;
};

function money(n: number): string {
  return n.toFixed(2);
}

function daysInMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

function parseYmd(date: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

/**
 * Build a month cashflow strip from opening balance + scheduled events.
 * Marks the day with the minimum closing (and any negative closing) as risk.
 */
export function buildCashflowCalendar(params: {
  openingBalance: number;
  month: string; // YYYY-MM
  events: CashflowEventInput[];
  fromDate?: string;
  rehearsal?: RehearsalInput | null;
}): CashflowResult {
  const monthParts = /^(\d{4})-(\d{2})$/.exec(params.month);
  if (!monthParts) {
    throw new Error(`Invalid month: ${params.month}`);
  }
  const year = Number(monthParts[1]);
  const monthNum = Number(monthParts[2]);
  const dim = daysInMonth(year, monthNum - 1);

  const events = [...params.events];
  if (params.rehearsal && params.rehearsal.amount > 0) {
    events.push({
      date: params.rehearsal.date,
      amount: params.rehearsal.amount,
      title: params.rehearsal.title ?? 'Гипотетический платёж',
      type: 'rehearsal',
    });
  }

  const byDate = new Map<string, CashflowEventInput[]>();
  for (const event of events) {
    const parsed = parseYmd(event.date);
    if (!parsed || parsed.y !== year || parsed.m !== monthNum) continue;
    const list = byDate.get(event.date) ?? [];
    list.push(event);
    byDate.set(event.date, list);
  }

  const days: CashflowDayResult[] = [];
  let balance = params.openingBalance;
  let minClosing = Number.POSITIVE_INFINITY;
  let minDate: string | undefined;

  for (let day = 1; day <= dim; day++) {
    const date = `${year}-${String(monthNum).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (params.fromDate && date < params.fromDate) continue;
    const opening = balance;
    const dayEvents = byDate.get(date) ?? [];
    for (const event of dayEvents) {
      if (event.type === 'inflow') balance += event.amount;
      else balance -= event.amount;
    }
    const closing = balance;
    if (closing < minClosing) {
      minClosing = closing;
      minDate = date;
    }
    days.push({
      date,
      opening: money(opening),
      closing: money(closing),
      events: dayEvents.map((event) => ({
        type: event.type,
        amount: money(event.amount),
        title: event.title,
      })),
      expandable: true,
    });
  }

  for (const day of days) {
    const closingKop = toKop(day.closing);
    day.risk = day.date === minDate || closingKop < 0;
  }

  const riskDay = days.find((d) => d.date === minDate);
  const riskClosing = riskDay ? riskDay.closing : money(minClosing);
  const summary = riskDay
    ? `${formatRuDay(riskDay.date)} останется ${riskClosing} BYN` +
      (toKop(riskClosing) < 0 ? ' (кассовый риск).' : '.')
    : `Календарь на ${params.month} построен.`;

  return {
    month: params.month,
    days,
    summary,
    riskDate: minDate,
    riskClosing,
  };
}

function formatRuDay(ymd: string): string {
  const parsed = parseYmd(ymd);
  if (!parsed) return ymd;
  const months = [
    'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
    'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря',
  ];
  return `${parsed.d} ${months[parsed.m - 1]}`;
}

export function extractRehearsalFromText(
  text: string,
  fallbackDate?: string,
): RehearsalInput | null {
  const dateMatch = text.match(/(\d{4}-\d{2}-\d{2})/);
  const date = dateMatch?.[1] ?? fallbackDate;
  const { amount } = extractAmount(text);
  if (!amount || amount <= 0 || !date) return null;
  const parsedDate = new Date(date + 'T00:00:00Z');
  if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) return null;
  return dateMatch
    ? { amount, date }
    : { amount, date, title: 'Гипотетический платёж' };
}

export function rehearsalEdit(text: string, previous?: RehearsalInput, today?: string): RehearsalInput | null {
  if (!previous || !today) return null;
  const phrase = text.toLowerCase().replace(/[,.!?]/g, ' ').trim();
  const day = phrase.match(/^(?:подожди\s+)?(?:(?:а если|лучше|перенеси)\s+)?(?:в|на)\s+(понедельник|вторник|среду|четверг|пятницу|субботу|воскресенье)$/u);
  if (day) {
    const weekdays = ['воскресенье','понедельник','вторник','среду','четверг','пятницу','субботу'];
    const date = new Date(today + 'T00:00:00Z');
    date.setUTCDate(date.getUTCDate() + (weekdays.indexOf(day[1]!) - date.getUTCDay() + 7) % 7);
    return { ...previous, date: date.toISOString().slice(0, 10) };
  }
  const change = text.match(/^(?:и сумму|измени сумму на|а если)\s+(.+?)[.!?]*$/iu);
  if (!change) return null;
  const amount = /^полторы(?: тысячи)?$/iu.test(change[1]!) && previous.amount >= 1000 ? 1500 : extractAmount(change[1]!).amount;
  return amount && amount > 0 ? { ...previous, amount } : null;
}
