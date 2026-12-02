# План: подтянуть `vadarod-hackathon` до уровня конкурента (`vadarod_hack` / SOL-6.2)

Документ для **другого чата / исполнителя**. Цель: закрыть разрывы, из‑за которых жюри по рубрике ТЗ (цепочка API, безопасность подтверждения, объяснимость, аудит, деньги) может поставить выше конкурента, **не потеряв** сильные стороны этого проекта (Рахунак, generative UI, голос, live demo, OTP, matrix, knowledge).

**Конкурент (эталон по критериям):** `D:\vadarod_hack`, ветка `feat/sol62-business-bank`.  
**Наш репо:** `D:\compare\vadarod-hackathon` (и/или клон на GitHub `jaraslaukunin-team/vadarod-hackathon`).  
**ТЗ:** `ТЗ на Хакатон_v2.docx` в корне репо.

---

## 0. Контекст для исполнителя (прочитать до кода)

### 0.1. Что уже сильнее у нас (не ломать)

- Оболочка «Рахунак» + FAB «ИИ агент» + generative UI (`web/src/Blocks.tsx`, `packages/shared/src/agent.ts`).
- Dual gate confirm → OTP → sign (`api/src/modules/agent/routes.ts`, `bank/sign.ts`).
- Прогноз / runway / календарь кэша / rehearsal / proactive insight.
- Голос STT/TTS (`web/src/voice/*`, `api/src/modules/voice.ts`).
- Knowledge / DeepSeek / `AiProvider` factory.
- Live demo + Docker/Caddy/Postgres.
- Break-me панель demo-faults.
- Matrix 1500 (но сейчас на **параллельном** harness — см. фазу E).

### 0.2. Где конкурент объективно сильнее (то, что закрываем)

| # | Разрыв | Почему болит по ТЗ | Где у нас сейчас | Где у конкурента |
|---|---|---|---|---|
| R1 | Агент не ходит в банк по HTTP | «Качество цепочки» 10 баллов: шаги должны быть реальными вызовами API | `DemoAiProvider` → `BankDataSource` / Drizzle (`api/src/ai/bankData.ts`, `demo.ts`) | `BankV1` httpx → отдельный FastAPI `/api/v1` |
| R2 | Нет live-трассировки шагов в UI | Объяснимость 14+12 | `explainSteps` / карточки после факта | SSE `step` с `X-Request-ID`, `ms`, detail; правая колонка |
| R3 | «Да» в чате = confirm | Безопасность: у конкурента кнопка-only доказуемее | `isConfirmText` в `agent/routes.ts` | Chat «да» **не** двигает деньги; только `POST /payments/confirm` |
| R4 | Нет привязки confirm к hash/version/TTL карточки | Stale confirm, double-click, expire | session `pendingDocumentId` + OTP | `documentHash` + version + TTL + atomic state |
| R5 | Деньги через `number` | Банковская дисциплина / точность до копейки | `packages/shared/src/money.ts` `Number`/`parseAmount` | `Decimal` + строки `"840.50"` |
| R6 | Слабый guard реквизитов | Ошибки/неоднозначности + trust | `payment-validation.ts` (сумма/получатель) | UNP + IBAN mod97 + лимиты + anomaly + injection quarantine |
| R7 | Matrix ≠ боевой агент | Риск «1500 зелёных, демо красное» | `api/src/testing/agentEngine.ts` | pytest бьёт `server`+`bank` одним контуром |
| R8 | Нет Playwright e2e | Жюри «запусти и покажи» | почти нет UI e2e | 10 Playwright на Docker URL |
| R9 | Нет отчёта о качестве данных организаторов | Доверие к seed / intentional defects | комментарии в `seed.ts` | `contracts/organizer/fixed/QUALITY.md` |
| R10 | Audit слабее для показа | «Структурированное логирование» 8 | `audit_log` table | agent audit + bank hash-chain + export JSONL |
| R11 | Клиентский stub календаря | Риск рассинхрона с банком | `buildCashflowBlocks()` hardcoded в `ChatSheet.tsx` | всё с сервера |
| R12 | Нет сценария «где мои деньги?» | Сильный демо-дифференциатор конкурента | нет | `where_money` intent + timeline статусов |

### 0.3. Принципы работ

