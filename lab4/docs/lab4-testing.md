# Фактичні перевірки ЛР4

Дата: 30.11.2026, завершальне доопрацювання. Windows / PowerShell, Node.js 24.21.0 на хості, 24.22.1 у контейнерах, Docker Desktop / Linux containers. Backend `http://localhost:8280`, project `budgetflow-lab4`, три Transaction Service. Основний provider — **ollama**, модель **qwen3:4b-instruct-2507-q4_K_M**, Ollama **0.40.19**, RTX 3060 12 ГБ / 100% GPU, контекст 8192. Платних API-викликів не було.

## Автоматизовані набори

| Команда | Passed | Failed | Skipped | Що доводить |
|---|---:|---:|---:|---|
| `npm run test:lab4:unit` | 13 | 0 | 0 | guardrails, strict tools, grants, injection, SDK wiring, формат/відмови Ollama |
| `npm run test:lab4:integration` | 9 | 0 | 0 | справжній REST, MCP HTTP/stdio, A2A Producer → Consumer |
| `npm run test:lab4:ollama` | 2 | 0 | 0 | справжні рішення Qwen3, послідовний chain, REST + SQL, ізоляція API |
| `npm test` | 5 | 0 | 0 | наявна валідація й правила SAGA |
| `npm run test:integration` | 9 | 0 | 0 | CRUD, події, проєкції, дедуплікація, DLQ |
| `npm run test:saga` | 7 | 0 | 0 | успіх, reject, timeout, реальна компенсація, restart recovery |
| `npm run test:lab4:recovery` | 1 | 0 | 0 | недоступний Consumer, чесний failed, один збережений запис |

Разом: **46 passed, 0 failed, 0 skipped** у завершальних наборах node:test. Реальний Ollama E2E не підмінений mock і не пропущений. Історичний opt-in OpenAI test не входить у цей безкоштовний прогін. Сирі журнали зберігаються в ignored `.runtime/ollama-*.log`, JSON-докази — `.runtime/lab4-*.json`.

## Чому тести розділені

`tests/lab4/unit/function-calling.test.mjs` перевіряє оркестрацію на mock model і контрольованому REST adapter. Це дає точний сценарій для перевищення кожного ліміту та шкідливих відповідей. Тут не робиться висновок про доступність реального REST або інтелект моделі. Окремі SDK wiring тести запускають локальні MCP/A2A HTTP-сервери на випадковому порту й ловлять несумісність форматів SDK.

`tests/lab4/integration/rest-and-function.test.mjs` виконує всі шість tools проти Docker BudgetFlow. Перевіряє точні ID/версії проєкцій, суми, 404 і scope. Другий тест перевіряє auth, 32 KiB body limit, Origin та injection без запису. Старий mock HTTP-chain із цього інтеграційного набору прибрано: його замінив окремий справжній Ollama E2E; mock потрібний у unit-наборі для точного тестування оркестрації.

`tests/lab4/integration/mcp.test.mjs` використовує офіційний MCP client: connect, list/call, два URI-шаблони та читання resources, два prompts, approved write. Відхиляє невідомий tool, невалідний UUID, сторонній URL, іншого користувача й непогоджений запис. Stdio перевіряється як окремий дочірній процес із чистим protocol stdout і справжнім REST.

`tests/lab4/integration/a2a.test.mjs` перевіряє обидві cards, протокол 1.0, skills, SDK sendMessage/getTask, artifact та дочірній task Consumer. Негативні сценарії: невідомі skills, неправильні аргументи, scope, відсутній grant, помилка backend і повтор використаного grant. Перевіряється фактична кількість записів, а не лише статус task.

`tests/lab4/recovery.test.mjs` зупиняє тільки Consumer. Producer має повернути failed після збереження витрати; PostgreSQL повинен містити рівно одну операцію навіть після повтору запиту. Consumer відновлюється в `finally`. Це показує чесну семантику часткового успіху A2A без вигаданого відкату.

`tests/lab4/ollama/ollama.test.mjs` — реальний HTTP `/chat` у llm-client, локальний `/api/chat` у Ollama, рішення Qwen3 та чинний Tool Registry. Тест вимагає читання до запису, одного погодженого create, окремих post-write budget/analytics викликів із різних modelCall. Після inference перевіряє REST, один SQL source row і обидві SQL projections зі спільними ID/version. Другий тест через Docker inspect перевіряє відсутність PortBindings, одну inference-мережу та `OLLAMA_NO_CLOUD=1`. Відсутність моделі дає failure, а не skip або fallback.

`tests/lab4/unit/ollama-adapter.test.mjs` перевіряє перетворення історії збереженням ролі tool, нормалізацію tool calls, num_predict/num_ctx, usage, timeout/HTTP/malformed/length failures, заборону remote URL/cloud-tag. З API schema забирається лише повторюваний `$schema` URI; усі constraints та runtime strict-валідація лишаються.

## Додаткові фактичні сценарії

