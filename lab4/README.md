# BudgetFlow — ЛР4: інтеграція сервісних API з AI-агентами

Окрема копія ЛР3 із Function Calling, MCP та A2A. Каталоги `../lab2` і `../lab3` збережені. PostgreSQL, RabbitMQ, Transactional Outbox, DLQ, SAGA та три репліки Transaction Service працюють у власному Compose-проєкті `budgetflow-lab4`.

## Запуск на Windows

Потрібні Docker Desktop з Linux containers, Compose V2, PowerShell і Node.js. Рекомендований Node.js **24.22.1+** відповідає вимогам SDK та Inspector; у контейнерах зафіксовано 24.22.1. Локальні перевірки також пройдено на наявному Node.js 24.21.0.

```powershell
cd E:\labs\ISOS\lab4
.\scripts\lab4-demo.ps1
```

Скрипт створює `.env` із випадковими локальними паролями та токеном, встановлює залежності, збирає образи, очікує готовності 15 контейнерів, готує локальну модель і запускає три демонстрації. Наявні паролі зберігаються. Повторний запуск без перебудови: `.\scripts\lab4-demo.ps1 -SkipBuild`.

Основний provider — **`ollama`**, модель **`qwen3:4b-instruct-2507-q4_K_M`**, справжній локальний inference без API-ключів, підписок і платних запитів. Qwen3 сама вибирає функції та аргументи; наш код перевіряє й виконує їх через Tool Registry. Основний demo примусово вибирає Ollama навіть зі старим `.env`; mock залишається для unit-тестів.

Перший запуск завантажує образ Ollama і приблизно 2.5 ГБ ваг Qwen3 4B у постійний volume. Завантаження потребує інтернету; повторний запуск використовує готові ваги без перевірки модельного registry. Сам inference локальний. На NVIDIA скрипт автоматично додає `compose.gpu.yaml`; для CPU: `.\scripts\lab4-demo.ps1 -CpuOnly` (працює повільніше). Необхідні вільні RAM/VRAM та місце на диску; тут перевіряється RTX 3060 12 ГБ.

Кожна демонстрація створює окремого користувача, бюджет 1000.00 UAH і погоджену витрату 250.00 UAH. Function demo додатково звіряє один SQL-запис у Transaction Service, Budget projection і Analytics projection, витрати 250.00 та залишок 750.00.

Запуск без демонстрацій:

```powershell
.\scripts\setup.ps1
npm.cmd ci --ignore-scripts --no-audit --no-fund
docker compose -f compose.yaml -f compose.gpu.yaml up -d --build --scale transaction-service=3 --wait --wait-timeout 240
node scripts/lab4/prepare-ollama.mjs
docker compose ps
```

## Адреси

| Компонент | Адреса |
|---|---|
| BudgetFlow API | `http://localhost:8280/api/...` |
| Traefik dashboard | `http://localhost:8281/dashboard/` |
| RabbitMQ management | `http://localhost:15674`; облікові дані з `.env` |
| Function Calling | `http://localhost:8300/chat`, `/tools`, `/approvals` |
| MCP Streamable HTTP | `http://localhost:8301/mcp`; `/approvals` поза MCP |
| A2A Producer | `http://localhost:8302/a2a` |
| A2A Consumer | `http://localhost:8303/a2a` |
| Agent Cards | `/.well-known/agent-card.json` на портах 8302 та 8303 |
| Ollama | тільки `http://ollama:11434` у Docker-мережі `inference`, без host-порту |

Нові HTTP-сервіси вимагають `Authorization: Bearer <LAB4_ACCESS_TOKEN>` і `X-BudgetFlow-User: <UUID>`. `/health` доступний без токена. Порти прив'язані до loopback. Токен належить довіреному локальному оператору, який вибирає користувача; це навчальна модель доступу без повноцінного login. Базовий REST API з попередніх робіт залишається локальним навчальним API.

## Демонстрації

```powershell
.\scripts\lab4-function-demo.ps1
.\scripts\lab4-mcp-demo.ps1
.\scripts\lab4-a2a-demo.ps1
.\scripts\lab4-inspector.ps1
.\scripts\lab4-inspector.ps1 -Web
```

Перші три сценарії показують ланцюжок функцій, MCP та обмін Producer → Consumer. Inspector без `-Web` перевіряє сім протокольних операцій; з `-Web` відкриває офіційний інтерфейс. Аргументи для ручного створення витрати — у `.runtime/lab4-inspector-input.json`; погодження діє 5 хвилин. Секретний session config лежить у `.runtime/inspector-session.json`; не вставляйте його в протокол.

## Тести

```powershell
npm.cmd run check
npm.cmd run test:lab4:unit
npm.cmd run test:lab4:integration
npm.cmd run test:lab4:ollama
```

Регресійні та аварійні сценарії виконуйте **послідовно**, після завершення демонстрацій:

```powershell
npm.cmd test
npm.cmd run test:integration
npm.cmd run test:saga
.\scripts\smoke-test.ps1
.\scripts\demo.ps1
.\scripts\scale-test.ps1 -SkipScale
npm.cmd run test:resilience
npm.cmd run test:lab4:recovery
```

