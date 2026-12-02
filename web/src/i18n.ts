export type UiLang = "ru" | "be" | "en" | "zh";
export type UiLocale = UiLang;

export const UI_LANGS: Array<{ id: UiLang; code: string; label: string }> = [
  { id: "ru", code: "RU", label: "Русский" },
  { id: "be", code: "BE", label: "Беларуская" },
  { id: "en", code: "EN", label: "English" },
  { id: "zh", code: "ZH", label: "中文" },
];

const LANG_KEY = "rakhunak-lang";

export function readUiLang(): UiLang {
  try {
    const val = localStorage.getItem(LANG_KEY);
    if (val === "be" || val === "ru" || val === "en" || val === "zh") return val;
  } catch {
    // Ignore storage errors in restricted environments.
  }
  return "ru";
}

export function saveUiLang(lang: UiLang) {
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // Ignore storage errors.
  }
}

export function nextUiLang(cur: UiLang): UiLang {
  const order: UiLang[] = ["ru", "be", "en", "zh"];
  return order[(order.indexOf(cur) + 1) % order.length]!;
}

export interface UiCopy {
  loginTitle: string;
  loginSub: string;
  loginClient: string;
  loginKey: string;
  loginBtn: string;
  organization: string;
  checkingAccount: string;
  totalAvailable: string;
  cards: string;
  requisites: string;
  statement: string;
  limits: string;
  toSign: string;
  newDocs: string;
  correspondence: string;
  aiChat: string;
  operations: string;
  allAccounts: string;
  filterAll: string;
  filterIn: string;
  filterOut: string;
  navHome: string;
  navDocs: string;
  navPayments: string;
  navProducts: string;
  navInfo: string;
  assistantTitle: string;
  online: string;
  listening: string;
  welcomeTitle: string;
  inputPlaceholder: string;
  settingsTitle: string;
  voiceTitle: string;
  previewBtn: string;
  testModeTitle: string;
  memoryBtn: string;
  auditBtn: string;
  langTitle: string;
  attachTitle: string;
}

