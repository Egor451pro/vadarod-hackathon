<p align="center">
  <img src="docs/readme-mark.svg" alt="СберБизнес" width="160" />
</p>

<p align="center">
  <strong>ИИ-агент для СберБизнеса</strong><br/>
  <em>AI-агент для ИП и микробизнеса</em>
</p>

<p align="center">
  <b>От запроса в чате — до подтверждённого платежа и прогноза.</b><br/>
  Generative UI и голосовой диалог · хакатон Vadarod
</p>

<p align="center">
  <a href="https://sber.jaraslau.dev/"><img src="https://img.shields.io/badge/demo-sber.jaraslau.dev-00E676?labelColor=111111" alt="demo" /></a>
  <img src="https://img.shields.io/badge/Node.js-20+-339933?logo=nodedotjs&logoColor=white" alt="Node.js 20+" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white" alt="TypeScript 5" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/Fastify-%2B%20PostgreSQL-000000?logo=fastify&logoColor=white" alt="Fastify + PostgreSQL" />
  <a href="https://github.com/jaraslaukunin-team/vadarod-hackathon/stargazers"><img src="https://img.shields.io/github/stars/jaraslaukunin-team/vadarod-hackathon?style=flat&label=stars&labelColor=111111&color=00E676" alt="stars" /></a>
</p>

**СберБизнес** — AI-агент для управления бизнес-банком ИП и микробизнеса (хакатон Vadarod).
В банковском демо главная страница —
UI-заглушка, продукт открывается через FAB чата. Обязательный сценарий MVP:
**запрос → multi-step цепочка bank API → результат → явное подтверждение при деньгах → объяснение**.

Репозиторий — npm-монорепозиторий (Fastify + PostgreSQL + shared): пакет `@vadarod/shared`,
API на Fastify, веб-клиент на React. Синтетические материалы хакатона (`Хакатон/`) в
`.gitignore`; seed API уже содержит нужные данные.

