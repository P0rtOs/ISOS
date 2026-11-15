# Архітектура BudgetFlow

Цей документ описує основу ЛР2. Доповнення ЛР3, журнал SAGA, відповіді учасників і компенсаційний шлях описані в [lab3-analysis.md](lab3-analysis.md). Поточний проєкт використовує ту саму інфраструктуру; Analytics також має Outbox для надійних SAGA-відповідей.

## Контексти та дані

| Сервіс | Bounded Context | Власна БД | Дані |
|---|---|---|---|
| User | Identity & User Management | `users_db` | Ім'я, нормалізований унікальний email |
| Transaction | Transaction Management | `transactions_db` | Категорії, операції, версії, Outbox |
| Budget | Budget Management | `budgets_db` | Місячні ліміти, проєкція операцій, оброблені події, Outbox |
| Analytics | Analytics & Reporting | `analytics_db` | Власна проєкція, оброблені події |
| Notification | Допоміжний | `notifications_db` | Ідемпотентні записи сповіщень |

Кожна БД має окрему роль і окремий пароль. `CONNECT` для `PUBLIC` відкликано; сервіс не має прав підключатися до інших чотирьох баз. Взаємодія відбувається через HTTP або AMQP. Один фізичний контейнер PostgreSQL зменшує інфраструктуру, зберігаючи логічну ізоляцію.

```mermaid
flowchart LR
  C[Клієнт / PowerShell / Postman] --> G[Traefik :8080]
  G --> U[User Service]
  G --> T[Transaction Service × 3]
  G --> B[Budget Service]
  G --> A[Analytics Service]
  G --> N[Notification Service]
  T -->|HTTP: перевірка userId| U
  T -->|Outbox + publisher confirms| R[RabbitMQ topic: budgetflow.events]
  R -->|budget.transactions| B
  R -->|analytics.transactions| A
  B -->|Outbox: бюджетні події| R
  R -->|notifications.budget| N
  U --> UD[(users_db)]
  T --> TD[(transactions_db)]
  B --> BD[(budgets_db)]
  A --> AD[(analytics_db)]
  N --> ND[(notifications_db)]
```

## Оркестрація та Service Discovery

Docker Compose створює мережу, іменовані томи й незалежні контейнери, визначає залежності за `service_healthy`, restart policy та кількість реплік. Це інфраструктурна оркестрація. Вбудовані повторні спроби ініціалізації схеми враховують затримку доступності PostgreSQL. Схема змінюється під advisory lock, тому три репліки не виконують DDL одночасно.

Docker DNS резолвить `user-service`, `postgres`, `rabbitmq` у внутрішні адреси контейнерів. Transaction Service бере URL із `USER_SERVICE_URL=http://user-service:3000`; IP у коді відсутні. Traefik Docker Provider читає labels і Docker events та автоматично оновлює маршрути й пул реплік у спільній мережі. Префікси `/api/...` зберігаються, `loadbalancer.server.port=3000` задано явно. Опублікований порт реплікам не потрібний.

`/health` є readiness: HTTP 200 лише за доступної БД та, де потрібно, підключеного AMQP-каналу з оголошеною топологією. Docker healthcheck та Traefik healthcheck виключають неготові інстанси з пулу. `/live` відповідає, доки працює HTTP-процес.

