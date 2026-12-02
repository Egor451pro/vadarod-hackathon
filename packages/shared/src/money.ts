/** Money as integer kopecks; JSON wire format stays decimal strings like `"840.50"`. */

export type MoneyString = string;

/** Parse BYN string/number into integer kopecks (half-up via digit math, not float). */
export function toKop(value: string | number): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return 0;
    return Math.round(value * 100);
  }
  const normalized = String(value).trim().replace(/\s+/g, '').replace(',', '.');
  if (!normalized || normalized === '-' || normalized === '+' || normalized === '.') return 0;
  const sign = normalized.startsWith('-') ? -1 : 1;
  const unsigned = normalized.replace(/^[+-]/, '');
  if (!/^\d+(?:\.\d*)?$/.test(unsigned)) return 0;
  const [wholePart = '0', fracPart = ''] = unsigned.split('.');
  const kop = Number(wholePart) * 100 + Number((fracPart + '00').slice(0, 2));
  return sign * (Number.isFinite(kop) ? kop : 0);
}

/** Format integer kopecks as bank decimal string `"1234.56"`. */
export function fromKop(kop: number): MoneyString {
  const rounded = Math.round(kop);
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}${whole}.${frac}`;
}

/** Apply percent to kopecks with banker's half-up on the result. */
export function addPercentKop(kop: number, pct: number): number {
  return Math.round((kop * (100 + pct)) / 100);
}

export function sumKop(values: Array<string | number>): number {
  return values.reduce<number>((acc, value) => acc + toKop(value), 0);
}

export function formatByn(amount: string | number): string {
  const kop = toKop(amount);
  const [whole, frac] = fromKop(kop).replace('-', '').split('.');
  const sign = toKop(amount) < 0 ? '-' : '';
  return `${sign}${whole},${frac} BYN`;
}

/** @deprecated Prefer toKop/fromKop for business math; kept for display/parse helpers. */
export function parseAmount(value: string): number {
  return toKop(value) / 100;
}