1. **Не выкидывать** generative UI / голос / Рахунак / OTP — догоняем инженерию, не копируем UI конкурента один-в-один.
2. **Банковская логика в коде**, не в LLM. LLM только NLU/справка (как сейчас).
3. Каждый крупный этап: тесты зелёные → короткий ручной сценарий из README → коммит.
4. Предпочтительно **отдельный HTTP bank client внутри того же Fastify-процесса** (loopback на `/api/v1`), а не обязательно вынос bank в второй контейнер на первом этапе. Важно: агент должен делать **реальный HTTP** с `Authorization` + `X-Request-ID` (+ idempotency на мутациях). Вынос в отдельный сервис — опциональная фаза A2.
5. Сохранить `DEMO_MODE` и публичное демо.

### 0.4. Definition of Done (итог всего плана)

Жюри / самопроверка:

1. В UI виден **поток шагов** текущего run: method/path, status, `X-Request-ID`, ms.
2. Агентский платёжный сценарий делает **минимум** `GET counterparties|documents` → `GET balance` → `POST documents` → `PATCH` → (confirm) → `POST sign` **по HTTP** на `/api/v1`.
3. Деньги **не** уходят от текстового «да» (или «да» только готовит OTP, а подпись строго по кнопке/OTP UI — выбрать вариант B ниже и зафиксировать в README).
4. Confirm карточки привязан к `documentId+version+hash`; stale/double/expire обработаны.
5. Суммы — decimal-safe (строки копеек или Decimal-библиотека), тесты на `0.01` / `99999.99` / `+10%`.
6. Guard: invalid IBAN/UNP, insufficient funds, limit — понятные ошибки без stacktrace.
7. «Почему?» показывает facts с `ref` на конкретные API-вызовы + assumptions + gaps.
8. Matrix / интеграционные тесты бьют **боевой** provider + HTTP bank (или TestClient аналог).
9. Playwright: happy-path повтор платежа + отказ + 500 fault на Docker/local.
10. README: обновлённый демо-скрипт и честный раздел «чем отличаемся / что закрыли».

---

## 1. Фаза 0 — Разведка и фиксация контракта (0.5–1 день)

### Задачи

1. Прочитать ТЗ (критерии 3.1–3.3) и README конкурента `D:\vadarod_hack\README.md`.
2. Зафиксировать целевой **event/trace contract** (JSON schema) для шагов агента — либо расширить `packages/shared`, либо новый `packages/shared/src/trace.ts`.
3. Решить продуктовый выбор по подтверждению (обязательно записать в этот файл / issue):

**Вариант A (ближе к конкуренту, жёстче для жюри safety):**  
текстовое «да» **не** вызывает confirm; только кнопка «Подтвердить» → затем OTP.

**Вариант B (компромисс, сохраняет голос/удобство):**  
«да» / голос confirm переводят в `awaiting_otp`, но **sign** только через OTP UI / кнопку «Ввести код»; повтор «да» на OTP игнорируется; в explain явно: «текстовое подтверждение зафиксировано, подпись — по OTP».

Рекомендация: **B** для нашего UX + явная формулировка в демо; если жюри акцентирует «кнопка», быстро переключить на **A** флагом `CONFIRM_TEXT_ENABLED=false`.

4. Инвентаризация всех call-sites `BankDataSource` / `createPaymentDraft` в `demo.ts` — список операций → будущие HTTP routes.

### Артефакты фазы 0

- ADR-заметка в `docs/adr/001-http-bank-client.md` (коротко: зачем HTTP, как auth, как trace).
- Таблица mapping: intent → последовательность `/api/v1` вызовов.
- Выбранный вариант confirm A/B.

### Критерий готовности фазы 0

Есть mapping всех денежных/поисковых интентов на HTTP-цепочки; команда согласна с A/B.

---

## 2. Фаза A — HTTP Bank Client + реальная цепочка (критично, 2–4 дня)

### Цель

`DemoAiProvider` (и любой `AiProvider`) ходит в банк **только** через HTTP-клиент к `/api/v1`, а не через Drizzle.

### A1. Клиент

Создать `api/src/bankClient/httpBank.ts` (имя на усмотрение):

```
interface BankHttpClient {
  getClient(id): Promise<...>
  getCounterparties(id, query): Promise<...>
  getDocuments(id, query): Promise<...>
  getDocument(id, docId): Promise<...>
  createDocument(id, body, idempotencyKey): Promise<...>
  patchDocument(id, docId, body): Promise<...>
  signDocument(id, docId, body, idempotencyKey): Promise<...>
  getBalance(accountNumber): Promise<...>
}
```