Офіційна документація: [Traefik Docker Provider](https://doc.traefik.io/traefik/reference/install-configuration/providers/docker/), [Compose startup order](https://docs.docker.com/compose/how-tos/startup-order/).

## Синхронний шлях створення

```mermaid
sequenceDiagram
  participant C as Клієнт
  participant G as Traefik
  participant T as Transaction Service
  participant U as User Service
  participant DB as transactions_db
  participant R as RabbitMQ
  C->>G: POST /api/transactions
  G->>T: Той самий шлях і JSON
  T->>T: Перевірка полів, суми, категорії
  T->>U: GET /api/users/:id через Docker DNS
  U-->>T: 200 / 404 / помилка залежності
  T->>DB: BEGIN; INSERT transaction; INSERT outbox; COMMIT
  T-->>C: 201 + операція
  T->>R: Фоновий publisher: TransactionCreated
  R-->>T: Publisher confirm
  T->>DB: Позначення outbox.published_at
```

HTTP-виклик має timeout 3 секунди. `404` користувача повертається клієнту без запису операції. Мережева помилка/timeout перетворюється на `503`; неуспішна відповідь User Service — `502`. Початок, результат і помилки виклику логуються з `requestId`.

Відповідь `201` означає, що операція та подія збережені в БД. Подія може бути доставлена трохи пізніше. Якщо брокер тимчасово недоступний, Outbox лишається в БД. Gateway у цей час може виключити сервіс за readiness; внутрішній API все одно здатний атомарно зберегти операцію й Outbox. Саме це перевіряє `test:resilience`.

## Подієва хореографія

Після збереження Transaction Service не викликає Budget або Analytics. Кожен споживач незалежно реагує на доменні події та зберігає власні результати. Budget публікує нові події, на які реагує Notification. Це хореографія бізнес-процесу: центрального оркестратора цього ланцюжка немає.

| Routing key | eventType | Черги |
|---|---|---|
| `transaction.created` | `TransactionCreated` | `budget.transactions`, `analytics.transactions` |
| `transaction.updated` | `TransactionUpdated` | ті самі |
| `transaction.deleted` | `TransactionDeleted` | ті самі |
| `budget.threshold.reached` | `BudgetThresholdReached` | `notifications.budget` |
| `budget.limit.exceeded` | `BudgetLimitExceeded` | `notifications.budget` |

Exchange `budgetflow.events` має тип `topic`, є durable. Перші дві черги підписані на `transaction.*`, третя — на два конкретні бюджетні ключі. Кожна отримує окрему копію події. Усі bindings створюються перед першою публікацією, щоб порядок запуску споживачів не спричиняв втрат.

```json
{
  "eventId": "7b024387-9c95-45cb-b770-63b67bed5132",
  "eventType": "TransactionCreated",
  "source": "transaction-service",
  "occurredAt": "2026-10-22T12:00:00.000Z",
  "data": {
    "transactionId": "7521526d-fbbe-4d47-b084-1ed8b5eb4ad0",
    "userId": "5768ac6c-8764-4d14-b5ce-83120f057201",
    "version": 1,
    "type": "expense",
    "amount": "850.00",
    "currency": "UAH",
    "categoryId": "food",
    "date": "2026-10-22",
    "description": "Groceries"
  }
}
```

Update містить повний новий стан і збільшену версію. Delete містить останній стан зі збільшеною версією: споживачі встановлюють `deleted=true`. Бюджетна подія містить `budgetId`, `userId`, `month`, `currency`, `spent`, `totalLimit`, `usagePercent`, `threshold`.

## Узгодженість і доставка

1. SQL-транзакція записує операцію та Outbox разом. Для оновлення/видалення `SELECT ... FOR UPDATE` серіалізує зміни одного запису й забезпечує монотонну версію.
2. Фоновий publisher вибирає Outbox через `FOR UPDATE SKIP LOCKED`. Репліки не забирають один pending-запис одночасно. Публікація persistent, використовується confirm channel. `published_at` встановлюється після підтвердження брокера.
3. Втрата процесу між confirm і SQL commit може спричинити повторну доставку. Це очікувана семантика **at least once**.
4. Budget і Analytics атомарно записують `processed_events` та локальну проєкцію. `eventId` відсікає дублікати; upsert приймає тільки більшу `version`. Tombstones не дозволяють старій події відновити видалену операцію. Між репліками порядок подій не гарантується; перевірка версії зберігає остаточний стан.
5. Budget бере advisory lock за `userId`, оновлює власну проєкцію й перераховує всі бюджети цього користувача. Це покриває перенесення операції між місяцями, зміну типу й видалення. Бюджет, створений після надходження подій, використовує вже накопичену проєкцію.
6. Порогові прапорці та бюджетний Outbox змінюються в тій самій транзакції. На пороги 80%, 100% та перевищення 100% припадає по одній події за життя бюджету. Дохід не входить у суму витрат. Перевищення ліміту не блокує запис.
7. Notification має `UNIQUE(event_id)` і додатковий ключ `(user_id,month,event_type,threshold)`. Повторні повідомлення не створюють дублікатів.
8. Manual ack надсилається після успішного commit. Тимчасова помилка БД спричиняє nack/requeue з паузою. AMQP-з'єднання й канали автоматично відновлюються. Некоректні повідомлення відправляються до durable `budgetflow.dead` через `budgetflow.events.dead` для діагностики.

Суми зберігаються в `NUMERIC(12,2)`; агрегати — у розширеному `NUMERIC(24,2)`. Формули витрат, залишку та відсотка виконує PostgreSQL. NUMERIC і DATE повертаються JavaScript як рядки. Перевірка додатності використовує BigInt копійок, без неточної арифметики `Number`.

Офіційна документація: [RabbitMQ acknowledgements та publisher confirms](https://www.rabbitmq.com/docs/confirms), [PostgreSQL numeric types](https://www.postgresql.org/docs/17/datatype-numeric.html).

## Навчальні обмеження

Outbox зменшує ризик втрати між SQL-записом та публікацією, але не забезпечує глобальної транзакції між сервісами. Проєкції узгоджуються асинхронно. Тимчасово пропущений проміжний стан при доставці новішої версії раніше за старішу не відновлюється як окремий історичний поріг. Немає Event Sourcing, distributed tracing, міграцій версій схеми, авторизації, автоматичного очищення історії, HA чи резервного копіювання. Система призначена для демонстрації в локальній мережі Docker.