`test:saga`, `test:resilience` і `test:lab4:recovery` тимчасово зупиняють свої контейнери та відновлюють їх у `finally`. Вони працюють тільки з поточним Compose-проєктом ЛР4. [Фактичні результати й призначення тестів](docs/lab4-testing.md).

## Реальна локальна LLM

Ollama є окремим контейнером `ollama/ollama:0.40.19`. `llm-client` звертається до `/api/chat` через окрему мережу `inference`; інші бізнес-сервіси цієї мережі не мають. Публікації `11434:11434` немає. `OLLAMA_NO_CLOUD=1` вимикає хмарні моделі; конфігурація adapter відхиляє зовнішні origin і назви з cloud-tag. Відмова Ollama дає явну помилку без fallback до mock або зовнішнього API.

Окрема перевірка **без mock та без skip**, після startup і завершення аварійних тестів:

```powershell
npm.cmd run test:lab4:ollama
.\scripts\lab4-function-demo.ps1
docker compose exec ollama ollama ps
```

Тест надсилає природномовний запит до `/chat`, вимагає `provider=ollama`, `realModel=true`, читання бюджету до запису та повторні читання після нього. Перевіряє реальний REST і всі три SQL-бази, додатково — відсутність опублікованого порту та cloud-mode. Якщо моделі/сервера немає, тест падає з поясненням, а не підставляє рішення. JSON-доказ: `.runtime/lab4-ollama-test.json`; демонстрація: `.runtime/lab4-function.json`.

Для CPU-команди запуску просто опустіть `-f compose.gpu.yaml`. Можна налаштувати іншу завантажену локальну модель з tools через `OLLAMA_MODEL`; поведінка такої моделі потребує повторного реального тесту. Поточний адаптер працює з `think:false`, не повертає приховані міркування.

Успадкований OpenAI adapter лишився для сумісності попереднього коду; безкоштовні startup/demo/test:lab4:ollama його не викликають. `test:lab4:live` — історичний opt-in набір для зовнішнього API; у цьому завданні він не запускається з ключем і не є критерієм перевірки локальної LLM.

## Конфігурація

Усі параметри наведені в [.env.example](.env.example). `setup.ps1` заповнює паролі та `LAB4_ACCESS_TOKEN`. `BUDGETFLOW_BASE_URL` — локальний origin REST API; у контейнерах використовується `http://traefik`. Порти API/dashboard/RabbitMQ задають `GATEWAY_PORT`, `TRAEFIK_DASHBOARD_PORT`, `RABBITMQ_MANAGEMENT_PORT`; порти інтеграцій 8300–8303 зафіксовані в Compose і demo-клієнтах.

`LLM_PROVIDER=ollama`, `OLLAMA_MODEL=qwen3:4b-instruct-2507-q4_K_M`, `OLLAMA_TIMEOUT_MS=120000`, `OLLAMA_CONTEXT_TOKENS=8192`. Compose задає `OLLAMA_BASE_URL=http://ollama:11434`. Значення `http://localhost:11434` у `.env.example` призначене лише для окремо встановленої нативної Ollama при запуску Node.js на хості; контейнерний server через localhost не публікується. Для запуску контейнерного demo нативна інсталяція Ollama не потрібна.

| Параметр | Типове значення | Обмеження |
|---|---:|---|
| `LLM_MAX_MODEL_CALLS` | 6 | кроки моделі на запит |
| `LLM_MAX_TOOL_CALLS` | 8 | виконання функцій |
| `LLM_MAX_OUTPUT_TOKENS` | 1200 | вихід одного звернення |
| `LLM_MAX_TOTAL_TOKENS` | 16000 | сумарний облік токенів запиту |
| `LLM_MAX_HISTORY_CHARS` | 24000 | історія |
| `LLM_MAX_RESULT_CHARS` | 10000 | результат інструмента |
| `LAB4_HTTP_TIMEOUT_MS` | 5000 | REST-запит, мс |
| `LAB4_PROJECTION_TIMEOUT_MS` | 20000 | очікування двох проєкцій, мс |

`LLM_PROMPT_MODE=non-reasoning` задає явні кроки; `reasoning` — мету й критерії завершення. Для Ollama `num_predict` відповідає вихідному ліміту, а usage береться з реальних `prompt_eval_count` та `eval_count`. Якщо usage відсутнє, використовується оцінка за символами. API cost Ollama — 0 USD (електроенергія/обладнання не оцінюються). Mock-лічильники синтетичні й використовуються лише в unit-сценаріях.

## Матеріали

- [Архітектура, потоки та карта файлів](docs/lab4-architecture.md).
- [Тестування](docs/lab4-testing.md).
- [Матеріали для Word і скриншотів](docs/lab4-report-materials.md).

`services/` і `shared/` — базова система ЛР2/ЛР3; `integrations/` — нова ЛР4. У `docs/` збережені також історичні матеріали попередніх робіт; їхні адреси й результати стосуються попередніх версій. Для поточної копії користуйтеся `lab4-*` та портом 8280.

Зупинка: `docker compose down`. Без `-v` дані лишаються у власних volumes. Для демонстрації попередніх версій зупиніть ЛР4 та запускайте потрібну папку окремо: старі gateway можуть бачити контейнери інших Compose-проєктів. Gateway ЛР4 обмежений label свого проєкту.