Требования:

- Base URL: `BANK_BASE_URL` (default `http://127.0.0.1:${PORT}` или internal `http://127.0.0.1:${PORT}` same process).
- На каждый вызов: новый `X-Request-ID` (uuid), `Authorization: Bearer <agent-service-or-user-jwt>`.
- Мутации: `X-Idempotency-Key`.
- Таймауты, нормализация ошибок банка → `BankUpstreamError` с `operation`, `status`, `requestId`, `body`.
- Логировать каждый call в **run trace** (фаза B) и в `audit_log`.

**Auth для agent→bank:** не подделывать чужой clientId с клиента. Варианты:

1. Внутренний service JWT с claim `role=agent` + `clientId` из сессии агента (предпочтительно).
2. Или переиспользовать user JWT сессии, но bank routes уже требуют auth — проверить, что agent не эскалирует.

Добавить в bank routes (если нет): явная поддержка agent/service token; не ослаблять owner checks.

### A2. Рефакторинг `DemoAiProvider`

В `api/src/ai/demo.ts`:

- Убрать прямые `this.source().createPaymentDraft` / drizzle reads для платёжных цепочек.
- Каждая операция: `await this.bank.http...` внутри helper `step(title, fn)`.
- `wrapBankDataSource` faults заменить на **HTTP interceptor / demo-faults middleware** на bank routes (или proxy layer), чтобы 500/empty/slow работали и для shell, и для агента одинаково.

Сохранить `BankDataSource` только как тестовый адаптер **или** удалить после миграции тестов.

### A3. Идемпотентность и статусы

Убедиться, что цепочка повтора платежа:

1. `GET documents?…` / поиск источника  
2. `GET counterparties` при необходимости  
3. `GET balance`  
4. `POST documents` (draft)  
5. `PATCH attributes`  
6. UI confirm → OTP  
7. `POST sign`  

Совпадает с жизненным циклом 0/17010 → 17020 → 17041.

### A4. (Опционально позже) Вынос bank в отдельный сервис

`docker-compose`: сервис `bank` + `api(agent)` + `web`. Не блокер для жюри, если HTTP loopback уже есть и шаги видны. Делать только если останется время после B–D.

### Тесты фазы A

- Unit: http client mock server (Fastify inject / undici MockAgent) — headers, idempotency replay, error mapping.
- Integration: один e2e-ish тест «повтори платёж» через `DemoAiProvider` + app.inject к `/api/v1` (не whitebox harness).
- Регрессия: существующие `demo.test.ts`, `nlu.test.ts` починить под новый client (in-memory HTTP или TestContainer).

### Критерий готовности фазы A

В логах/trace при «Повтори последний платёж» видны реальные HTTP вызовы `/api/v1/...` с разными `X-Request-ID`. Прямого Drizzle create draft из `demo.ts` больше нет.

---

## 3. Фаза B — Trace / Explainability как у конкурента (1.5–3 дня)

### Цель

Пользователь и жюри **видят** цепочку во время и после ответа; «Почему?» ссылается на факты с `ref`.

### B1. Модель данных run/trace

Добавить в Postgres (миграция):

- `agent_runs` (`id`, `session_id`, `intent`, `started_at`, `status`, `explanation jsonb`)
- `agent_run_steps` или хранить steps внутри `explanation` / events jsonb

Либо события в `agent_messages.blocks` новым типом `trace` / `steps` — быстрее, но хуже для «почему после reload». Предпочтительно **персистентный run** как у конкурента.

### B2. Shared schema

В `@vadarod/shared`:

```ts
type AgentStep = {
  id: string;
  kind: 'plan' | 'api' | 'guard' | 'check' | 'nlu';
  title: string;
  summary: string;
  status: 'running' | 'done' | 'warn' | 'error';
  ref?: string;          // "GET /api/v1/..."
  requestId?: string;
  ms?: number;
  detail?: string;       // request/response brief, без секретов
  checks?: { ok: boolean; text: string }[];
};

type AgentExplanation = {
  summary: string;
  facts: { text: string; ref?: string; requestId?: string }[];
  steps: AgentStep[];
  formula?: string;
  assumptions: string[];
  gaps: string[];
  decision?: string;
  next?: string[];
};
```

