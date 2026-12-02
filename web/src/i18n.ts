export type UiLocale = 'ru' | 'be' | 'en';

const STORAGE_KEY = 'rahunak.locale';

const dict = {
  ru: {
    agentFab: 'ИИ агент',
    langLabel: 'Язык',
    auditTitle: 'Журнал аудита',
    agentRail: 'Ход агента',
  },
  be: {
    agentFab: 'ІІ агент',
    langLabel: 'Мова',
    auditTitle: 'Журнал аўдыту',
    agentRail: 'Ход агента',
  },
  en: {
    agentFab: 'AI agent',
    langLabel: 'Language',
    auditTitle: 'Audit log',
    agentRail: 'Agent steps',
  },
} as const;

export type UiMessageKey = keyof typeof dict.ru;

export function getUiLocale(): UiLocale {
  const stored = localStorage.getItem(STORAGE_KEY);
  if (stored === 'ru' || stored === 'be' || stored === 'en') return stored;
  return 'ru';
}

export function setUiLocale(locale: UiLocale) {
  localStorage.setItem(STORAGE_KEY, locale);
  document.documentElement.lang = locale === 'be' ? 'be' : locale;
}

export function ut(key: UiMessageKey, locale = getUiLocale()): string {
  return dict[locale][key] ?? dict.ru[key];
}
