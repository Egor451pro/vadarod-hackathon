import { normalizeCpName } from './nlu.js';

const DAY_MS = 86_400_000;
export const HISTORY_DAYS = 30;
const MAX_HORIZON = 365;
const DEFAULT_HORIZON = 90;

export function addDays(date: string, days: number) {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * DAY_MS).toISOString().slice(0, 10);
}

const monthNames = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');

export function monthlyExpenseStart(query: string, today: string): string | undefined {
  const match = /(?<!\p{L})с\s+(?:(\d{1,2})\s+)?(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?:\s+(\d{4})(?!\d))?(?!\p{L})/iu.exec(query);
  if (!match) return;
  const [year, month] = today.split('-').map(Number) as [number, number];
  const targetMonth = monthNames.indexOf(match[2]!.toLowerCase()) + 1;
  const targetYear = match[3] ? Number(match[3]) : year + Number(targetMonth < month);
  const day = Number(match[1] ?? 1);
  const monthEnd = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  if (day < 1 || day > monthEnd) return;
  return new Date(Date.UTC(targetYear, targetMonth - 1, day)).toISOString().slice(0, 10);
}

const countWords: Record<string, number> = {
  один: 1, одну: 1, одна: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5,
  шесть: 6, семь: 7, восемь: 8, девять: 9, десять: 10,
};

export function runwayOptions(query: string, today: string, defaultHorizon = DEFAULT_HORIZON) {
  const [year, month, day] = today.split('-').map(Number) as [number, number, number];
  const weekday = new Date(today + 'T00:00:00Z').getUTCDay() || 7;
  const interval = /(?:на\s+|через\s+)(?:(\d+|один|одну|одна|два|две|три|четыре|пять|шесть|семь|восемь|девять|десять)\s+)?(день|дня|дней|недел\p{L}*|месяц\p{L}*)(?!\p{L})/iu.exec(query);
  const requested = /до конца месяц/iu.test(query)
    ? new Date(Date.UTC(year, month, 0)).getUTCDate() - day + 1
    : /до конца недел/iu.test(query)
      ? 8 - weekday
      : interval
        ? (Number(interval[1]) || countWords[interval[1]?.toLowerCase() ?? ''] || 1) *
          (/^недел/iu.test(interval[2]!) ? 7 : /^месяц/iu.test(interval[2]!) ? 30 : 1)
        : undefined;
  const excludeInflows = /без (?:будущих |ожидаемых )?поступлен|не учитыва(?:й|я|ть).{0,26}поступлен/iu.test(query);
  const includeInflows = !excludeInflows && /(?:с уч[её]том|учитывая|включая)\s+(?:ожидаем\p{L}*\s+|будущ\p{L}*\s+|запланированн\p{L}*\s+)?поступлен|если\s+(?:будут|придут)\s+поступлен/iu.test(query);
  return { horizonDays: Math.min(requested ?? defaultHorizon, MAX_HORIZON), requested, includeInflows };
}

type Payment = { date: string; amount: number; counterparty: string };

export function calculateRunway(params: {
  today: string;
  opening: number;
  horizonDays: number;
  history: Payment[];
  outflows: Payment[];
  inflows: Payment[];
}) {
  const { today, opening, horizonDays } = params;
  const historyStart = addDays(today, -HISTORY_DAYS);
  const endDate = addDays(today, horizonDays - 1);
  const history = params.history.filter(({ date, amount }) => date >= historyStart && date < today && amount > 0);
  const historicByRecipient = new Map<string, number>();
  for (const { amount, counterparty } of history) {
    const recipient = normalizeCpName(counterparty);
    historicByRecipient.set(recipient, (historicByRecipient.get(recipient) ?? 0) + amount);
  }
  const inPeriod = ({ date, amount }: Payment) => date >= today && date <= endDate && amount > 0;
  const outflows = params.outflows.filter(inPeriod);
  const inflows = params.inflows.filter(inPeriod);
  const byDay = new Map<string, number>();
  const plannedRecipientsByMonth = new Map<string, Set<string>>();
  for (const { date, amount, counterparty } of outflows) {
    byDay.set(date, (byDay.get(date) ?? 0) - amount);
    const month = date.slice(0, 7);
    const recipients = plannedRecipientsByMonth.get(month) ?? new Set<string>();
    const name = normalizeCpName(counterparty);
    if (name) recipients.add(name);
    plannedRecipientsByMonth.set(month, recipients);
  }
  for (const { date, amount } of inflows) {
    byDay.set(date, (byDay.get(date) ?? 0) + amount);
  }

  const totalHistory = history.reduce((total, { amount }) => total + amount, 0);
  const typicalPerMonth = new Map<string, number>();
  for (const [month, recipients] of plannedRecipientsByMonth) {
    const overlap = [...recipients].reduce((total, recipient) => total + (historicByRecipient.get(recipient) ?? 0), 0);
    typicalPerMonth.set(month, (totalHistory - overlap) / HISTORY_DAYS);
  }

  let balance = opening;
  let shortfall: { date: string; daysCovered: number; shortage: number } | undefined;
  for (let day = 0; day < horizonDays; day++) {
    const date = addDays(today, day);
    if (day > 0) balance -= typicalPerMonth.get(date.slice(0, 7)) ?? (totalHistory / HISTORY_DAYS);
    balance += byDay.get(date) ?? 0;
    if (!shortfall && Math.round(balance * 100) < 0) {
      shortfall = { date, daysCovered: day, shortage: -balance };
    }
  }

  return {
    shortfall,
    endingBalance: balance,
    historyCount: history.length,
    typicalDaily: totalHistory / HISTORY_DAYS,
    scheduledOutflow: outflows.reduce((total, { amount }) => total + amount, 0),
    scheduledInflow: inflows.reduce((total, { amount }) => total + amount, 0),
  };
}