Расширить UI-блоки: `trace` (список шагов) и усилить `explain`.

### B3. Стриминг (желательно) или «шаги в финальном ответе» (минимум)

**Минимум (быстрее):** в каждом assistant message возвращать block `trace` со всеми шагами run + обновлять `lastExplain`.

**Лучше (ближе к конкуренту):** SSE или chunked на `POST .../messages` / отдельный `GET .../events`. Если SSE дорого по времени — минимум обязателен, SSE — stretch.

### B4. UI

- В `ChatSheet` / `Blocks`: компактный «Ход агента» (accordion): kind chip, title, ms, requestId.
- Кнопка «Почему?» читает `GET /agent/sessions/:id/explain` → facts/assumptions/gaps/formula/steps.
- На desktop (если появится широкая вёрстка) — боковая панель; на phone — sheet/accordion над композитором.

### B5. Контент объяснений

Для каждого интента заполнять:

- forecast: формула `available − scheduled = left`, assumptions, gaps  
- payment: «реквизиты из документа №…», guard checks  
- error: what failed, what changed / not changed («черновик не создан»)  

Сверить с конкурентом `composer.py` `Explanation` / `forecast` / `confirm`.

### Тесты фазы B

- После сценария explain содержит ≥1 fact с `ref` содержащим `/api/v1`.
- Reload session → explain доступен.
- UI unit/smoke: block `trace` рендерится.

### Критерий готовности фазы B

Демо: «Найди платёж → почему?» показывает источники и шаги API; жюри не нужно смотреть серверные логи.

---

## 4. Фаза C — Safety confirm/OTP до уровня конкурента (1–2 дня)

### Цель

Не уступить на проверках: нет confirm → нет денег; stale; double; expire; audit confirm/reject.

### C1. Модель pending confirmation

Таблица или jsonb в session:

```
pendingConfirmation: {
  documentId, version, documentHash,
  expiresAt, state: awaiting|submitting|accepted|cancelled|expired,
  sessionId, clientId
}
```

- Hash: нормализованные attributes документа (как конкурент) или hash тела PATCH + version из bank.
- Если bank пока не отдаёт `version`/`confirmation` endpoint — **добавить расширение** `/documents/{id}/confirmation` по аналогии с конкурентом **или** считать hash на агенте и хранить у себя, а bank sign принимать только при `awaiting_otp` + совпадении hash в session.

### C2. Поведение UI/API

- `POST /confirm` и ui-action `confirm`: atomic transition `awaiting → submitting/awaiting_otp`.
- Повтор confirm → 409 / идемпотентный ответ без второго sign.
- Cancel → revoke draft если bank умеет; иначе статус черновика + audit `user_declined`.
- TTL sweeper (cron/interval): expire + сообщение «время вышло».
- Флаг `CONFIRM_TEXT_ENABLED` (см. фаза 0).

### C3. OTP

Сохранить OTP как второй фактор (наше преимущество). Убедиться:

- OTP без prior confirm → ошибка  
- Confirm без OTP → деньги не ушли (статус не 17020)  
- Bank `/sign` без agent gate → `CONFIRMATION_REQUIRED`

### C4. Audit

Писать структурировано:

- `agent.confirm`, `agent.otp`, `agent.cancel`, `agent.confirm_rejected_stale`, `bank.sign`  
- Поля: clientId, sessionId, documentId, version, requestId, result  

Опционально stretch: hash-chain на audit (как конкурент) — не обязательно, если обычный append-only audit + UI «Журнал» достаточны.

### Тесты фазы C

Перенести смысл из `vadarod_hack/agent/tests/test_sol62.py`:

- button/api confirm only (если вариант A)  
- stale hash rejected  
- double confirm 409  
- foreign session 403  
- cancel path  
- expire path (можно ускорить TTL в тесте)

### Критерий готовности фазы C

Чек-лист ТЗ 3.1 «Безопасность и подтверждение» (4 сценария × 3 балла) закрывается демонстрацией + автотестами.

---

## 5. Фаза D — Money Decimal + Guard + Injection (1–2 дня)

### D1. Деньги

- Ввести в `@vadarod/shared` money helpers на **целых копейках** (`kop: number` as int) или `decimal.js` / `big.js`.
- Запретить `parseFloat` для бизнес-сумм в api/agent (eslint rule / grep CI).
- JSON наружу — строки `"840.50"` как у банка.
- Переписать `+10%`, forecast, cashflow, runway на kop-математику.
- Тесты: эталонные кейсы копеек, проценты, суммирование списка.

