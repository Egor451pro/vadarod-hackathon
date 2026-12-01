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

export function formatMinskDate(value: Date): string {
  return date.format(value).replace(/\s*г\.$/u, ' года');
}

export function minskIsoDay(value: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Europe/Minsk' }).format(value);
}

export function formatMinskDateTime(value: Date): string {
  return `${formatMinskDate(value)} в ${time.format(value)} по Минску`;
}
