# Матеріали до Word-протоколу ЛР4

## 1. Мета й постановка завдання

Мета — інтегрувати сервісні API BudgetFlow з агентними інтерфейсами Function Calling, MCP і A2A. Необхідно забезпечити контрольовані фінансові операції, eventual consistency, обмеження ресурсів, захист виконання, стандартні протоколи та зберегти функції ЛР2/ЛР3. Варіант №14: хмарний застосунок обліку щомісячних витрат.

## 2. Технології

Node.js / ESM, Express, PostgreSQL, RabbitMQ, Traefik, Docker Compose, PowerShell, node:test, Zod. Основна модель — локальна Ollama 0.40.19 / Qwen3 4B Instruct 2507 Q4_K_M, GPU RTX 3060 12 ГБ. MCP server/client `2.4.0`, MCP node `2.1.2`, A2A SDK `1.3.0`, Inspector `2.17.0`. Версії зафіксовано в lock-файлі/Compose. Основний код — JavaScript; API-ключі й платні моделі для демонстрації не потрібні.

## 3. Архітектура

Окрема папка `lab4` створена на основі ЛР3. До п'яти бізнес-сервісів додано LLM Client, MCP Server, A2A Producer, A2A Consumer та локальну Ollama: разом 15 контейнерів із трьома Transaction Service. API Ollama не має published ports; його мережу inference має тільки LLM Client. Cloud inference вимкнений. Спільний Tool Registry та REST adapter виконують запити через gateway; PostgreSQL/RabbitMQ та SAGA збережено. Схеми й карта файлів — [lab4-architecture.md](lab4-architecture.md).

## 4. Function Calling

Клієнт приймає природну мову, передає шість strict tools моделі, отримує структурований виклик, валідує аргументи, виконує REST та повертає результат моделі. Інструменти: get_user, list_transactions, create_transaction, get_budget, get_analytics, get_notifications. Демо виконує послідовність get_budget → create_transaction → get_budget → get_analytics. Перед підсумком запис перевіряється за точним ID та версією в обох проєкціях.

Основна демонстрація використовує справжню Qwen3 Instruct через `OllamaModelAdapter`: рішення про інструменти приймає модель, REST виконує наш код після перевірки прав. Результат містить `provider=ollama`, `realModel=true` і фактичний model usage. Mock залишається в unit-сценаріях. Операторський verifier через параметризований SQL перевіряє Transaction, Budget та Analytics; ця можливість не є tool моделі.

## 5. Два режими prompting

Non-reasoning інструкція містить явні кроки виконання й формат фактичної відповіді. Reasoning інструкція визначає мету, обмеження та критерії завершення без вимоги показувати приховані міркування. Обидва режими однаково обмежують користувача й фінансові дії; перемикаються `LLM_PROMPT_MODE`. Код для показу — `integrations/llm-client/prompts.mjs`.

## 6. Guardrails

Allowlist tools, strict Zod/JSON Schema, user scope, одноразове точне погодження поза моделлю, заборона довільних URL/SQL/shell/delete, очищення секретів, untrusted tool data, обмеження body та історії. Ліміти збережено: 6 model calls, 8 tool calls, 1200 output tokens на крок, 16000 total tokens, 24000 символів історії, 10000 символів результату. Ollama отримує num_predict, timeout і контекст 8192; usage — реальні prompt_eval_count/eval_count. API-вартість локального inference — 0 USD; обладнання й електроенергія не оцінюються. При відмові fallback немає; усічені tool calls не виконуються.

## 7. MCP

Справжній McpServer з офіційного SDK реєструє шість tools, два read-only URI-шаблони monthly-budget/monthly-analytics та два prompts monthly-budget-review/register-expense. Основний транспорт Streamable HTTP; додатковий stdio використовує той самий реєстр. Інтеграційні тести виконують стандартні MCP-запити через офіційний client, Inspector CLI виконує читання та запис на живій системі.

## 8. A2A

Producer і Consumer мають власні Agent Cards та skills. Producer створює погоджену витрату через REST, звертається до Consumer через SDK A2A, отримує перевірені budget/analytics і завершує task. Стани — submitted, working, completed/failed; результати — structured artifacts. Невідомі skills та неправильні дані дають failed. Виконавці skills детерміновані, без додаткової зовнішньої моделі. RabbitMQ та SAGA залишаються окремим рівнем узгодженості.

## 9. Покрокова демонстрація

