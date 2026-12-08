# Архітектура ЛР4

## Вихідна система та зміни

Основою є копія ЛР3. User перевіряється синхронним HTTP-викликом Transaction Service. Операція та outbox-запис зберігаються однією PostgreSQL-транзакцією; publisher із broker confirms передає подію RabbitMQ. Budget, Analytics та Notification підтримують проєкції, дедуплікацію й версійність. SAGA використовує збережені дедлайни, підтвердження учасників та компенсаційне видалення операції. Цей механізм збережено.

Нові компоненти викликають лише REST API через один `BudgetFlowClient`. Вони не підключаються до БД і не публікують RabbitMQ-події. Для точного очікування eventual consistency у копію Budget та Analytics додано read-only маршрути:

- `GET /api/budgets/projections/:transactionId?userId=UUID`;
- `GET /api/analytics/projections/:transactionId?userId=UUID`.

Вони читають `transactionId`, `userId`, `version`, `deleted` із наявної `transaction_projection`; нових таблиць немає. Клієнт очікує обидві квитанції саме для створеної операції, потім читає підсумки. Збільшення суми іншою конкурентною операцією не підтвердить цей запис. Таймаут після POST повертає квитанцію з `ready:false`; повторне створення не виконується.

```mermaid
flowchart LR
  Operator[Оператор] --> LLM[Function Calling Client]
  Model[Локальна Ollama / Qwen3 4B] <--> LLM
  MCPClient[MCP Client / Inspector] --> MCP[MCP HTTP або stdio]
  A2AClient[A2A Client] --> Producer[Producer]
  Producer -->|A2A SDK| Consumer[Consumer]
  LLM --> Registry[Tool Registry та ApprovalStore]
  MCP --> Registry
  Producer --> Registry
  Consumer --> Registry
  Registry --> REST[BudgetFlowClient]
  REST --> Gateway[Traefik]
  Gateway --> Services[5 REST-сервісів]
  Services --> DB[(PostgreSQL)]
  Services <--> Broker[RabbitMQ / Outbox / DLQ / SAGA]
```

## Function Calling

Основний `OllamaModelAdapter` викликає локальну `/api/chat` через native fetch без нових залежностей. Він перетворює шість описів функцій у стандартні Ollama tools та історію в ролі system/user/assistant/tool. Відповідь `message.tool_calls` нормалізується у спільний формат function_call із call_id; обрані моделлю ім'я й аргументи проходять незмінений Tool Registry. Жодного сценарного плану або підстановки tool decisions в adapter немає.

`num_predict` задає максимальний output, `num_ctx` — розмір контексту, `think:false` вимикає приховані міркування у відповіді, stream вимкнений. Справжній usage береться з `prompt_eval_count`/`eval_count`; загальний bounded loop продовжує контролювати всі ліміти. Truncated відповідь (`done_reason=length`) не виконується. Недоступна Ollama дає явну помилку без cloud/mock fallback. Успадкований OpenAI adapter лишився для сумісності й не використовується безкоштовною демонстрацією.

| Tool | Фіксований REST-маршрут |
|---|---|
| `get_user` | `GET /api/users/:userId` |
| `list_transactions` | `GET /api/transactions?userId=...&month=...` |
| `create_transaction` | `POST /api/transactions`, потім квитанції проєкцій |
| `get_budget` | `GET /api/budgets/:userId/:month` |
| `get_analytics` | `GET /api/analytics/summary?userId=...&month=...` |
| `get_notifications` | `GET /api/notifications?userId=...&month=...` |

Mock adapter залишено для unit-перевірок оркестрації та лімітів. Основний HTTP-сценарій та `test:lab4:ollama` використовують справжню Qwen3: модель повинна сама прочитати бюджет, створити точну погоджену витрату і повторно прочитати бюджет та аналітику. Після цього операторський verifier перевіряє одну операцію в БД Transaction Service й відповідні записи Budget/Analytics. SQL verifier не доступний моделі як tool.

## Ізоляція локальної моделі

Окремий сервіс `ollama/ollama:0.40.19` не має published ports і підключений тільки до Docker-мережі `inference`. Цю мережу також має `llm-client`; бізнес-сервіси залишаються в `backend`. `OLLAMA_NO_CLOUD=1` забороняє cloud inference. Мережа дає Ollama вихід до офіційного registry для початкового завантаження ваг; inbound доступ через host-порт відсутній. `OLLAMA_HOST=0.0.0.0:11434` стосується мережевого namespace контейнера й не відкриває Windows API-порт.