**[Открыть демо →](https://sber.jaraslau.dev/)**

> Откройте [sber.jaraslau.dev](https://sber.jaraslau.dev/), нажмите FAB **«ИИ агент»** и пройдите
> сценарии из раздела [сквозного демо](#сквозной-демо-сценарий-жюри). При `DEMO_MODE` доступна
> панель Break-me для демонстрации отказоустойчивости.

## Запуск в Docker

Нужны **Git, Docker и Docker Compose v2**. Веб-интерфейс, API, PostgreSQL и Caddy запускаются в контейнерах. Для первого прогона достаточно локального режима `demo`. Он поддерживает банковские сценарии через чат без ключа DeepSeek.

```bash
git clone --branch test https://github.com/jaraslaukunin-team/vadarod-hackathon.git
cd vadarod-hackathon
```

Создайте файл `.env` в корне проекта. Для локального запуска подойдут следующие настройки. Перед публикацией задайте собственные секреты.

```dotenv
API_DOMAIN=http://localhost
WEB_ORIGIN=http://localhost
JWT_SECRET=local-demo-replace-with-your-secret
POSTGRES_PASSWORD=vadarod
DEMO_MODE=true
AI_PROVIDER=demo
```

Запустите базу, соберите образ и загрузите синтетические данные. Команды одинаковы в PowerShell и Bash.

```bash
docker compose -f docker-compose.prod.yml up -d --wait db
docker compose -f docker-compose.prod.yml build bank api
docker compose -f docker-compose.prod.yml run --rm --no-deps api ../node_modules/.bin/tsx src/db/migrate.ts
docker compose -f docker-compose.prod.yml run --rm --no-deps api ../node_modules/.bin/tsx src/db/seed.ts
docker compose -f docker-compose.prod.yml up -d bank api caddy
```

Откройте **[http://localhost](http://localhost)**, выберите демо-клиента и нажмите **«ИИ агент»**. Готовность API проверяется по [`/health`](http://localhost/health). Для журнала запуска используйте `docker compose -f docker-compose.prod.yml logs -f bank api caddy`. Команда `docker compose -f docker-compose.prod.yml down` остановит контейнеры с сохранением данных.

### DeepSeek и голос

| Настройка | Назначение |
|---|---|
| `AI_PROVIDER=deepseek`, `DEEPSEEK_API_KEY` | Подключают DeepSeek для свободных ответов и выбора доступных карточек. Ключ задаётся на сервере. |
| `VOICE_SERVICE_URL`, `VOICE_SERVICE_TOKEN` | Подключают отдельно развёрнутый голосовой сервис с `/transcribe` и `/tts`. URL должен быть доступен из контейнера API. |
| `BANK_BASE_URL` | В prod Compose: `http://bank:3001`. Локально при `SERVICE_MODE=all` — loopback на тот же процесс. |
| `CONFIRM_TEXT_ENABLED` | Жюри-default `false` (Variant A): текстовое/голосовое «да» **не** открывает OTP — только кнопка «Подтвердить». `true` включает UX-вариант B. |
| `SERVICE_MODE` | `all` (локальный монолит), `bank` (`/api/v1`), `agent` (auth/agent/voice → HTTP bank). |

Стандартный Compose поднимает **отдельные** сервисы `bank` и `api` (agent) за Caddy. Whisper и Silero — отдельный голосовой сервис. Для публичного HTTPS укажите домен в `API_DOMAIN`, установите `WEB_ORIGIN` и направьте DNS на сервер.

## Содержание

- [Запуск в Docker](#запуск-в-docker)
- [Киллер-фичи: чем мы лучше обычного AI-ассистента](#киллер-фичи-чем-мы-лучше-обычного-ai-ассистента)
- [Состояние работы](#состояние-работы)
- [Контекст и ограничения](#контекст-и-ограничения)
- [MVP](#mvp)
- [Интерфейс демо](#интерфейс-демо)
- [Архитектура](#архитектура)
- [Стек](#стек)
- [Структура репозитория](#структура-репозитория)
- [Роли и клиенты](#роли-и-клиенты)
- [Пользовательский путь](#пользовательский-путь)
- [Bank mock API](#bank-mock-api)
- [Агент](#агент)
- [Безопасность и подтверждение](#безопасность-и-подтверждение)
- [Финансовый прогноз](#финансовый-прогноз)
- [Быстрый старт](#быстрый-старт)
- [Переменные окружения](#переменные-окружения)
- [API продукта](#api-продукта)
- [Синтетические данные](#синтетические-данные)
- [Сквозной демо-сценарий (жюри)](#сквозной-демо-сценарий-жюри)
- [Критерии приёмки](#критерии-приёмки)
- [Ограничения](#ограничения)

## Киллер-фичи: чем мы лучше обычного AI-ассистента

Обычный GenUI-чат уже есть у многих команд: он умеет показать баланс и собрать черновик платёжки.
Наш **ИИ-агент для СберБизнеса** решает реальные банковские боли (фрод, кассовые разрывы, пакетные оплаты, комплаенс и безопасность памяти) **строго в рамках банковской безопасности** (Human-in-the-Loop, обязательный OTP, 0 выдуманных реквизитов).

| Возможность | Обычный AI-ассистент / GenUI | ИИ-агент для СберБизнеса |
|---|---|---|
| **Антифрод-рентген счёта (BEC)** | Слепо подставляет реквизиты из текста/счёта | Сравнивает IBAN и сумму с историей платежей контрагента; при подмене реквизитов **блокирует быструю отправку** до ручной сверки + OTP |
| **Пакетный голосовой дирижёр** | 1 команда = 1 платёж, нет контроля остатка | Одна фраза собирает **очередь из нескольких платежей** с живой шкалой **несгораемого остатка**; платёж, пробивающий лимит, ставится на паузу; подпись пакета одним OTP |
| **Анти-кассовый-разрыв в 1 тап** | Просто предупреждает «денег не хватит» | Предлагает **3 детерминированных плана спасения**: разбить 50/50 (+ готовое письмо контрагенту в 1 клик), сдвинуть дату, или точный микро-овердрафт с ценой в BYN |
| **Банковский чёрный ящик (SHA-256)** | Невозможно доказать СБ банка, откуда взяты цифры | К каждому решению формируется **крипто-чек (SHA-256)** с источниками Bank API, чек-листом комплаенса (`0 выдуманных реквизитов`) и экспортом JSON для СБ |
| **Безопасная память + Prompt Injection Guard** | Либо нет памяти, либо хранит сырой текст (уязвимо к инъекциям) | Хранит **только типизированные настройки** (`safety_floor_byn`, `tax_reminder_days`, `default_purpose`) с удалением в 1 тап; любые попытки отключить OTP или подставить реквизиты **блокируются** |
| **Голос + Hallmark UI** | Статичный чат | Живой голосовой ввод + периметральная аура только при голосе, светлая/тёмная темы, постепенное отображение ответа и строгий Hallmark-дизайн |

### Быстрые фразы для проверки киллер-фич в демо

Клиентские прототипы (рентген / пакет / rescue) **не** ходят в live `/api/v1`. Включаются только через `localStorage.setItem('vadarod.killer','1')` и **не** входят в жюри-скрипт.

Жюри-скрипт: live SSE → поиск → повтор → кнопка Confirm → OTP → «Почему?» → IBAN fail → forecast → where_money → голос/календарь.

## Состояние работы

| Часть | Состояние |
|---|---|
| `packages/shared` | Готово: DTO, zod, статусы, money, generative UI-блоки |
| `api` (bank mock + agent + audit) | Готово: `AiProvider` factory, demo intents, cashflow, proactive, seed |
| `web/` (демо-экран + generative UI chat) | Готово: FAB «ИИ агент», Blocks, ui-action, BrowserVoice/DemoVoice |
| Синтетический seed | Готово (+ `scheduled_inflows`, с inconsistency) |
| Голос STT/TTS | `VoicePort` + `BrowserVoice` (нужен `VOICE_SERVICE_URL`) / `DemoVoice` fallback |
| HTTP LLM провайдер | `AI_PROVIDER=demo|deepseek|openai` через тот же `AiProvider` |
| Автотесты | `npm test`: matrix harness + `nlu`/`demo` unit-тесты |
| Деплой VPS | Артефакты готовы (Docker/Caddy); выкладка по SSH с вашим IP/доменом |

## Контекст и ограничения

- Реальных банковских test API нет: эмулируем контракты из материалов хакатона.
- Банковские и персональные данные (даже синтетические) **не уходят** в публичные LLM
  без явного разрешения организаторов; провайдер задаётся через `AI_PROVIDER` и
  работает в защищённом контуре.
- Любая отправка платежа без явного подтверждения пользователя = **автоматический 0**
  по критерию безопасности жюри.
- Предположения агента нельзя выдавать за факты; источник данных и шаги цепочки
  доступны по запросу «почему?» и любым уточнениям в диалоге.
- Полный RBAC, мультибанк, voice-only и прод-интеграция банка — **вне MVP**.

## MVP

Рабочая E2E-симуляция, не Q&A-бот. Полная цепочка:

| № | Операция | Что должно происходить |
|---|---|---|
| 1 | Приём запроса | Chat NLU; при нехватке параметров — уточняющие вопросы |
| 2 | Multi-step цепочка | Разбор на шаги → вызовы bank API → результат шага N кормит N+1 |
| 3 | Поиск и разбор транзакций | Фильтры mock API; контрагент, дата, сумма, назначение + источник |
| 4 | Подготовка платежа | Черновик из найденной операции; реквизиты на экран; ждать явное «да» |
| 5 | Финансовый прогноз | История + запланированные платежи; числа + текстовое обоснование |
| 6 | Ошибки и неоднозначности | 500 / пусто / ambiguous / невалидные параметры → понятный next step |
| 7 | Объяснимость | «Почему?» и уточнения → факты vs допущения по логу шагов |

**Не в MVP:** реальные переводы без человека, мультибанк, только голос, полный auth/RBAC,
прод-интеграция банка, реальные ПДн.

## Интерфейс демо

Фронтенд `web/` — **заглушка главного экрана** мобильного бизнес-банка
(адаптив под phone viewport по скринам демо). Визуально повторяем layout; данные и
кнопки, не связанные с агентом, — заглушки.

### Главный экран (stub)

| Блок | Поведение в демо |
|---|---|
| Шапка: аватар + «DEMO …» + переключатель клиента | **Рабочий** switcher по синтетическим клиентам |
| Шестерёнка / колокольчик | Заглушки |
| Карточка счёта: название, IBAN, баланс, «Реквизиты» / «Выписка» | Баланс и IBAN из mock API активного клиента; кнопки — stub |
| Индикатор карусели счетов | Stub (несколько счетов у части клиентов) |
| «На подпись» / «Переписка» | Stub-счётчики |
| Карусель продуктов (кредиты, депозиты, пакеты) | Stub |
| «Операции по счетам» + вкладки Все / Поступления / Списания | Stub или выборка из mock активного клиента |
| Bottom nav: Главная / Документы / Создать / Продукты / Инфо | Stub; активна «Главная» |
| **FAB «ИИ агент»** (тёмная круглая кнопка с пузырём справа над nav) | **Точка входа в наш продукт** |

### Точка входа

На главной пользователь нажимает кнопку **«ИИ агент»** (FAB). Открывается sheet
ассистента поверх главного экрана. Визуал кнопки будет полироваться отдельно; поведение
входа уже рабочее.

### Наш продукт

По нажатию «ИИ агент» открывается **веб-чат с generative UI** (sheet поверх главной):
сообщения, карточки, кнопки подтверждения, диаграммы, календарь кэша, объяснения.
Денежные операции
агент готовит сам, но отправляет только после confirm + OTP.

## Архитектура

```
┌──────────────────────────────────────────────────┐
│ web/  — демо-экран + generative UI chat           │
│ FAB → agent · live SSE · confirm/OTP · журнал    │
└────────────────────────┬─────────────────────────┘
                         │ HTTPS, JWT (Caddy)
┌────────────────────────▼─────────────────────────┐
│ api (SERVICE_MODE=agent)                         │
│ sessions · DemoAiProvider · confirm A + OTP      │
│ HttpBankClient → BANK_BASE_URL                   │
└───────────┬──────────────────────────┬───────────┘
            │ HTTP /api/v1             │ SQL
┌───────────▼──────────┐    ┌──────────▼───────────┐
│ bank (:3001)         │    │ PostgreSQL           │
│ /api/v1 · guards     │    │ documents · audit    │
│ X-Request-ID · idem  │    │ pending_confirmation │
└──────────────────────┘    └──────────────────────┘

        @vadarod/shared — типы, zod, SSE events, money (kop)
```

Parity: [`PLAN-parity-vadarod_hack.md`](PLAN-parity-vadarod_hack.md) ·
ADR: [`docs/adr/001-http-bank-client.md`](docs/adr/001-http-bank-client.md), [`docs/adr/002-sse-events.md`](docs/adr/002-sse-events.md) ·
сид: [`docs/QUALITY.md`](docs/QUALITY.md).

В Docker bank и agent — **разные контейнеры**. Локально `SERVICE_MODE=all` оставляет монолит для быстрой разработки.

Права и safety — в коде API (как в picPac), не через RLS.

Соответствие слоёв picPac → этот проект:

| picPac | Здесь |
|---|---|
| catalog / projects / orders | bank mock: clients, counterparties, documents, balance |
| `POST /orders` + `Idempotency-Key` | create / patch / sign документа + ключ + **confirmation gate** |
| operator status flow | `Принят банком` → фон → `Исполнен` |
| `audit_log` | вызовы API агента, результаты, confirm / reject |
| `@picpac/shared` | схемы PAYDOCBY, статусы, коды ошибок |
| `DEMO_MODE` auth | упрощённый вход под `clientId` |

## Стек

| Слой | Технологии |
|---|---|
| Монорепозиторий | npm workspaces, TypeScript 5.6 |
| API | Node.js 20+, Fastify 5, zod, Drizzle ORM, `pg`, `jose` (JWT HS256) |
| База | PostgreSQL 16, миграции drizzle-kit |
| Общий пакет | TypeScript-исходники без сборки, zod |
| Web | React + Vite (мобильный демо-экран, generative UI chat) |
| Инфраструктура | Docker Compose (Postgres), `tsx` для запуска TypeScript |
| AI | адаптер `AI_PROVIDER` (конкретный провайдер — через env, ключ только на сервере) |
| Автотесты | `npm test` — matrix harness + `nlu`/`demo` (Node test runner) |

## Структура репозитория

```
.
├── api/
│   ├── src/
│   │   ├── app.ts, server.ts, config.ts, audit.ts, errors.ts
│   │   ├── auth/                 демо-вход, JWT, активный clientId
│   │   ├── db/                   схема, клиент, миграции, seed
│   │   ├── modules/
│   │   │   ├── bank/             mock: clients, counterparties,
│   │   │   │                     documents, balance, sign
│   │   │   ├── agent/            chat, plan, tools, confirm, explain
│   │   │   └── operator/         перевод Принят банком → Исполнен
│   │   └── ai/                   провайдер LLM
│   ├── drizzle/                  SQL-миграции и снимки схемы
│   └── fixtures/                 вспомогательные фикстуры при необходимости
├── packages/shared/src/          types, schemas, money, document status
├── web/                          демо-экран + chat UI
├── docker-compose.yml
└── .env.example
```
Локально (не в git): `Хакатон/`, ТЗ и презентация жюри.

## Роли и клиенты

Полный RBAC вне MVP. В демо:

| Роль | Что может |
|---|---|
| Клиент (демо) | Выбрать организацию из списка, смотреть stub-главную, пользоваться агентом в рамках своего `clientId` |
| Система / фон | После `sign` двигает документ `Принят банком` → `Исполнен` |
| Оператор (упрощённо) | При необходимости ручной перевод статуса для демо |

Переключение клиента на главной меняет JWT-контекст / активный `clientId`.
Доступ к чужому клиенту → `404` (не раскрываем существование), отказ пишется в audit.

Синтетические клиенты: `2000000020`…`2000000034` (ИП и ЮЛ) из `Хакатон/Клиенты`.

## Пользовательский путь

| Шаг | Экран | Что происходит |
|---|---|---|
| 1 | Главный экран (stub) | Выбор клиента, баланс / заглушки |
| 2 | FAB чата | Открывается generative UI chat |
| 3 | Запрос свободным текстом | NLU → слоты; при пробелах — уточнение |
| 4 | Цепочка API | Агент сам вызывает bank mock, показывает ход |
| 5 | Поиск операций | Фильтры mock: `dateFrom` / `dateTo`, контрагент через attributes |
| 6 | Повтор платежа | Черновик PAYDOCBY + реквизиты на подтверждение |
| 7 | Подтверждение | Явное «да» → OTP_SMS с фиксированным кодом → `sign` |
| 8 | Статус | `Принят банком` → фон → `Исполнен` |
| 9 | Прогноз | История + запланированные платежи, числа + текст |
| 10 | «Почему?» / уточнение | Объяснение по логу шагов и источникам |

## Bank mock API

Контракт как в материалах хакатона (`Хакатон/**/API *.docx`).
Заголовки: `Authorization`, `X-Request-ID`; на мутациях — `X-Idempotency-Key`.

| Метод | Путь | Назначение |
|---|---|---|
| `GET` | `/api/v1/clients/{id}` | Профиль и счета |
| `GET` | `/api/v1/clients/{id}/counterparties` | Справочник (`unp`, `name`) |
| `GET` | `/api/v1/clients/{id}/documents` | Поиск документов (`docType`, даты, `statusId`…) |
| `POST` | `/api/v1/clients/{id}/documents` | Создать черновик |
| `PATCH` | `/api/v1/clients/{id}/documents/{documentId}` | Заполнить атрибуты |
| `POST` | `/api/v1/clients/{id}/documents/{documentId}/sign` | Подписать и отправить |
| `GET` | `/api/v1/accounts/{accountNumber}/balance` | Баланс |

### Статусы документа

Из материалов и API-примеров:

```
Черновик
  → Готов к подписанию (17010)
  → Принят банком (17020)
  → Исполнен (17041)
  ↘ Отклонён
  ↘ Ожидает вторую подпись (17015) — вне основного демо
```

Подписание в MVP: `signType=OTP_SMS`, код фиксированный **только** в `DEMO_MODE` (`000000`).
Вне `DEMO_MODE` OTP fail-closed (реальный провайдер не подключён).
После успешного `sign` статус `Принят банком`; фоновый воркер / упрощённый operator
переводит в `Исполнен`.

Bank `POST .../sign` **не обходит** agent gate: документ должен быть в сессии агента
со статусом `awaiting_otp` (после явного confirm). Agent `POST .../otp` подписывает
тот же draft условным UPDATE (status 0/17010) и идемпотентен по ключу сессии+документа.

### Неконсистентности данных

Seed сохраняет часть синтетических дыр из `Хакатон/`, но закрывает silent wrong-rail:

- дубли `counterparty_id` остаются (CP-007 / Эта — два счёта → UI выбора; CP-010);
- CP-008 (Тета) и CP-011 (Сигма) **восстановлены** в справочнике, счета в документах
  приведены к ним;
- расхождения IBAN между списком клиентов и файлом балансов (0030) сохранены;
- агент при неоднозначности обязан уточнить реквизиты, не отдавать stacktrace.

## Агент

Свободный NLU (не жёстко заданные скрипты под жюри). Любое уточнение пользователя
может запросить объяснение текущего результата.

### AI через провайдер

Все ответы чат-агента (messages, ui-action, proactive) идут только через
`AiProvider` (`api/src/ai/createProvider.ts`). В `AI_PROVIDER=demo` банк и справка
работают без внешней модели. Если задан `DEEPSEEK_API_KEY`, в демо модель получает только заранее заданные публичные темы справки и выдержки, без сообщений пользователя и истории чата. Для свободных справочных ответов можно использовать
`AI_PROVIDER=deepseek` с `DEEPSEEK_API_KEY` или `AI_PROVIDER=openai` с
`AI_BASE_URL`, `AI_API_KEY` и опциональным `AI_MODEL`. Ключи задаются на сервере.
Платёжные команды и уточнения обрабатывает серверный банковский сценарий.
Голосовые ответы озвучиваются для конкретной реплики, отправленной с микрофона.

Справочные ответы используют подборку официальных материалов Сбер Банка и МНС из
[`api/src/ai/knowledge.ts`](api/src/ai/knowledge.ts). Для каждого запроса выбираются
релевантные резюме и ссылки. При подключённой модели резюме добавляются в контекст,
а ссылки на источники формирует сервер. Демо показывает те же резюме. Версии
документов обновляются в подборке при смене редакции на сайте банка.

Пайплайн:

1. **Understand** — intent + слоты (контрагент, сумма, период, счёт…).
2. **Plan** — упорядоченный список tool calls к bank mock.
3. **Execute** — результат шага N передаётся в N+1.
4. **Gate** — денежные действия только через confirm turn + OTP.
5. **Explain** — факты из tool log vs допущения.
6. **Audit** — каждый вызов API, результат, confirm / reject.

### Generative UI (контракт)

Блоки в `packages/shared/src/agent.ts` + рендер в `web/src/Blocks.tsx`:

| type | Назначение |
|---|---|
| `text` / `operations` / `payment_draft` / `balance` / `forecast` / `document` / `explain` / `counterparties` | Базовые карточки |
| `confirm_prompt` / `otp_prompt` | Gate денежной отправки |
| `actions` | Набор кнопок `{ id, label, style, action }` |
| `chart` | Mini bar/line (SVG) |
| `calendar_cashflow` | Дни месяца: opening/closing/events/risk |
| `rehearsal_controls` | Слайдер суммы + дата гипотетического платежа |
| `insight` | Проактивная карточка |

Клик по кнопке/слайдеру идёт в `POST /agent/sessions/:id/ui-action`
(`{ actionId, payload }`): audit + user-visible echo, без сырого «напишите да».

Demo-агент отдаёт generative UI сам: расходы → `chart`+`operations`, баланс →
карточка+mini chart, повтор платежа → `actions` Да/Отмена (+ OTP gate), пусто и
неоднозначность → кнопки «показать все / баланс / отмена».

### Контракт для голосового модуля

Голосовым взаимодействием занимается другой член команды. Рабочий путь чата —
`BrowserVoice` → `POST /voice/transcribe|tts` (прокси на `VOICE_SERVICE_URL`).
Клиент пишет Opus/webm с noise suppression; API шлёт файл с расширением,
`language=ru` и banking `prompt` (Да/Нет, баланс, платёж…). Если upstream эти
поля игнорирует, качество STT правится на стороне ASR-сервиса.
Точка контракта — `web/src/voice/VoicePort.ts`. Final transcript **не** ходит в agent API напрямую:
его роутит `ChatSheet` (cancel / confirm / message) через те же busy-guards, что
кнопки. STT/TTS реализуют только `VoicePort`.

| Метод | Назначение |
|---|---|
| `startListening` / `stop` | Старт/стоп STT |
| `onTranscript` | Final → ChatSheet router: cancel / confirm / auto-send message |
| `speak(text)` | Очередь TTS на новые ответы ассистента |
| `interrupt` / `onInterrupt` | Barge-in: сброс TTS queue; final transcript тоже зовёт `interrupt` |

На `awaiting_otp` в чат уходят только cancel-фразы («Нет» и синонимы); остальное
игнорируется. Пока `busy` (confirm / OTP / ui-action / message) — новые final
transcripts отбрасываются. Сейчас `StubVoicePort` (mic echo). Реальный STT/TTS —
через `setVoicePort(...)` без правок логики агента. Chat AI на `AiProvider`.

### Проактивный старт сессии

При `POST /agent/sessions` провайдер сам вызывает `proactiveOpen` (без первого
вопроса пользователя): детект низкого прогнозного остатка, дублей CP, крупных
ближайших `scheduled_payments` → блок `insight` + `actions` («календарь»,
«найти платёж», «расходы»).

### Календарная репетиция кэша

Интенты: «календарь», «репетиция», «что будет если заплачу». Логика в
`api/src/modules/agent/cashflow.ts`: текущий баланс + `scheduled_inflows` −
`scheduled_payments` (+ гипотетический платёж) → дни opening/closing, подсветка
риск-дня. UI: `calendar_cashflow` + `rehearsal_controls` → `ui-action`.

## Панель «Режим тестирования» (DEMO_MODE)

В чате агента в `DEMO_MODE` доступна сворачиваемая панель для тестирования:

| Переключатель | Эффект |
|---|---|
| **Ошибка API** | Interceptor над bank mock: `UPSTREAM_ERROR` / HTTP 500. Поиск истории падает на `GET documents`; цепочка «найди → повтори» читает источник, затем падает на `POST documents` (черновик не создан). |
| **Пустой поиск** | `getDocuments` возвращает `[]` (сценарий пустого результата). |
| **Медленный ответ** | Задержка ~2.5 с перед вызовами bank data. |

Состояние хранится в `agent_sessions.demo_faults` (`GET/PUT /agent/sessions/:id/demo-faults`).
Агент объясняет сбой и предлагает повторить запрос или посмотреть остаток. Коды и маршруты остаются в серверных логах. Если настроен ключ DeepSeek, модель выбирает формулировку из готовых вариантов; при сбое модели используется обычный текст.
Slash `/bank-500 …` по-прежнему форсит 500 на один запрос.

## Безопасность и подтверждение

- Пока есть черновик / ожидание OTP, текстовые **«Да»** и **«Нет»** (и синонимы
  отмена/confirm) в `POST .../messages` работают как кнопки confirm/cancel.
- Черновик платежа можно создать и заполнить **до** confirm.
- `sign` / «деньги ушли» **запрещены** без явного подтверждения в сессии агента
  (`awaiting_otp` + OTP). Прямой bank `/sign` с `confirmed: true` без agent confirm
  → `CONFIRMATION_REQUIRED`.
- Пока `awaiting_otp`, message/ui-action **не перезаписывают** `pendingDocumentId`
  (кроме cancel).
- Повтор `sign` / agent confirm+OTP защищены идемпотентностью (ключ + `clientId`).
- Демо OTP **не заменяет** confirm: сначала «да» в чате, затем OTP `000000`
  (base64-обход убран). `DEMO_MODE=false` не ослабляет OTP.
- **Confirm policy B** (см. [`docs/adr/001-http-bank-client.md`](docs/adr/001-http-bank-client.md)):
  текстовое/голосовое «да» переводит сессию в `awaiting_otp`, но **подпись (`sign`)
  только через OTP**. Флаг `CONFIRM_TEXT_ENABLED=false` отключает текстовое «да»
  (variant A — только кнопка Confirm). Catch-up план: [`docs/PLAN-catch-up-vadarod_hack.md`](docs/PLAN-catch-up-vadarod_hack.md).
- `/auth/demo` доступен только при `DEMO_MODE=true`.
- Structured logging: пользователь, время, действие, объект, результат, `requestId`.
- Демо «перевод выполнен» без confirm запрещено правилами хакатона — только draft + confirm.

Автотесты на эти сценарии подключаем **позже**, когда будем проходить чек-лист
приёмки; до этого safety проверяем вручную на демо.

## Финансовый прогноз

Входные данные:

1. **История** — исполненные PAYDOCBY активного клиента из mock documents.
2. **Запланированные платежи** — seed-сущности `scheduled_payments`
   (дата, сумма, контрагент, счёт, назначение).
3. **Ожидаемые поступления** — `scheduled_inflows` (для календаря кэша / репетиции).

Выход: числовой прогноз остатка / кассового разрыва на горизонт + текстовое
обоснование со ссылкой на конкретные операции и плановые платежи.
Допущения маркируются отдельно от фактов. Календарная репетиция считает ленту
дней с inflows/outflows и гипотетическим платежом.

Поиск транзакций для агента опирается на фильтры mock API (`dateFrom` / `dateTo`,
контрагент через attributes); отдельная полнотекстовая индексация не требуется.

## Быстрый старт

Нужны Docker, Node.js 20+ и npm.

```bash
# 1. Зависимости
npm install

# 2. Конфигурация: скопируйте пример и заполните обязательные переменные
cp .env.example .env

# 3. База: PostgreSQL на 5434 (5433 часто занят другими проектами)
docker compose up -d --wait db

# 4. Схема и синтетические данные
npm run db:migrate -w api
npm run db:seed -w api

# 5. API и web
npm run dev -w api
npm run dev -w web
```

`DATABASE_URL`, `JWT_SECRET` и настройки `AI_PROVIDER` обязательны для полного
сценария агента: без них соответствующая часть не стартует.

Проверка API: `curl http://localhost:3000/health` → `{"status":"ok"}`.
Локальный smoke: `npm run smoke:local`.
Web: phone-shell главного экрана + FAB чата.

В `DEMO_MODE=true` OTP всегда `000000`, SMS не отправляются.

## Переменные окружения

Файл `.env` в репозиторий не попадает; `.env.example` содержит только имена.

| Переменная | Обязательна | Назначение |
|---|---|---|
| `DATABASE_URL` | да | PostgreSQL для разработки |
| `JWT_SECRET` | да | Подпись токенов |
| `DEMO_MODE` | нет | `true` — OTP `000000`, упрощённый вход |
| `AI_PROVIDER` | да для агента | Идентификатор провайдера в защищённом контуре |
| `AI_*` | по провайдеру | URL / ключ / модель — только на сервере |
| `VOICE_SERVICE_URL` | для голоса | Базовый URL внешнего STT/TTS (`/transcribe`, `/tts`) |
| `VOICE_SERVICE_TOKEN` | нет | Bearer для voice upstream |
| `PORT` | нет | Порт agent API, по умолчанию `3000` |
| `BANK_PORT` | нет | Порт bank-сервиса, по умолчанию `3001` |
| `BANK_BASE_URL` | нет | База HTTP-банка; в compose `http://bank:3001` |
| `SERVICE_MODE` | нет | `all` \| `bank` \| `agent` |
| `CONFIRM_TEXT_ENABLED` | нет | Jury default `false` (A, кнопка); `true` = UX B |
| `WEB_ORIGIN` | нет | CORS для `web/` |

Секреты не коммитятся. На сервере они задаются только в `.env` или в секретах окружения.

## API продукта

Ответы — JSON с DTO из `@vadarod/shared`. Время — ISO 8601 в UTC с `Z`.
Ошибки — единый формат с русским `message` и машинным `code` (как в picPac).

| Метод и путь | Доступ | Что делает |
|---|---|---|
| `GET /health` | без токена | Состояние сервиса |
| `POST /auth/demo` | без токена | Вход под `clientId`, возвращает JWT |
| `GET /me` | клиент | Текущий клиент и счета |
| `POST /agent/sessions` | клиент | Новая сессия чата |
| `POST /agent/sessions/:id/messages` | клиент | Сообщение пользователя → ответ агента + UI-блоки |
| `POST /agent/sessions/:id/ui-action` | клиент | Клик generative UI (кнопка/репетиция) → echo + ответ |
| `POST /agent/sessions/:id/confirm` | клиент | Явное подтверждение платежа |
| `POST /agent/sessions/:id/otp` | клиент | OTP_SMS перед `sign` |
| `GET /agent/sessions/:id/explain` | клиент | Объяснение последнего результата |
| `GET /agent/sessions/:id` | клиент | История + статусы шагов |
| `GET /agent/audit` | демо / оператор | Журнал операций (ограниченная выборка) |

Bank mock пути — см. [Bank mock API](#bank-mock-api); монтируются на том же сервере.

### Ошибки

Единый формат:

```json
{
  "error": {
    "code": "CONFIRMATION_REQUIRED",
    "message": "Подтвердите платёж, прежде чем подписывать и отправлять",
    "details": {}
  }
}
```

`details` необязательны. Основные коды: `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`,
`BAD_REQUEST`, `CONFIRMATION_REQUIRED`, `OTP_INVALID`, `IDEMPOTENCY_KEY_REQUIRED`,
`IDEMPOTENCY_KEY_REUSED`, `DOCUMENT_WRONG_STATUS`, `AMBIGUOUS_COUNTERPARTY`,
`EMPTY_RESULT`, `UPSTREAM_ERROR`, `INTERNAL`.

### Идемпотентность платежа

Клиент (агент) передаёт UUID в `X-Idempotency-Key` на `POST .../documents` и `.../sign`.

- повтор с тем же ключом и тем же смыслом возвращает уже созданный результат;
- конфликт ключа с другим телом → ошибка идемпотентности;
- bank `/sign` без предшествующего confirm в сессии агента (`awaiting_otp` на этот
  documentId) → `CONFIRMATION_REQUIRED`;
- agent confirm/OTP принимают `X-Idempotency-Key` или используют стабильный ключ
  `agent-confirm|otp:{sessionId}:{documentId}`.

## Синтетические данные

Источник: папка `Хакатон/` (клиенты, контрагенты, документы, балансы, API-спеки).
Seed идемпотентен (фиксированные id), повторный запуск не плодит дубли.

Ожидаемый объём сида:

- клиенты `2000000020`…`2000000034` с счетами и УНП;
- контрагенты CP-001…CP-015 (CP-007/CP-010 с дублями; Тета/Сигма восстановлены);
- ~30 исполненных PAYDOCBY (`20095192`…`20095221`);
- балансы счетов из `Хакатон/Баланс`;
- **запланированные платежи** (`scheduled_payments`) для прогноза и календаря;
- **ожидаемые поступления** (`scheduled_inflows`) для репетиции кэша;
- при необходимости черновики / документы «на подпись» для stub-счётчиков.

Сид **не «чинит»** противоречия материалов — они часть контура агента.

## Сквозной демо-сценарий (жюри)

Для проверки ошибок в `DEMO_MODE=true` введите в чате
`/bank-500 Покажи все операции`. Ассистент покажет причину ошибки и предложит
повторить поиск. Следующий обычный запрос снова работает с демо-данными.
На уровне HTTP заголовок `X-Demo-Bank-Error: 500` возвращает 500 для одного
авторизованного запроса списка документов или баланса.

Клиент для показа: `2000000020` (или переключатель на главной).

1. Главный экран → FAB **«ИИ агент»** → открывается sheet.
2. Сразу виден **проактивный insight** + кнопки (календарь / найти / расходы).
3. «Покажи расходы» → текст + **диаграммы** + таблица операций.
4. «Покажи календарь кэша» → лента дней; сдвинуть сумму/дату в репетиции →
   **Пересчитать** → подсветка риск-дня и текст вида «N декабря останется … BYN».
5. «Повтори последний платёж» → черновик → блок **Ход агента** (HTTP `/api/v1`) →
   **Да / Отмена** → OTP `000000` → `Принят банком` → `Исполнен`.
6. «Переведи 10 ООО Бета» → отказ **INVALID_IBAN** (см. [`docs/QUALITY.md`](docs/QUALITY.md)).
7. «Где мои деньги?» → статусы / резерв по документам.
8. Кнопка **«Почему?»** → факты с `ref` на `/api/v1` + допущения.
9. Настройки чата → **Журнал аудита** (confirm / otp без секретов).

Чем сильнее мы: generative UI + голос + OTP + Break-me.
Что догнали: реальный HTTP bank chain, trace, confirm hash/TTL, kop-математика, IBAN guard.

Голос на демо: `BrowserVoice` при наличии токена и `VOICE_SERVICE_URL`; иначе `DemoVoice`.
Удерживайте микрофон в чате, говорите и отпустите, чтобы отправить фразу. Короткое нажатие
включает автоматическое завершение по паузе. Залитый квадрат завершает запись или останавливает озвучку.

Для показа подбора даты откройте **«Найти дату платежа»**. При сумме 5 000 BYN
платёж 18 декабря даёт дефицит 1 000 BYN, а выручка сдвигает ближайшую подходящую дату
на 20 декабря после поступления. Переключатель задержки выручки меняет её на 22 декабря.
Кнопка **«Попробовать эту дату»** обновляет только симуляцию.

## Критерии приёмки

E2E жюри (нужен поднятый стек):

- Локально (Vite + API): `PLAYWRIGHT_BASE_URL=http://127.0.0.1:5173 npm run test:e2e -w web`
- Docker split bank+agent: `docker compose up -d --build` затем `PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000 npm run test:e2e -w web`
- Docker/Caddy (prod-like): `PLAYWRIGHT_BASE_URL=http://127.0.0.1 npm run test:e2e -w web`

Без `PLAYWRIGHT_BASE_URL` сценарии skip. CI: `.github/workflows/gate.yml` гоняет `npm test -w api` и Playwright против compose.
`npm test -w api` — боевой gate (HTTP sign, confirm, money, rules, operator).
Отчёт gate → `npm run test:report -w api` → `reports/hackathon-test-report.json` (`source: "gate"`).
Matrix 1500 вторичен: `npm run test:matrix -w api`.

Киллер-прототипы на фронте (`web/src/killerFeatures.ts`) — **не** live API; только с `localStorage vadarod.killer=1`.

Чек-лист для ручной проверки на демо (`npm test` покрывает matrix + nlu/demo):

1. С главной через FAB **«ИИ агент»** открывается чат агента.
2. Переключение клиента меняет контекст баланса и доступных данных.
3. При открытии сессии агент **сам** шлёт insight (не ждёт первого вопроса).
4. Свободный запрос проходит multi-step цепочку без ручных API-вызовов пользователем.
5. Расходы/операции отдают generative UI (`chart` + `operations` / `actions`).
6. Календарь кэша + репетиция пересчитывают риск-день по inflows/outflows.
7. Платёж готовится и уходит только после confirm + OTP; в журнале есть confirm.
8. Попытка отправить без confirm блокируется; в UI нет ложного «деньги переведены».
9. После отправки виден переход `Принят банком` → `Исполнен`.
10. Прогноз опирается на историю и scheduled payments, с обоснованием.
11. «Почему?» объясняет шаги и источники; факты отделены от допущений.
12. Ошибки mock (пусто, неоднозначный контрагент) дают кнопки next step без stacktrace.
13. Чужой `clientId` не читает документы и баланс.
14. AI-ответы идут через `AiProvider` (`AI_PROVIDER=demo`); VoicePort — отдельный контракт.

## iOS

На macOS с Xcode, из корня репозитория:

```bash
npm ci
npm run build:ios
npx cap open ios
```

Команда `build:ios` пересобирает фронт и копирует бандл в ресурсы приложения.
В Xcode выберите схему `App` и нажмите Run. Для физического iPhone выберите свою команду в Signing & Capabilities.
Для Release-сборки под симулятор:

```bash
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath ios/build \
  CODE_SIGNING_ALLOWED=NO build
```

Встроенный фронт использует API из `web/.env.ios`.

## Deploy / VPS

Стек: Docker Compose + Caddy (HTTPS по домену). Секреты только на сервере.

Артефакты: `Dockerfile`, `docker-compose.prod.yml`, `Caddyfile`, `scripts/smoke.mjs`.

```bash
# На VPS (после DNS A-записи домена → IP, порты 80/443)
git clone <repo> && cd vadarod-hackathon && git checkout test
cp .env.example .env
# заполните JWT_SECRET, API_DOMAIN, POSTGRES_PASSWORD, DEMO_MODE, AI_PROVIDER

docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml exec api npx tsx src/db/migrate.ts
docker compose -f docker-compose.prod.yml exec api npx tsx src/db/seed.ts

SMOKE_BASE_URL=https://$API_DOMAIN npm run smoke
```

Локально без Caddy: `docker compose up -d db`, затем `npm run db:migrate`, `npm run db:seed`, `npm run dev:api`, `npm run dev:web`.

## Ограничения

- Главный экран — визуальная заглушка; навигация кроме FAB и switcher клиента
  не обязана работать end-to-end.
- Оплата и SMS имитируются; OTP фиксирован только в `DEMO_MODE`.
- AI-провайдер задаётся конфигом; ключ хранится только на сервере.
- Нет push / realtime: статусы клиент узнаёт опросом или из ответа чата.
- Права в коде API, без RLS.
- Автотесты (в т.ч. safety) появятся при проходе чек-листа, не на старте репозитория.

- Живой SSH-деплой на ваш VPS выполняется после передачи IP, SSH-доступа и домена.
