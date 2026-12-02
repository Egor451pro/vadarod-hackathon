export type AgentLocale = 'ru' | 'be' | 'en';

const messages = {
  ru: {
    buttonOnlyConfirm: 'Текстовое подтверждение отключено. Нажмите кнопку «Перейти к подписанию» в карточке платежа.',
    otpPrompt: 'Введите одноразовый код из SMS',
    insufficientFunds: 'Недостаточно средств',
    invalidIban: 'Некорректный IBAN получателя',
    aiPaused: 'Ответы ИИ временно остановлены оператором. Попробуйте позже.',
    staleConfirm: 'Реквизиты черновика изменились после подготовки. Подтверждение отклонено.',
  },
  be: {
    buttonOnlyConfirm: 'Тэкставае пацверджанне адключана. Націсніце кнопку «Перайсці да падпісання».',
    otpPrompt: 'Увядзіце аднаразовы код з SMS',
    insufficientFunds: 'Недастаткова сродкаў',
    invalidIban: 'Няправільны IBAN атрымальніка',
    aiPaused: 'Адказы ІІ часова спынены аператарам. Паспрабуйце пазней.',
    staleConfirm: 'Рэквізіты чарнавіка змяніліся. Пацверджанне адхілена.',
  },
  en: {
    buttonOnlyConfirm: 'Text confirmation is disabled. Press «Confirm» on the payment card.',
    otpPrompt: 'Enter the one-time SMS code',
    insufficientFunds: 'Insufficient funds',
    invalidIban: 'Invalid beneficiary IBAN',
    aiPaused: 'AI replies are paused by the operator. Try again later.',
    staleConfirm: 'Draft requisites changed after preparation. Confirmation rejected.',
  },
} as const;

export type AgentMessageKey = keyof typeof messages.ru;

export function t(locale: AgentLocale, key: AgentMessageKey): string {
  return messages[locale][key] ?? messages.ru[key];
}

export function detectLocale(text: string): AgentLocale {
  if (/\b(please|confirm|balance|payment)\b/i.test(text)) return 'en';
  if (/[ўі’']|калі\s+ласка|рахунак/i.test(text)) return 'be';
  return 'ru';
}
