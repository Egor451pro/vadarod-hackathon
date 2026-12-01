const date = new Intl.DateTimeFormat('ru-BY', {
  timeZone: 'Europe/Minsk',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const time = new Intl.DateTimeFormat('ru-BY', {
  timeZone: 'Europe/Minsk',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function formatMinskDateTime(value: Date): string {
  return `${date.format(value).replace(/\s*г\.$/u, ' года')} в ${time.format(value)} по Минску`;
}