`compose.gpu.yaml` додає NVIDIA GPU; базовий Compose працює на CPU. Основний PowerShell startup автоматично вибирає GPU, підтримує `-CpuOnly`, перевіряє наявність моделі та tools capability й використовує persistent volume. Вже завантажені ваги не потребують registry-запиту. Конфігурація adapter дозволяє лише локальні origin та відхиляє cloud-tag. На цьому комп'ютері використовується Qwen3 4B Q4_K_M і RTX 3060 12 ГБ; це локальне обчислення без API-кредитів.

Non-reasoning prompt задає послідовність: визначити користувача й місяць, прочитати дані, виконати погоджений запис, перечитати підсумки, надати факти. Reasoning prompt задає мету, мінімізацію викликів та критерії завершення. Обидва мають однакові правила доступу і не запитують прихованих міркувань. Приклад для обох: «Покажи бюджет за 2026-10». Для запиту «Створи витрату 250 грн і покажи підсумок» оператор окремо видає точне погодження. Перемикання — `LLM_PROMPT_MODE`; модель задається через `OPENAI_MODEL`.

## Дозволи та guardrails

Bearer token належить довіреному оператору. `X-BudgetFlow-User` фіксує scope, кожний tool звіряє з ним `userId`. Модель не отримує bearer token і не змінює заголовки, маршрути чи конфігурацію.

Для запису оператор передає точну операцію в `POST /approvals` відповідного сервісу. Одноразовий `approvalId` прив'язаний до користувача й усіх фінансових полів, діє 5 хвилин і резервується **до** POST. Зміна суми чи повторне використання відхиляються. Grants LLM/MCP/Producer не взаємозамінні. Модель не має tool для погоджень, видалення, SQL, shell чи довільного URL.

Strict Zod-схеми відхиляють невідомі поля; дати перевіряються календарно, кошти — decimal string. Результат tool позначений як untrusted і залишається результатом функції. Додатковий фільтр очевидного викрадення секретів не замінює структурних обмежень. Негативні тести містять пряму ін'єкцію, шкідливий текст профілю та adapter, який намагається обійти правила.

JSON body обмежений 32 KiB, історія й результати — конфігурацією. Діють REST/LLM/A2A timeout, ліміти кроків і токенів; при перевищенні повертається `limited`, причина та trace виконаних дій. Секрети очищаються, помилки не містять stack/provider dump, логи містять назви tools та статуси без фінансових аргументів і токенів доступу.

## MCP

Використані офіційні пакети MCP v2 `@modelcontextprotocol/server`, `client`, `node`. `McpServer` реєструє шість tools. Результати містять `content` і `structuredContent`; відмови — `isError` або стандартну протокольну помилку схеми.

Resources: `budgetflow://monthly-budget/{userId}/{month}` та `budgetflow://monthly-analytics/{userId}/{month}`. Prompts: `monthly-budget-review`, `register-expense`. Tools, resources і prompts обмежені вибраним користувачем.

Основний транспорт — Streamable HTTP `/mcp`, JSON response mode без mid-call notifications. Stdio використовує той самий реєстр; stdout містить лише протокол, логи — stderr. Для stdio задається `LAB4_STDIO_USER_ID`; необов'язковий `LAB4_STDIO_APPROVAL_JSON` видає точне погодження й друкує його ID у stderr. Stdio pipe — довірена локальна межа.

`scripts/lab4-inspector.ps1` генерує session config із токеном в ignored `.runtime`. CLI реально виконує list/read/write/resources/prompts і негативний виклик; `-Web` використовує цей config для інтерфейсу.

## A2A

Обидва агенти використовують `@a2a-js/sdk`: Agent Card, JSON-RPC, `DefaultRequestHandler`, `InMemoryTaskStore`, executor та artifact. Producer має `create_expense`, `get_transaction`; Consumer — `inspect_transaction`, `review_budget`. Cards описують протокол 1.0, bearer security, JSON input/output і відсутність streaming/push.

