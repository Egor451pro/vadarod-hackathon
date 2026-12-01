const actionLabels: Readonly<Record<string, string>> = {
  balance: 'проверили баланс',
  operations: 'посмотрели операции',
  expenses: 'посмотрели расходы',
  counterparties: 'посмотрели справочник контрагентов',
  forecast: 'построили прогноз',
  runway: 'оценили, на сколько хватит денег',
  calendar_cashflow: 'посмотрели календарь платежей',
  payment_cancelled: 'отменили черновик платежа',
  payment_draft: 'подготовили черновик платежа',
  otp_prompt: 'перешли к подтверждению платежа',
  document: 'отправили платёж после подтверждения',
};

export function isActionRecall(text: string): boolean {
  const request = text.trim().toLowerCase().replace(/ё/gu, 'е').replace(/[?!.]+$/u, '').trim();
  return /^(?:(?:а|и)\s+)?(?:(?:напомни|скажи|расскажи)[, ]+)?(?:что\s+(?:(?:мы|ты)\s+)?(?:уже\s+)?(?:сделал[аи]?|делал[аи]?|успел[аи]? сделать|успели посмотреть|смотрел[аи]?|посмотрел[аи]?|проверил[аи]?|показал[аи]?)|какие (?:действия|шаги) (?:мы |ты )?(?:уже )?(?:выполнил[аи]?|сделал[аи]?)|подведи итог(?:и)?)(?:\s+(?:до этого|раньше|уже|в (?:этом )?(?:чате|диалоге)|за этот чат|по чату))*$/u.test(request);
}

// Only server-generated card types enter the summary. Never quote a card payload or message.
export function summarizeActions(rows: readonly (readonly string[])[]): string {
  const actions = new Set<string>();
  for (const types of rows) {
    const action = types.includes('expenses') ? 'expenses'
      : types.includes('payment_diff') ? 'payment_draft'
        : types.find(type => Object.hasOwn(actionLabels, type));
    if (action) actions.add(actionLabels[action]!);
    if (actions.size >= 6) break;
  }
  if (!actions.size) return 'В этом чате пока нет действий, которые можно подытожить.';
  return `В этом чате мы ${[...actions].reverse().join(', ')}.`;
}
