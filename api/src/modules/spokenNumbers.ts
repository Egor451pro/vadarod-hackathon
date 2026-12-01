const units = 'ноль один два три четыре пять шесть семь восемь девять десять одиннадцать двенадцать тринадцать четырнадцать пятнадцать шестнадцать семнадцать восемнадцать девятнадцать'.split(' ');
const tens = ['', '', ...'двадцать тридцать сорок пятьдесят шестьдесят семьдесят восемьдесят девяносто'.split(' ')];
const hundreds = ['', ...'сто двести триста четыреста пятьсот шестьсот семьсот восемьсот девятьсот'.split(' ')];
function plural(n: number, forms: string[]) {
  const last = n % 10;
  return forms[n % 100 >= 11 && n % 100 <= 14 ? 2 : last === 1 ? 0 : last >= 2 && last <= 4 ? 1 : 2]!;
}
function integer(n: number, feminine = false): string {
  if (!n) return 'ноль';
  const words: string[] = [];
  for (const [scale, forms] of [[1e9, ['миллиард','миллиарда','миллиардов']], [1e6, ['миллион','миллиона','миллионов']], [1000, ['тысяча','тысячи','тысяч']]] as const) {
    const count = Math.floor(n / scale);
    if (count) words.push(integer(count, scale === 1000), plural(count, [...forms]));
    n %= scale;
  }
  if (n >= 100) words.push(hundreds[Math.floor(n / 100)]!);
  n %= 100;
  if (n >= 20) { words.push(tens[Math.floor(n / 10)]!); n %= 10; }
  if (n) words.push(feminine && n === 1 ? 'одна' : feminine && n === 2 ? 'две' : units[n]!);
  return words.join(' ');
}
export function spokenMoney(value: string) {
  const [whole, fraction = ''] = value.replace(/\s/g, '').replace(',', '.').replace(/^[−-]/, '').split('.');
  const n = Number(whole);
  const cents = Number(fraction.padEnd(2, '0'));
  return [ /^[−-]/.test(value) ? 'минус' : '', integer(n), plural(n, ['рубль','рубля','рублей']),
    cents ? integer(cents, true) : '', cents ? plural(cents, ['копейка','копейки','копеек']) : '',
  ].filter(Boolean).join(' ');
}
export function spokenDays(n: number) {
  return integer(n) + ' ' + plural(n, ['день','дня','дней']);
}

const dates = 'первое второе третье четвёртое пятое шестое седьмое восьмое девятое десятое одиннадцатое двенадцатое тринадцатое четырнадцатое пятнадцатое шестнадцатое семнадцатое восемнадцатое девятнадцатое двадцатое'.split(' ');
export function spokenDayOfMonth(n: number): string {
  if (n <= 20) return dates[n - 1]!;
  if (n === 30) return 'тридцатое';
  return (n === 31 ? 'тридцать ' : 'двадцать ') + dates[n % 10 - 1];
}