1. Відкрити PowerShell, перейти `cd E:\labs\ISOS\lab4`.
2. Запустити `.\scripts\lab4-demo.ps1`; для вже зібраної системи додати `-SkipBuild`.
3. Показати `docker compose ps`: 15 healthy контейнерів, три transaction-service. `docker compose exec ollama ollama ps` показує Qwen3 та GPU; перший cold start довший.
4. Запустити `.\scripts\lab4-function-demo.ps1`: природномовний запит, шість tools, trace моделі, model/tool calls, реальні tokens, provider=ollama, realModel=true та injection HTTP 403.
5. Відкрити `.runtime/lab4-function.json`: created transaction, projection receipts, actualState з витратами 250.00 і залишком 750.00; postgres містить звірені SQL-рядки трьох сервісів. Metadata моделі — `.runtime/lab4-ollama-model.json`.
6. Запустити `.\scripts\lab4-mcp-demo.ps1`: tools, створення, resources, prompts, повтор grant відхилено.
7. Запустити `.\scripts\lab4-inspector.ps1 -Web`. Обрати підготовлений сервер budgetflow, виконати Connect. Якщо підключення не автоматичне — транспорт HTTP і URL `http://localhost:8301/mcp`; заголовки вже містяться в локальному session config.
8. У Tools виконати list, потім get_user з userId із `.runtime/lab4-inspector-input.json`. Для create_transaction вставити об'єкт `createArguments` із цього файла впродовж 5 хвилин. При простроченні перезапустити Inspector-скрипт, він видасть нові дані й grant.
9. У Resources відкрити template monthly-budget або monthly-analytics, підставити userId та `2026-10`; у Prompts отримати monthly-budget-review з тими самими аргументами. У get_user ввести userId=`invalid` — показати відмову схеми.
10. Закрити Inspector або зупинити Ctrl+C. Запустити `.\scripts\lab4-a2a-demo.ps1`: skills, Producer та Consumer task IDs, completed, суми; невідомий skill дає очікуваний failed.
11. Запустити потрібні тести з README. Stop/restart сценарії виконувати послідовно й окремо від демо.

Демонстрації створюють реальні тестові фінансові дані в окремих користувачів. `.runtime/lab4-*.json` містять отримані результати; `.env` та `inspector-session.json` містять секрети й не призначені для скриншотів.

## 10. Фактичне тестування

Завершальний набір: 13 unit ЛР4, 9 інтеграційних ЛР4, 2 реальні Ollama, 1 A2A recovery, 5 старих unit, 9 старих інтеграційних і 7 SAGA: **46 passed, 0 failed, 0 skipped**. Платні API не викликалися. Smoke, Demo, Scale, Resilience та Inspector CLI повторно пройдені; Scale: 12/10/8 для 30 запитів. Деталі, попередні виявлені проблеми й їх виправлення — [lab4-testing.md](lab4-testing.md).

## 11. Особливості й обмеження

Це локальна навчальна модель доступу з довіреним оператором. Grants і A2A task history зберігаються в пам'яті процесу; бізнес-дані — у PostgreSQL. Невизначений POST потребує перевірки списку операцій без автоматичного повтору. Помилка Consumer після запису означає failed task зі збереженою витратою; SAGA-відкат тут не імітується. Реальна Ollama потребує RAM/VRAM і початкового завантаження ваг; inference не потребує ключа чи підписки. Скриншоти Web Inspector робляться на фактично запущеній системі.

## 12. Висновки

BudgetFlow доповнено MCP, A2A та контрольованим Function Calling зі справжньою безкоштовною локальною LLM. Спільна валідація й REST adapter зменшують дублювання; точні квитанції проєкцій враховують асинхронність. Окремий Ollama E2E звіряє рішення моделі з реальним REST і SQL, а mock-тести перевіряють guardrails детерміновано. Фактичні результати наведені в звіті тестування.

Контрольні питання відкладено за вказівкою користувача «зараз роби код, питання вже далі»; до результатів реалізації відповіді на них не додавалися.

## Скриншоти з реальних запусків

| № | Що зняти | Дія / очікувана видима ознака |
|---|---|---|
| 1 | Структура | Explorer: integrations із п'ятьма підкаталогами, scripts/lab4, tests/lab4 |
| 2 | Контейнери | `docker compose ps`: 15 healthy, 3 transaction-service, Ollama без published port |
| 3 | Function tools і chain | function-demo: 6 назв і 4 послідовні OK |
| 4 | Реальна модель й токени | function-demo: provider=ollama, realModel=true, model/tool calls, actual input/output; ollama ps: GPU |
| 5 | Injection | `Prompt injection: HTTP 403, PROMPT_INJECTION_REJECTED` |
| 6 | MCP Inspector tools | Web → Connect → tools/list: 6 інструментів |
| 7 | MCP успішний запис | Web → create_transaction: transaction ID, projections.ready=true |
| 8 | MCP resources/prompts | два URI-шаблони, читання бюджету, два prompts |
| 9 | MCP відмова | get_user з invalid UUID: помилка валідації |
| 10 | Agent Cards | A2A demo показує skills; card JSON можна відкрити автентифікованим REST-клієнтом |
| 11 | Обмін A2A | два task IDs COMPLETED, суми 250.00, невідомий skill FAILED |
| 12 | Тести ЛР4 | `npm run test:lab4:unit`, `npm run test:lab4:integration`: pass/fail counters |
| 13 | Відсутність регресій | SAGA 7/7, Smoke passed, Scale три репліки |
| 14 | Відновлення | resilience PASS та test:lab4:recovery pass; після них healthy |
| 15 | SQL-звірка | `.runtime/lab4-function.json`: postgres — одна source операція, budget.spent=250.00, analytics.amount=250.00, спільні ID/version |
| 16 | Ollama E2E | `npm run test:lab4:ollama`: реальний chain і перевірка ізоляції без skip |

На скриншотах не повинні бути відкриті `.env`, HTTP Authorization чи session config. Для реальної LLM використовуйте актуальний Ollama demo; старі mock JSON не є доказом inference. Не вставляйте внутрішні міркування моделі.