- Function demo тепер вимагає `provider=ollama`, `realModel=true` і окремі рішення моделі: get_budget → create_transaction → get_budget → get_analytics. JSON містить REST-стан і SQL-звірку. Бюджет 1000.00: до запису 0.00, після 250.00, залишок 750.00, Analytics 250.00 / 1 операція. API-вартість 0 USD.
- Фактично виконаний `lab4-demo.ps1 -SkipBuild` пройшов усі три демонстрації: **5 model calls, 4 tool calls**, modelCall 1/2/3/4; **15254 input + 480 output = 15734 токени**, у межах 16000. Окремий Ollama E2E: **15215 input + 484 output**, приблизно **9.47 с** на перевірку inference + REST/SQL у прогрітому стані. Перший cold start довший.
- Зафіксований digest моделі: `0edcdef34593eac1aa2be9c7d06c432dcf81945adca5eca2f27662c18f168ba0` (Qwen3 4B Instruct 2507 Q4_K_M); metadata збережено в `.runtime/lab4-ollama-model.json`.
- `scripts/lab4-inspector.ps1` — офіційний Inspector CLI: tools/list, read tool, create tool, resource templates, budget resource, prompts, відхилений невалідний tool call. Усі сім перевірок пройдені.
- Smoke — п'ять health, створення, асинхронні проєкції/notification, PATCH, DELETE, перевірка неіснуючого User. Усі перевірки пройдені.
- Demo ЛР2 — 850.00 / 1000.00 = 85%; одна notification на 80%. Пройдено.
- Scale — 30 запитів до трьох реальних реплік; у повторному запуску розподіл **12 / 10 / 8**, спільні дані доступні з кожної. Пройдено.
- Resilience — усі чотири перевірки пройдені: 503 без запису при недоступному User, атомарний запис/outbox без RabbitMQ, автоматична доставка після відновлення брокера, збереження даних після restart сервісів.
- A2A recovery — Consumer реально зупинявся; Producer повернув failed, у БД одна витрата 250.00, повтор grant не створив другої. Consumer відновлено, тест пройдено.
- `npm run check` — синтаксис **78 JavaScript-модулів** і JSON-файли перевірені.
- Конфігурація містить **15 контейнерів** із локальною Ollama; її API не опублікований на Windows-порті.
- SHA-256 порівняння **144 початкових файлів** `lab2` і `lab3` — **0 змін** від стану на початок роботи. Наявний до ЛР4 незакомічений `lab2/scripts/demo.ps1` збережено.
- Нових npm-залежностей для Ollama не додано: використано native fetch та офіційний локальний HTTP API.

SAGA-тести перевіряють не повідомлення в логах, а SQL-стан, DLQ, видалення нової операції, збереження попередньої витрати, компенсацію Budget/Analytics, повтори та запізнілі події. Перевірка зупинки всіх трьох реплік пройшла.

## Повторення

Запустіть систему за README, `LLM_PROVIDER=ollama`. Unit самі використовують mock та контрольовані HTTP-відповіді. Реальний тест запускається окремо: `npm run test:lab4:ollama`. Усі stop/restart тести виконуйте послідовно, без демонстрацій у цей час:

```powershell
npm.cmd run test:saga
npm.cmd run test:resilience
npm.cmd run test:lab4:recovery
docker compose ps
```

У Windows PowerShell 5.1 stderr прогресу Docker при перенаправленні іноді відображається як `NativeCommandError`. Перший автоматизований запуск resilience був перерваний саме оболонкою; сервіс відновлено й тест успішно перезапущено. У `lab4-demo.ps1` це враховано: native stderr перетворюється на звичайний консольний вивід, перевіряється exit code. Для ручних npm-тестів у PowerShell 5.1 не застосовуйте власне перенаправлення разом із `$ErrorActionPreference='Stop'`; результат native програми визначається exit code. Тести відновлюють сервіси через `finally`.

Inspector Web підготовлений; сценарії повторно перевірені Inspector CLI та SDK. Скриншоти — за [інструкцією](lab4-report-materials.md), без згенерованих результатів. Перевірено конкретну локальну модель й фінансовий сценарій; це не гарантує правильності всіх природномовних запитів. Незалежні scope/schema/grant перевірки діють при будь-якому рішенні моделі.

## Виявлене під час реального налагодження

Перший кандидат `qwen3:4b` досяг output-limit до tool call; адаптер повернув OLLAMA_OUTPUT_LIMIT без фінансової операції. Обрано офіційну Instruct 2507 на 4B, без зміни токен-лімітів. Перший Instruct-запит успішно створив погоджену витрату, але використав дані квитанції замість окремих post-write читань; E2E справедливо не пройшов. Уточнено інструкції: один tool на відповідь, після запису — окремі budget/analytics reads. Додано modelCall у trace для доказу справжньої послідовності. Після цього реальний тест пройшов. Тестові користувачі із попередніх спроб залишені у власних даних; прихованого відкату чи повтору їхніх витрат не робилося.
