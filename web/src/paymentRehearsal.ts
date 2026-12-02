import type { CashflowDay } from "@vadarod/shared";

export const paymentRehearsalPrompt = "Найти дату платежа";
export const paymentRehearsalLink = "payment-date";
export const paymentRehearsalPeriod = {
  start: "2026-12-16",
  end: "2026-12-31",
  payment: "2026-12-18",
  revenue: "2026-12-20",
  delayedRevenue: "2026-12-22",
};
export const paymentRehearsalAmount = { initial: 2600, min: 500, max: 50000 };

type Event = CashflowDay["events"][number] & { date: string };

const dates = Array.from({ length: 16 }, (_, index) => `2026-12-${index + 16}`);
const openingKopecks = 2_495_000;

export function calculatePaymentRehearsal(amount: number, date: string, delayed: boolean) {
  const revenueDate = delayed ? paymentRehearsalPeriod.delayedRevenue : paymentRehearsalPeriod.revenue;
  const fixedEvents: Event[] = [
    { date: paymentRehearsalPeriod.start, type: "inflow", amount: "3200.00", title: "Оплата от ООО «Белта»" },
    { date: paymentRehearsalPeriod.payment, type: "outflow", amount: "24150.00", title: "Аренда и ФСЗН" },
    { date: revenueDate, type: "inflow", amount: "11000.00", title: "Выручка по эквайрингу" },
  ];

  function project(paymentDate: string) {
    const payment: Event = {
      date: paymentDate,
      type: "rehearsal",
      amount: (Math.round(amount * 100) / 100).toFixed(2),
      title: "Планируемый платёж",
    };
    const events = [...fixedEvents, payment];
    let balance = openingKopecks;
    let minimum = openingKopecks;
    let firstDeficit: string | undefined;
    const days: CashflowDay[] = dates.map((day) => {
      const opening = balance;
      const dayEvents = events.filter((event) => event.date === day);
      for (const event of dayEvents) {
        const kopecks = Math.round(Number(event.amount) * 100);
        balance += event.type === "inflow" ? kopecks : -kopecks;
        minimum = Math.min(minimum, balance);
        if (balance < 0) firstDeficit ??= day;
      }
      return {
        date: day,
        opening: (opening / 100).toFixed(2),
        closing: (balance / 100).toFixed(2),
        risk: balance < 0,
        events: dayEvents,
        expandable: true,
      };
    });
    return { days, minimum: minimum / 100, firstDeficit };
  }

  const current = project(date);
  let recommendation: { date: string; minimum: number; afterRevenue: boolean } | undefined;
  if (current.minimum < 0) {
    for (const candidate of dates) {
      if (candidate <= date) continue;
      const alternative = project(candidate);
      if (alternative.minimum >= 0) {
        recommendation = {
          date: candidate,
          minimum: alternative.minimum,
          afterRevenue: candidate === revenueDate,
        };
        break;
      }
    }
  }
  return {
    ...current,
    days: current.days.filter((day) => day.events.length > 0),
    recommendation,
    afterRevenue: date === revenueDate,
  };
}
