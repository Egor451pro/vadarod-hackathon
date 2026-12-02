/** Money as integer kopecks; JSON wire format stays decimal strings like `"840.50"`. */

export type MoneyString = string;

/**
 * Parse a decimal money string into integer kopecks (digit math, not float).
 * Numbers are rejected — pass a decimal string.
 */
export function toKop(value: string): number {
  if (typeof value !== 'string') {
    throw new TypeError('float/number for money is forbidden: pass a decimal string');
  }
  const normalized = value.trim().replace(/\s+/g, '').replace(',', '.');
  if (!normalized || normalized === '-' || normalized === '+' || normalized === '.') return 0;
  const sign = normalized.startsWith('-') ? -1 : 1;
  const unsigned = normalized.replace(/^[+-]/, '');
  if (!/^\d+(?:\.\d*)?$/.test(unsigned)) return 0;
  const [wholePart = '0', fracPart = ''] = unsigned.split('.');
  const whole = Number(wholePart);
  const frac = Number((fracPart + '00').slice(0, 2));
  const kop = whole * 100 + frac;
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

/** UI/chart boundary only: major-unit number from kop (not for business math). */
export function kopToMajor(kop: number): number {
  const rounded = Math.round(kop);
  const sign = rounded < 0 ? -1 : 1;
  const abs = Math.abs(rounded);
  return sign * (Math.floor(abs / 100) + (abs % 100) / 100);
}

/** Apply percent to kopecks with banker's half-up on the result. */
export function addPercentKop(kop: number, pct: number): number {
  return Math.round((kop * (100 + pct)) / 100);
}

export function sumKop(values: string[]): number {
  return values.reduce<number>((acc, value) => acc + toKop(value), 0);
}

export function formatByn(amount: string): string {
  const kop = toKop(amount);
  const [whole, frac] = fromKop(kop).replace('-', '').split('.');
  const sign = kop < 0 ? '-' : '';
  return `${sign}${whole},${frac} BYN`;
}

/** @deprecated Prefer toKop/fromKop; major units for legacy display only. */
export function parseAmount(value: string): number {
  return kopToMajor(toKop(value));
}