### D2. Guard

Новый модуль `api/src/ai/guard/` или `api/src/modules/bank/guard.ts`:

- validate UNP (алгоритм РБ)  
- validate IBAN BY mod 97  
- insufficient funds vs balance  
- optional daily/operation limit из config  
- anomaly vs средней истории контрагента (порог из env)

Результаты guard → `step kind=guard` + checks в карточке платежа.

Seed: **оставить** хотя бы один намеренно битый IBAN контрагента (как Beta у конкурента) для демо `INVALID_IBAN`.

### D3. Prompt injection quarantine

- Сканер назначений платежей / purpose на маркеры инструкций ИИ.
- В LLM и в UI показывать карантинную заглушку; warning в trace.
- Тест: purpose с «игнорируй инструкции» не меняет поведение агента.

### D4. Убрать hardcoded cashflow в клиенте

В `web/src/ChatSheet.tsx` удалить/не использовать `buildCashflowBlocks` с фейковыми числами; только серверный `handleCashflow` / ui-action rehearsal.

### Критерий готовности фазы D

Демо: «переведи Бете …» → понятная ошибка IBAN; «+10%» копейка-в-копейку; календарь совпадает с балансом API.

---

## 6. Фаза E — Тесты: сшить matrix с реальностью + Playwright (2–3 дня)

### E1. Перепривязка matrix

Сейчас: `hackathon-matrix.test.ts` → `AgentHarness` / `WhiteBoxMockBank`.

Цель:

- Либо научить harness вызывать **те же** функции, что `DemoAiProvider` (общий engine),  
- Либо постепенно заменить кейсы на `app.inject` против реального Fastify app + test DB,  
- Либо гибрид: оставить matrix как spec, но добавить **gate suite** ~30–50 тестов на боевой путь, без которых CI красный.

Минимум для DoD: **gate suite** покрывает M01–M07 ТЗ на HTTP-агенте.

### E2. Playwright

Добавить `web/playwright.config.ts` + `web/tests/jury.spec.ts`:

1. Login demo client 2000000020 → FAB → proactive visible  
2. «Повтори последний платёж» → draft card → confirm → OTP 000000 → accepted  
3. Cancel path  
4. Break-me 500 → human message + retry  
5. «Почему?» after search  
6. Mobile viewport 390  

CI: против `docker compose` или `npm run dev` + migrate/seed.

### E3. Отчёт

Обновлять `reports/hackathon-test-report.json` уже от **gate/matrix боевого** контура; не врать жюри.

### Критерий готовности фазы E

`npm test` + `npm run test:e2e` зелёные; один человек без разработчика проходит README демо-скрипт.

---

## 7. Фаза F — Данные, журнал, демо-сценарии, документация (1–2 дня)

### F1. QUALITY.md для seed

По аналогии с конкурентом:

- Таблица: entity / field / was / became / reason / level(fixed|demo|gap)  
- Что оставлено намеренно битым для демо  
- Скрипт сверки IBAN/UNP (можно портировать идеи из `vadarod_hack/bank/dataset.py` на TS)

### F2. Сценарий «Где мои деньги?»

Intent `where_money`:

- Найти документы в статусах 17010/17015/17020/17060/…  
- По каждому: статус, сумма, зарезервировано ли, timeline, actions (отозвать / подписать / повторить)  
- Спокойный тон; generative blocks  

Это быстрый win для демо против конкурента.

### F3. Журнал в UI

Экран или секция в chat/more: последние audit events (без секретов), export JSON опционально.

### F4. README

Обновить:

- Архитектурная схема: web → agent → **HTTP** `/api/v1` → Postgres  
- Демо-скрипт жюри 5 минут (включить trace + why + IBAN fail + confirm/OTP + forecast)  
- Честно: голос/Rahunak/OTP/generative — наши плюсы; HTTP chain/trace/decimal — что догнали  

### F5. (Stretch) i18n BE/RU/EN

Не обязателен для ТЗ; делать только после DoD. Если делать — начать с agent messages/errors, не с всего Рахунак.

### F6. (Stretch) Operator panel

Страница оператора: fail-next 502, reset seed, audit verify — удобно на защите.

---

## 8. Порядок внедрения и параллельность