const DICT: Record<UiLang, UiCopy> = {
  ru: {
    loginTitle: "СберБизнес · Рахунак",
    loginSub: "Демо-вход для защиты бизнеса и ИИ-ассистента",
    loginClient: "Организация",
    loginKey: "Ключ доступа демо",
    loginBtn: "Войти в демо-банк",
    organization: "Организация",
    checkingAccount: "Расчётный счёт",
    totalAvailable: "Всего доступно на счетах:",
    cards: "Карты",
    requisites: "Реквизиты",
    statement: "Выписка",
    limits: "Огранич-я",
    toSign: "На подпись",
    newDocs: "Новых",
    correspondence: "Переписка",
    aiChat: "ИИ-чат",
    operations: "Операции по счетам",
    allAccounts: "По всем счетам",
    filterAll: "Все",
    filterIn: "Поступления",
    filterOut: "Списания",
    navHome: "Главная",
    navDocs: "Документы",
    navPayments: "Платежи",
    navProducts: "Продукты",
    navInfo: "Инфо",
    assistantTitle: "ИИ-ассистент",
    online: "Онлайн",
    listening: "Слушаю голос…",
    welcomeTitle: "Чем помочь?",
    inputPlaceholder: "Спросите ИИ-ассистента…",
    settingsTitle: "Настройки ассистента",
    voiceTitle: "Голос ассистента",
    previewBtn: "Прослушать",
    testModeTitle: "Режим тестирования",
    memoryBtn: "Безопасная память ассистента",
    auditBtn: "Журнал аудита",
    langTitle: "Язык интерфейса",
    attachTitle: "Загрузить фото или PDF счёта (OCR)",
  },
  be: {
    loginTitle: "СберБізнес · Рахунак",
    loginSub: "Дэма-ўваход у бізнес-банк і ІІ-асістэнт",
    loginClient: "Арганізацыя",
    loginKey: "Ключ доступу дэма",
    loginBtn: "Увайсці ў дэма-банк",
    organization: "Арганізацыя",
    checkingAccount: "Разліковы рахунак",
    totalAvailable: "Усяго даступна на рахунках:",
    cards: "Карты",
    requisites: "Рэквізіты",
    statement: "Выпіска",
    limits: "Абмеж-ні",
    toSign: "На подпіс",
    newDocs: "Новых",
    correspondence: "Перапіска",
    aiChat: "ІІ-чат",
    operations: "Аперацыі па рахунках",
    allAccounts: "Па ўсіх рахунках",
    filterAll: "Усе",
    filterIn: "Паступленні",
    filterOut: "Спісанні",
    navHome: "Галоўная",
    navDocs: "Дакументы",
    navPayments: "Плацяжы",
    navProducts: "Прадукты",
    navInfo: "Інфа",
    assistantTitle: "ІІ-асістэнт",
    online: "Анлайн",
    listening: "Слухаю голас…",
    welcomeTitle: "Чым дапамагчы?",
    inputPlaceholder: "Спытайце ІІ-асістэнта…",
    settingsTitle: "Налады асістэнта",
    voiceTitle: "Голас асістэнта",
    previewBtn: "Праслухаць",
    testModeTitle: "Рэжым тэставання",
    memoryBtn: "Бяспечная памяць асістэнта",
    auditBtn: "Часопіс аўдыту",
    langTitle: "Мова інтэрфейсу",
    attachTitle: "Загрузіць фота або PDF рахунку (OCR)",
  },
  en: {
    loginTitle: "SberBusiness · Rakhunak",
    loginSub: "Demo sign-in for business banking & AI assistant",
    loginClient: "Company",
    loginKey: "Demo access key",
    loginBtn: "Enter Demo Bank",
    organization: "Company",
    checkingAccount: "Checking account",
    totalAvailable: "Total available balance:",
    cards: "Cards",
    requisites: "Details",
    statement: "Statement",
    limits: "Limits",
    toSign: "To sign",
    newDocs: "New",
    correspondence: "AI Chat",
    aiChat: "Assistant",
    operations: "Account operations",
    allAccounts: "All accounts",
    filterAll: "All",
    filterIn: "Inflows",
    filterOut: "Outflows",
    navHome: "Home",
    navDocs: "Docs",
    navPayments: "Payments",
    navProducts: "Products",
    navInfo: "Info",
    assistantTitle: "AI Assistant",
    online: "Online",
    listening: "Listening…",
    welcomeTitle: "How can I help?",
    inputPlaceholder: "Ask the AI assistant…",
    settingsTitle: "Assistant Settings",
    voiceTitle: "Assistant Voice",
    previewBtn: "Preview",
    testModeTitle: "Fault Simulation",
    memoryBtn: "Safe Assistant Memory",
    auditBtn: "Audit Log",
    langTitle: "Interface Language",
    attachTitle: "Upload invoice photo or PDF (OCR)",
  },
  zh: {
    loginTitle: "SberBusiness · 企业账户",
    loginSub: "企业银行与 AI 助手演示登录",
    loginClient: "企业名称",
    loginKey: "演示访问密钥",
    loginBtn: "进入演示银行",
    organization: "企业",
    checkingAccount: "结算账户",
    totalAvailable: "账户可用总额：",
    cards: "银行卡",
    requisites: "账户信息",
    statement: "对账单",
    limits: "限额",
    toSign: "待签署",
    newDocs: "新单据",
    correspondence: "AI 对话",
    aiChat: "智能助手",
    operations: "账户交易记录",
    allAccounts: "全部账户",
    filterAll: "全部",
    filterIn: "收入",
    filterOut: "支出",
    navHome: "首页",
    navDocs: "单据",
    navPayments: "付款",
    navProducts: "产品",
    navInfo: "信息",
    assistantTitle: "AI 财务助手",
    online: "在线",
    listening: "正在聆听…",
    welcomeTitle: "有什么可以帮您？",
    inputPlaceholder: "向 AI 助手提问…",
    settingsTitle: "助手设置",
    voiceTitle: "语音播报音色",
    previewBtn: "试听",
    testModeTitle: "故障模拟测试",
    memoryBtn: "安全记忆管理",
    auditBtn: "审计日志",
    langTitle: "界面语言",
    attachTitle: "上传发票图片或 PDF（OCR）",
  },
};

export function t(lang: UiLang): UiCopy {
  return DICT[lang] ?? DICT.ru;
}

const dict = {
  ru: {
    agentFab: "ИИ агент",
    langLabel: "Язык",
    auditTitle: "Журнал аудита",
    agentRail: "Ход агента",
  },
  be: {
    agentFab: "ІІ агент",
    langLabel: "Мова",
    auditTitle: "Журнал аўдыту",
    agentRail: "Ход агента",
  },
  en: {
    agentFab: "AI agent",
    langLabel: "Language",
    auditTitle: "Audit log",
    agentRail: "Agent steps",
  },
  zh: {
    agentFab: "AI 助手",
    langLabel: "语言",
    auditTitle: "审计日志",
    agentRail: "执行步骤",
  },
} as const;

export type UiMessageKey = keyof typeof dict.ru;

export function getUiLocale(): UiLocale {
  return readUiLang();
}

export function setUiLocale(locale: UiLocale) {
  saveUiLang(locale);
  document.documentElement.lang = locale;
}

export function ut(key: UiMessageKey, locale: UiLocale = getUiLocale()): string {
  return dict[locale]?.[key] ?? dict.ru[key];
}
