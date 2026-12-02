import { fromKop, toKop } from '@vadarod/shared';
import { forecastPeriodPattern, monthlyStartPattern, normalizeCpName, spokenValue } from './nlu.js';

const DAY_MS = 86_400_000;
export const HISTORY_DAYS = 30;
const MAX_HORIZON = 365;
const DEFAULT_HORIZON = 90;

export function addDays(date: string, days: number) {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * DAY_MS).toISOString().slice(0, 10);
}

const monthNames = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');

export function monthlyExpenseStart(query: string, today: string): string | null | undefined {
  const match = monthlyStartPattern.exec(query);
  if (!match) return;
  const [year, month] = today.split('-').map(Number) as [number, number];
  const targetMonth = monthNames.indexOf(match[2]!.toLowerCase()) + 1;
  const targetYear = match[3] ? Number(match[3]) : year + Number(targetMonth < month);
  const day = Number(match[1] ?? 1);
  const monthEnd = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  if (day < 1 || day > monthEnd || targetYear < 1900) return null;
  return new Date(Date.UTC(targetYear, targetMonth - 1, day)).toISOString().slice(0, 10);
}

export function runwayOptions(query: string, today: string, defaultHorizon = DEFAULT_HORIZON) {
  const [year, month, day] = today.split('-').map(Number) as [number, number, number];
  const weekday = new Date(today + 'T00:00:00Z').getUTCDay() || 7;
  const interval = forecastPeriodPattern.exec(query);
  const requested = /до конца месяц/iu.test(query)
    ? new Date(Date.UTC(year, month, 0)).getUTCDate() - day + 1
    : /до конца недел/iu.test(query)
      ? 8 - weekday
      : interval
        ? (interval[1] ? Math.max(1, spokenValue(interval[1])) : 1) *
          (/^недел/iu.test(interval[2]!) ? 7 : /^месяц/iu.test(interval[2]!) ? 30 : 1)
        : undefined;
  const excludeInflows = /без (?:будущих |ожидаемых )?поступлен|не учитыва(?:й|я|ть).{0,26}поступлен/iu.test(query);
  const includeInflows = !excludeInflows && /(?:с уч[её]том|учитывая|включая)\s+(?:ожидаем\p{L}*\s+|будущ\p{L}*\s+|запланированн\p{L}*\s+)?поступлен|если\s+(?:будут|придут)\s+поступлен/iu.test(query);
  return { horizonDays: Math.min(requested ?? defaultHorizon, MAX_HORIZON), requested, includeInflows };
}

/** Payment amounts are integer kopecks. */
type Payment = { date: string; amountKop: number; counterparty: string };

export function calculateRunway(params: {
  today: string;
  openingKop: number;
  horizonDays: number;
  history: Payment[];
  outflows: Payment[];
  inflows: Payment[];
}) {
  const { today, openingKop, horizonDays } = params;
  const historyStart = addDays(today, -HISTORY_DAYS);
  const endDate = addDays(today, horizonDays - 1);
  const history = params.history.filter(({ date, amountKop }) => date >= historyStart && date < today && amountKop > 0);
  const historicByRecipient = new Map<string, number>();
  for (const { amountKop, counterparty } of history) {
    const recipient = normalizeCpName(counterparty);
    historicByRecipient.set(recipient, (historicByRecipient.get(recipient) ?? 0) + amountKop);
  }
  const inPeriod = ({ date, amountKop }: Payment) => date >= today && date <= endDate && amountKop > 0;
  const outflows = params.outflows.filter(inPeriod);
  const inflows = params.inflows.filter(inPeriod);
  const byDay = new Map<string, number>();
  const plannedRecipientsByMonth = new Map<string, Set<string>>();
  for (const { date, amountKop, counterparty } of outflows) {
    byDay.set(date, (byDay.get(date) ?? 0) - amountKop);
    const month = date.slice(0, 7);
    const recipients = plannedRecipientsByMonth.get(month) ?? new Set<string>();
    const name = normalizeCpName(counterparty);
    if (name) recipients.add(name);
    plannedRecipientsByMonth.set(month, recipients);
  }
  for (const { date, amountKop } of inflows) {
    byDay.set(date, (byDay.get(date) ?? 0) + amountKop);
  }

  const totalHistoryKop = history.reduce((total, { amountKop }) => total + amountKop, 0);
  const typicalPerMonth = new Map<string, number>();
  for (const [month, recipients] of plannedRecipientsByMonth) {
    const overlap = [...recipients].reduce((total, recipient) => total + (historicByRecipient.get(recipient) ?? 0), 0);
    typicalPerMonth.set(month, Math.round((totalHistoryKop - overlap) / HISTORY_DAYS));
  }

  let balanceKop = openingKop;
  let shortfall: { date: string; daysCovered: number; shortageKop: number } | undefined;
  for (let day = 0; day < horizonDays; day++) {
    const date = addDays(today, day);
    if (day > 0) balanceKop -= typicalPerMonth.get(date.slice(0, 7)) ?? Math.round(totalHistoryKop / HISTORY_DAYS);
    balanceKop += byDay.get(date) ?? 0;
    if (!shortfall && balanceKop < 0) {
      shortfall = { date, daysCovered: day, shortageKop: -balanceKop };
    }
  }

  return {
    shortfall: shortfall
      ? { date: shortfall.date, daysCovered: shortfall.daysCovered, shortage: fromKop(shortfall.shortageKop) }
      : undefined,
    endingBalance: fromKop(balanceKop),
    endingBalanceKop: balanceKop,
    historyCount: history.length,
    typicalDaily: fromKop(Math.round(totalHistoryKop / HISTORY_DAYS)),
    scheduledOutflow: fromKop(outflows.reduce((total, { amountKop }) => total + amountKop, 0)),
    scheduledInflow: fromKop(inflows.reduce((total, { amountKop }) => total + amountKop, 0)),
  };
}

export function paymentKop(amount: string): number {
  return toKop(amount);
}
