// Only fixed wording and explicitly labelled monetary values reach the synthesizer.
export function spokenSummary(text: string): string {
  const fixed = [
    'Тест', 'Здравствуйте! Чем могу помочь?',
    'Проверьте карточку платежа и введите код подписи.',
  ];
  if (fixed.includes(text)) return text;
  if (/код подпис|одноразов|OTP/iu.test(text)) return 'Проверьте запрос на подтверждение на экране.';
  if (/ошибк|не удалось|недостаточно/iu.test(text)) return 'Возникла проблема. Подробности на экране.';
  if (/какую сумму|укажите сумму/iu.test(text)) return 'Какую сумму проверить?';
  if (/кому перевести|укажите получателя/iu.test(text)) return 'Уточните получателя.';
  if (/черновик/iu.test(text)) return 'Проверьте данные черновика на экране.';
  const balance = text.match(/(?:остаток|баланс)\s*[:—–]?\s*(-?\d{1,8}(?:[.,]\d{1,2})?)\s+BYN(?!\p{L})/iu);
  if (balance) return `Остаток по расчёту: ${balance[1]} белорусских рублей. Подробности на экране.`;
  if (/календар|репетици/iu.test(text)) return 'Календарь платежей обновлён. Можно изменить сумму или дату.';
  if (/прогноз/iu.test(text)) return 'Прогноз готов. Посмотрите результат на экране.';
  if (/\?\s*$/u.test(text)) return 'Нужно уточнение. Посмотрите вопрос на экране.';
  return 'Ответ готов. Подробности на экране.';
}