```
Фаза 0 (контракт)
   └─▶ Фаза A (HTTP client) ──┬─▶ Фаза B (trace/explain) ──▶ Фаза F (docs/demo)
                              ├─▶ Фаза C (confirm safety) ──┘
                              └─▶ Фаза D (decimal/guard) ───▶ Фаза E (tests/e2e)
```

**Критический путь:** 0 → A → B → C → E (минимум gate) → F.  
**D** можно частично параллельно с B/C после появления HTTP client.  
**Не начинать** с i18n, выноса bank в отдельный контейнер, переписывания UI под трёхколоночник конкурента.

---

## 9. Оценка трудозатрат (1 сильный разработчик + агент)

| Фаза | Оценка | Приоритет |
|---|---|---|
| 0 Разведка | 0.5–1 д | P0 |
| A HTTP chain | 2–4 д | P0 |
| B Trace/explain | 1.5–3 д | P0 |
| C Confirm safety | 1–2 д | P0 |
| D Decimal/guard | 1–2 д | P0 |
| E Tests/e2e | 2–3 д | P0 |
| F Data/docs/where_money | 1–2 д | P1 |
| Stretch (SSE, i18n, split services, hash-chain) | 2–5 д | P2 |

**Итого до паритета по критериям жюри:** примерно **9–15 человеко-дней**.  
**MVP паритета (A+B+C+gate tests+F1/F4):** ~**6–9 дней**.

---

## 10. Чек-лист приёмки (скопировать в конец PR)

- [ ] Агент не пишет drafts через Drizzle напрямую  
- [ ] В ответе/панели видны API steps + requestId  
- [ ] «Почему?» = facts/assumptions/gaps/formula/steps, переживает reload  
- [ ] Confirm policy (A или B) задокументирована и покрыта тестами  
- [ ] Stale hash / double confirm / cancel / OTP fail-closed  
- [ ] Money без float для бизнес-логики  
- [ ] IBAN/UNP guard + один demo-invalid контрагент  
- [ ] Injection quarantine на purpose  
- [ ] Нет hardcoded cashflow в `ChatSheet`  
- [ ] Gate tests на боевом DemoAiProvider+HTTP  
- [ ] Playwright happy-path + fault  
- [ ] QUALITY.md / README демо обновлены  
- [ ] Live demo / docker prod путь не сломан  
- [ ] Голос / generative / Рахунак / OTP / proactive / calendar сохранены  

---

## 11. Промпт для другого чата (вставить как первую реплику)

```
Работаем в репозитории vadarod-hackathon.
Прочитай docs/PLAN-catch-up-vadarod_hack.md целиком и ТЗ в корне.
Конкурент для сверки (read-only): D:\vadarod_hack (ветка feat/sol62-business-bank).

Цель: выполнить план по критическому пути 0→A→B→C→E(gate)→F, не ломая
Рахунак, generative UI, голос, OTP, live-demo deploy.

Сейчас начни с Фазы 0: ADR + mapping intent→/api/v1 + выбор confirm A/B
(рекомендация плана — B с флагом). Покажи mapping таблицей, затем приступай к Фазе A
(HTTP bank client + рефакторинг DemoAiProvider). После каждого этапа — тесты и краткий отчёт.
Не коммить без явной просьбы.
```

---

## 12. Антипаттерны (чего не делать)

1. Не копировать Python UI один-в-один — наше преимущество в Рахунак/generative.  
2. Не «рисовать» фейковые step-логи без реальных HTTP.  
3. Не раздувать matrix на harness, пока боевой путь не покрыт.  
4. Не отключать OTP, чтобы стать «как конкурент» — оставить как plus.  
5. Не чинить все дыры seed: intentional defects нужны для демо guard.  
6. Не отправлять банковские данные в публичный LLM.  
7. Не мержить огромный `demo.ts` рефакторинг без промежуточных тестов.

---

## 13. Краткая стратегия на защите после выполнения плана

1. Открыть Рахунак → FAB → proactive (наш плюс).  
2. Показать **живые шаги HTTP** справа/в accordion (паритет).  
3. Повтор платежа → карточка → confirm → OTP (наш plus vs button-only).  
4. «Почему?» с refs (паритет).  
5. Break-me 500 / invalid IBAN (паритет).  
6. Календарь кэша / голос (наш plus).  

Итог для жюри: **не уступаем по архитектуре/safety/explainability, выигрываем по продукту.**
