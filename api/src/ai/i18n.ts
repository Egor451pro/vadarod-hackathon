export type AgentLocale = 'ru' | 'be' | 'en';

const messages = {
  ru: {
    buttonOnlyConfirm: 'Текстовое подтверждение отключено. Нажмите кнопку «Перейти к подписанию» в карточке платежа.',
    otpPrompt: 'Введите одноразовый код из SMS',
    insufficientFunds: 'Недостаточно средств',
    invalidIban: 'Некорректный IBAN получателя',
    aiPaused: 'Ответы ИИ временно остановлены оператором. Попробуйте позже.',
    staleConfirm: 'Реквизиты черновика изменились после подготовки. Подтверждение отклонено.',
    payReady: 'Черновик платежа подготовлен. Подтвердите отправку кнопкой — без неё деньги не уйдут.',
    payCancelled: 'Остановился. Платёж не отправлен, деньги не списывались.',
    payAccepted: 'Подтверждение получено. Введите OTP-код (в DEMO_MODE: 000000).',
    clarifyRecipient: 'Уточните получателя — для кого искать платёж?',
    clarifyAmount: 'Какую сумму перевести? Например: 480 BYN.',
    clarifyBoth: 'Укажите сумму и получателя — без этого я не смогу подготовить платёж.',
    modelBlocked: 'Публичная модель не разрешена оператором (allow_public=false).',
    planBalance: 'Получить профиль клиента|Запросить остаток по каждому счёту',
    planPay: 'Определить получателя и сумму|Проверить реквизиты и остаток|Создать черновик|Запросить подтверждение',
    planForecast: 'Получить остатки счетов|Собрать известные будущие списания|Посчитать и отделить факты от допущений',
    wmCalm: 'Спокойно, деньги не потерялись. Вот что с ними сейчас:',
  },
  be: {
    buttonOnlyConfirm: 'Тэкставае пацверджанне адключана. Націсніце кнопку «Перайсці да падпісання».',
    otpPrompt: 'Увядзіце аднаразовы код з SMS',
    insufficientFunds: 'Недастаткова сродкаў',
    invalidIban: 'Няправільны IBAN атрымальніка',
    aiPaused: 'Адказы ІІ часова спынены аператарам. Паспрабуйце пазней.',
    staleConfirm: 'Рэквізіты чарнавіка змяніліся. Пацверджанне адхілена.',
    payReady: 'Чарнавік плацяжу падрыхтаваны. Пацвердзіце адпраўку кнопкай — без яе грошы не пойдуць.',
    payCancelled: 'Спыніўся. Плацёж не адпраўлены, грошы не спісваліся.',
    payAccepted: 'Пацвярджэнне атрымана. Увядзіце OTP-код (у DEMO_MODE: 000000).',
    clarifyRecipient: 'Удакладніце атрымальніка — для каго шукаць плацёж?',
    clarifyAmount: 'Якую суму пералічыць? Напрыклад: 480 BYN.',
    clarifyBoth: 'Укажыце суму і атрымальніка — без гэтага я не змагу падрыхтаваць плацёж.',
    modelBlocked: 'Публічная мадэль не дазволена аператарам (allow_public=false).',
    planBalance: 'Атрымаць профіль кліента|Запытаць рэшту па кожным рахунку',
    planPay: 'Вызначыць атрымальніка і суму|Праверыць рэквізіты і рэшту|Стварыць чарнавік|Запытаць пацвярджэнне',
    planForecast: 'Атрымаць рэшту на рахунках|Сабраць вядомыя будучыя спісанні|Палічыць і аддзяліць факты ад дапушчэнняў',
    wmCalm: 'Спакойна, грошы не згубіліся. Вось што з імі зараз:',
  },
  en: {
    buttonOnlyConfirm: 'Text confirmation is disabled. Press «Confirm» on the payment card.',
    otpPrompt: 'Enter the one-time SMS code',
    insufficientFunds: 'Insufficient funds',
    invalidIban: 'Invalid beneficiary IBAN',
    aiPaused: 'AI replies are paused by the operator. Try again later.',
    staleConfirm: 'Draft requisites changed after preparation. Confirmation rejected.',
    payReady: 'The payment draft is ready. Confirm with the button — nothing leaves without it.',
    payCancelled: 'Stopped. Nothing was sent, no money moved.',
    payAccepted: 'Confirmation received. Enter the OTP code (DEMO_MODE: 000000).',
    clarifyRecipient: 'Which recipient should I look for?',
    clarifyAmount: 'How much should I send? For example: 480 BYN.',
    clarifyBoth: 'Please give the amount and the recipient — I cannot prepare a payment without them.',
    modelBlocked: 'Public model is not allowed by the operator (allow_public=false).',
    planBalance: 'Get the client profile|Query each account balance',
    planPay: 'Identify recipient and amount|Check details and balance|Create a draft|Ask for confirmation',
    planForecast: 'Get account balances|Collect known upcoming debits|Calculate and separate facts from assumptions',
    wmCalm: "Don't worry, the money isn't lost. Here's where it is now:",
  },
} as const;

export type AgentMessageKey = keyof typeof messages.ru;

export function t(locale: AgentLocale, key: AgentMessageKey): string {
  return messages[locale][key] ?? messages.ru[key];
}

export function detectLocale(text: string): AgentLocale {
  if (/\b(please|confirm|balance|payment|show|how much)\b/i.test(text)) return 'en';
  if (/[ўі’']|калі\s+ласка|рахунак|пакажы/i.test(text)) return 'be';
  return 'ru';
}
