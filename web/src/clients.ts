export const DEMO_CLIENTS = [
  { id: 2000000020, name: "ИП Васин Александр Сергеевич" },
  { id: 2000000021, name: "ИП Петров Петр Сергеевич" },
  { id: 2000000022, name: "ИП Белый Александр Александрович" },
  { id: 2000000023, name: "ИП Хмурый Виктор Александрович" },
  { id: 2000000030, name: "ОАО НЕФТЕХИМ" },
  { id: 2000000031, name: "ОАО МотоДеталь" },
  { id: 2000000032, name: "РУП Минскэнерго" },
  { id: 2000000033, name: "ОАО Пожснаб" },
] as const;

export function shortName(name: string): string {
  if (name.length <= 22) return name.toUpperCase();
  return `${name.slice(0, 20).toUpperCase()}…`;
}
