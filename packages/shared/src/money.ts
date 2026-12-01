/** Amounts are decimal strings in BYN for bank mock; display helpers use kopecks where needed. */

export function formatByn(amount: string | number): string {
  const n = typeof amount === "string" ? Number(amount) : amount;
  if (!Number.isFinite(n)) return "0,00 BYN";
  return `${n.toFixed(2).replace(".", ",")} BYN`;
}

export function parseAmount(value: string): number {
  const n = Number(String(value).replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}
