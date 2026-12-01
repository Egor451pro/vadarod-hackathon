import { spokenDayOfMonth, spokenDays, spokenMoney } from './spokenNumbers.js';

export function spokenSummary(text: string): string {
  const fixed = [
    'Тест', 'Здравствуйте! Чем могу помочь?',
    'Проверьте карточку платежа и введите код подписи.',
  ];
  if (fixed.includes(text)) return text;
  const figures: string[] = [];
  const date = text.match(/(?<!\d)([12]\d|3[01]|0?[1-9])\s+(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)(?!\p{L})/iu);
  if (date) figures.push('Дата: ' + spokenDayOfMonth(Number(date[1])) + ' ' + date[2] + '.');
  for (const match of text.matchAll(/(?<![\p{L}\d.,])([−-]?(?:\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d{1,12})(?:[.,]\d{1,2})?)\s*BYN(?!\p{L})/giu)) {
    if (match[1]!.replace(/\D/g,'').length > 14) continue;
    const before = text.slice(0, match.index);
    const label = /не хватит[^.!?]{0,20}$/iu.test(before) ? 'Не хватит' :
      /останется[^.!?]{0,15}$/iu.test(before) ? 'Останется' :
      /баланс|остаток|остатки/iu.test(before.slice(-50)) ? 'Остаток' : 'Сумма';
    const phrase = label + ': ' + spokenMoney(match[1]!) + '.';
    if (!figures.includes(phrase)) figures.push(phrase);
    if (figures.length === 4) break;
  }
  const duration = text.match(/(?<!\d)(\d{1,3})\s+(?:день|дня|дней)(?!\p{L})/iu);
  if (duration) figures.push('Период: ' + spokenDays(Number(duration[1])) + '.');
  if (figures.length) return figures.join(' ');
  if (/код подпис|одноразов|OTP/iu.test(text)) return 'Проверьте запрос на подтверждение на экране.';
  if (/ошибк|не удалось|недостаточно/iu.test(text)) return 'Возникла проблема. Подробности на экране.';
  if (/какую сумму|укажите сумму/iu.test(text)) return 'Какую сумму проверить?';
  if (/кому перевести|укажите получателя/iu.test(text)) return 'Уточните получателя.';
  if (/черновик/iu.test(text)) return 'Проверьте данные черновика на экране.';
  if (/календар|репетици/iu.test(text)) return 'Календарь платежей обновлён. Можно изменить сумму или дату.';
  if (/прогноз/iu.test(text)) return 'Прогноз готов. Посмотрите результат на экране.';
  if (/\?\s*$/u.test(text)) return 'Нужно уточнение. Посмотрите вопрос на экране.';
  return 'Ответ готов. Подробности на экране.';
}