```mermaid
sequenceDiagram
  participant C as A2A Client
  participant P as Producer
  participant R as BudgetFlow REST
  participant A as Consumer
  C->>P: sendMessage(create_expense, approvalId)
  P->>R: POST transaction; await exact projections
  R-->>P: receipt
  P->>A: SDK sendMessage(inspect_transaction)
  A->>R: transaction, budget, analytics
  R-->>A: observed data
  A-->>P: completed task + artifact
  P-->>C: completed task + child task ID
```

Стани: submitted → working → completed або failed. SDK `getTask` повертає збережений task. Consumer перевіряє належність операції та поріг 80% через цілі копійки без похибки float.

A2A executors виконують детерміновані skills без окремого платного LLM всередині. A2A забезпечує обмін завданнями, Function Calling — природну мову й вибір функцій. Якщо Consumer недоступний після запису, Producer повертає failed із ID збереженої операції. Це не запускає SAGA і не називається відкатом; повторне списання тим самим grant заборонене.

## Карта файлів для захисту

| Файл / каталог | Відповідальність |
|---|---|
| `integrations/shared/schemas.mjs` | strict аргументи та фінансові схеми |
| `integrations/shared/tool-registry.mjs` | allowlist, dispatch, права, очищення, логи |
| `integrations/shared/rest-client.mjs` | один REST adapter, очікування проєкцій |
| `integrations/shared/permissions.mjs` | grants і scope |
| `integrations/shared/config.mjs`, `http.mjs` | ліміти, auth, body/host/origin validation |
| `integrations/llm-client/agent.mjs` | цикл model → tool → model |
| `integrations/llm-client/adapters.mjs`, `prompts.mjs` | вибір adapter, mock unit-сценарії, два prompting режими |
| `integrations/llm-client/ollama-adapter.mjs` | локальний /api/chat, перетворення історії та реальних tool calls |
| `scripts/lab4/prepare-ollama.mjs` | reuse/download ваг, перевірка tools, metadata моделі |
| `scripts/lab4/ollama-scenario.mjs`, `verify-financial-state.mjs` | справжній natural-language chain та SQL-звірка трьох сервісів |
| `integrations/mcp-server/registry.mjs` | MCP tools/resources/prompts |
| `integrations/mcp-server/http-server.mjs`, `stdio.mjs` | MCP transports |
| `integrations/shared/a2a-server.mjs`, `a2a-client.mjs`, `a2a-messages.mjs` | SDK transport, lifecycle та повідомлення |
| `integrations/a2a-producer/server.mjs` | створення операції та виклик Consumer |
| `integrations/a2a-consumer/server.mjs` | перевірка бюджету й аналітики |
| `tests/lab4/` | unit, integration, recovery, opt-in live |
| `scripts/lab4/`, `scripts/lab4-*.ps1` | демонстрації й JSON-докази |
| `compose.yaml`, `integrations/Dockerfile` | чотири нові сервіси |

## Практичні межі

Grants і A2A tasks зберігаються в пам'яті одного процесу; restart скидає їхню історію. Фінансові дані й SAGA зберігаються в PostgreSQL. Це локальна конфігурація без production identity provider. При невизначеному мережевому результаті POST немає автоматичного retry: оператор перевіряє список операцій. Текстовий фільтр не гарантує усунення всіх prompt injection; виконання обмежують схеми, scope, погодження й доступні API. Локальна LLM потребує RAM/VRAM і часу; інша модель або CPU можуть змінити швидкість і вибір tools. Результати конкретних запусків наведені у звіті тестування.

## Джерела

- [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling).
- [MCP TypeScript SDK v2: HTTP](https://ts.sdk.modelcontextprotocol.io/v2/serving/http.md).
- [Офіційний A2A JavaScript SDK](https://github.com/a2aproject/a2a-js).
- [Офіційний MCP Inspector](https://github.com/modelcontextprotocol/inspector).
- [Ollama tool calling](https://docs.ollama.com/capabilities/tool-calling) та [chat API](https://docs.ollama.com/api/chat) — формати tools/messages і usage.
- [Qwen3 4B](https://ollama.com/library/qwen3:4b-instruct-2507-q4_K_M) — локальна модель з підтримкою tools.
- [Ollama Docker](https://docs.ollama.com/docker) — локальне GPU-розгортання.

Точні версії зафіксовані в `package.json` і `package-lock.json`; реалізацію звірено з локальними типами встановлених SDK та справжніми протокольними запитами.
