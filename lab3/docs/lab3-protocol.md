# Лабораторна робота 3 Розподілені транзакції через SAGA у BudgetFlow

Цей матеріал містить опис реалізації, команди для демонстрації та перелік доказів для протоколу Word. Використовується наявний проєкт `E:\labs\ISOS\lab3`, варіант 14. Мета демонстрації — показати не лише доставку події, а реальний відкат створеної операції та відновлення узгодженості незалежних баз.

## Мета роботи

Дослідити Transactional Outbox і реалізувати SAGA для створення фінансової операції між Transaction, Budget та Analytics Service. Забезпечити виявлення відмови споживача, компенсацію, ідемпотентність та відновлення після перезапуску без порушення функціоналу ЛР2.

## Що реалізовано

У Transaction Service додано таблицю `transaction_sagas`, inbox результатів, споживач `transactions.saga-results` і worker перевірки дедлайнів. Операція, початковий запис SAGA та команда в Outbox зберігаються однією SQL-транзакцією. Budget і Analytics committed свої зміни разом із SAGA-відповіддю у власному Outbox.

Коли Budget Service кидає керований виняток, його локальна SQL-транзакція відкочується. Transaction Service виявляє невдачу за `SagaStepFailed` або таймаутом, фізично видаляє створену операцію та публікує `TransactionCompensated` з версією 2. Обидва споживачі записують tombstone, оновлюють свої фінансові результати й підтверджують компенсацію. Лише після цього SAGA має стан `compensated`.

Звичайні маршрути ЛР2 залишено для попередніх сценаріїв. Новий маршрут `POST /api/transactions/sagas` повертає 202, а `GET /api/transactions/sagas/:sagaId` дозволяє простежити завершення розподіленої операції.

## Підготовка до демонстрації

Запустити Docker Desktop у режимі Linux containers. У PowerShell виконати:

```powershell
cd E:\labs\ISOS\lab3
docker compose up -d --build --scale transaction-service=3 --wait --wait-timeout 180
docker compose ps
```

Очікується 10 контейнерів зі статусом healthy: п'ять мікросервісів, включно з трьома репліками Transaction Service, PostgreSQL, RabbitMQ та Traefik. Наявний `.env` ЛР2 використовується без скидання даних.

У другому терміналі того самого каталогу відкрити логи:

```powershell
docker compose logs -f transaction-service budget-service analytics-service
```

За потреби відкрити RabbitMQ Management на `http://localhost:15672`. Облікові дані беруться з локальних `RABBITMQ_USER` і `RABBITMQ_PASSWORD` у `.env`.

## Успішний сценарій

```powershell
.\scripts\saga-demo.ps1 -Scenario success
```

Скрипт створює нового користувача, бюджет 1000.00 та SAGA-витрату 850.00. Очікується `succeeded`, обидва учасники в `completedSteps`, витрати 850.00 у Budget і Analytics та наявна операція у Transaction Service. Залишок бюджету становить 150.00, використання — 85.00%.

У логах простежити `Saga started`, `Event published`, `Event received`, `Saga result processed`. Пояснити, що підтвердження broker publisher confirm означає прийняття повідомлення RabbitMQ, а `SagaStepSucceeded` означає успішний SQL commit конкретного учасника. Це різні підтвердження.

## Керована помилка споживача

```powershell
.\scripts\saga-demo.ps1 -Scenario failure
```

Скрипт спочатку створює звичайну витрату 100.00 і чекає її появи в обох проєкціях. Потім створює SAGA-витрату 850.00 з `failureMode=reject`. Budget Service виконує запис проєкції й перерахунок у SQL-транзакції, кидає виняток, а helper виконує ROLLBACK. Окрема транзакція зберігає невдачу та `SagaStepFailed` у Outbox; оригінальна команда відхиляється до DLQ.

Очікуваний результат:

| Показник | До SAGA | Після компенсації |
|---|---|---|
| Попередня операція 100.00 | Існує | Існує |
| Нова операція 850.00 | Ще не створена | Видалена з transactions |
| Витрати Budget | 100.00 | 100.00 |
| Витрати Analytics | 100.00 | 100.00 |
| Кількість операцій Analytics | 1 | 1 |
| Стан SAGA | — | compensated |
| Компенсацію підтвердили | — | Budget та Analytics |

У логах знайти `Budget local transaction rolled back after controlled failure`, `Saga source transaction deleted; compensation queued` і фінальний `Saga result processed` зі станом `compensated`.

У RabbitMQ Management відкрити `Queues and Streams` → `budgetflow.dead`. Через Get messages переглянути оригінальний `TransactionCreated` із потрібним `data.sagaId`; у `x-death` вказано `budget.transactions`. Для огляду використовувати режим повторного повернення повідомлень у чергу. Не очищати DLQ перед перевіркою: там можуть бути записи попередніх лабораторних тестів.

## Таймаут без повідомлення про невдачу

```powershell
.\scripts\saga-demo.ps1 -Scenario timeout
```

Budget так само відкочує невдалий запис, але не публікує `SagaStepFailed`. Поки дедлайн не сплив, скрипт показує реальний проміжний стан: Analytics уже містить 950.00, Budget містить 100.00, SAGA очікує відповідь. При стандартному `SAGA_TIMEOUT_MS=15000` Transaction Service виявляє прострочений запис у PostgreSQL і запускає компенсацію. Фінальний стан повертається до 100.00 в обох проєкціях, причина — `timeout`.

Це демонструє eventual consistency: тимчасово локальні дані можуть відрізнятися, але після завершення компенсації вони узгоджені. Сканер дедлайнів не залежить від таймера, збереженого лише в пам'яті Node.js.

Усі три сценарії разом:

```powershell
.\scripts\saga-demo.ps1
```

Файл `.runtime/saga-demo.json` містить реальні `userId`, `sagaId`, `transactionId`, стан до та після операції. Наступний запуск скрипта перезаписує цей файл своїми результатами й створює нових демонстраційних користувачів.

## Ручне підтвердження через API

Після сценарію failure або timeout:

```powershell
$runs = Get-Content .runtime/saga-demo.json -Raw | ConvertFrom-Json
$run = @($runs)[0]
Invoke-RestMethod "http://localhost:8080/api/transactions/sagas/$($run.saga.sagaId)" | ConvertTo-Json -Depth 10
Invoke-RestMethod "http://localhost:8080/api/budgets/$($run.userId)/2026-10"
Invoke-RestMethod "http://localhost:8080/api/analytics/summary?userId=$($run.userId)&month=2026-10"
```

GET `http://localhost:8080/api/transactions/TRANSACTION_ID` для компенсованої нової операції повертає **404**. Це очікуваний доказ фізичного видалення, а не помилка демонстрації. Snapshot у журналі SAGA зберігається як аудит і не враховується у фінансових підсумках.

Для Postman є окрема колекція `docs/BudgetFlow-LR3.postman_collection.json`. Змінна `failureMode` визначає режим: `none`, `reject` або `timeout`. Колекція спочатку створює попередню витрату 100.00 в усіх режимах, тому при успіху підсумок становить 950.00, при компенсації — 100.00. Запит статусу потрібно повторювати до кінцевого стану.

## Автоматизовані перевірки

Node.js 24+ потрібен на хості лише для розширених Node.js-тестів. У наданій робочій копії залежності вже встановлені; на іншій машині виконати `npm ci`.

```powershell
npm run check
npm test
npm run test:integration
npm run test:saga
.\scripts\smoke-test.ps1
.\scripts\demo.ps1
.\scripts\scale-test.ps1 -SkipScale
npm run test:resilience
```

Виконувати набори послідовно. `test:saga` зупиняє всі три Transaction-репліки в тесті відновлення й запускає їх назад у `finally`. `test:resilience` тимчасово зупиняє інші залежності. На час цих перевірок не запускати паралельно демонстраційні запити.

Перевіряються успіх, явна помилка, таймаут, справжній DELETE, збереження попередньої операції, tombstones версії 2, DLQ, атомарність бізнес-запису й Outbox, повтор компенсації з тим самим та новим eventId, запізнілий create і відновлення після перезапуску producer-реплік.

## Матеріали для скриншотів

1. Структура файлів у VS Code: `saga-service.mjs`, `saga-repository.mjs`, `tests/saga`, `saga-demo.ps1`.
2. `docker compose ps` із трьома Transaction-репліками.
3. Вивід успішного сценарію зі станом succeeded.
4. Лог винятку Budget і відкату SQL-транзакції.
5. Оригінальне повідомлення в `budgetflow.dead` з `sagaId` та `x-death`.
6. GET SAGA зі станом compensated і двома compensatedSteps.
7. Витрати Budget та Analytics, повернуті до 100.00, і GET видаленої операції з 404.
8. Проміжний стан timeout 950.00 проти 100.00 та фінальна компенсація з причиною timeout.
9. Підсумок автоматизованих тестів та розподіл 30 запитів між трьома репліками.

Підписи для протоколу: «Створення фінансової операції та запуск SAGA», «Відмова локальної транзакції Budget Service», «Dead Letter Queue для невдалої команди», «Підтверджена компенсація обох проєкцій», «Відновлення узгодженості фінансових даних».

## Висновок для протоколу

У наявній мікросервісній системі BudgetFlow реалізовано SAGA для створення фінансової операції. Transactional Outbox забезпечує атомарний запис локальних змін і вихідного повідомлення, а підтвердження учасників дозволяють визначити результат розподіленої операції. При керованій помилці споживача або перевищенні збереженого дедлайну виконується компенсаційне видалення джерельної операції та усунення її ефекту з проєкцій Budget і Analytics. Ідемпотентність забезпечено журналом SAGA, inbox-перевірками, блокуваннями й версіями. Попередні операції та функціонал ЛР2 збережено.

## Відповіді на контрольні питання

**CQRS.** Команди змінюють стан, а запити читають окрему модель. У BudgetFlow Transaction Service є джерелом фінансових записів, а Analytics зберігає власну модель читання, оновлювану подіями. Це дозволяє розвивати запис і звітність окремо, але потребує врахування затримки узгодження. [Microsoft CQRS](https://learn.microsoft.com/en-us/azure/architecture/patterns/cqrs).

**Оркестрація та хореографія.** При оркестрації координатор визначає кроки й компенсації. При хореографії сервіси реагують на події інших сервісів без єдиного керівника бізнес-процесу. SAGA ЛР3 має координатор у Transaction Service; звичайний подієвий ланцюжок ЛР2 залишається хореографією. [SAGA pattern](https://microservices.io/patterns/data/saga.html).

**Брокер і visibility timeout.** Брокер приймає повідомлення, маршрутизує їх до черг і передає споживачам. Visibility timeout у брокерах відповідного типу — час, коли отримане повідомлення тимчасово приховане від інших споживачів до видалення/підтвердження. У RabbitMQ AMQP 0-9-1 ця реалізація використовує unacknowledged deliveries, manual ack/nack і повернення непідтверджених повідомлень при закритті каналу; окремо існує delivery acknowledgement timeout. Дедлайн SAGA — ще інший, бізнесовий timeout у PostgreSQL. [RabbitMQ consumers](https://www.rabbitmq.com/docs/consumers).

**Гарантії доставки.** At most once допускає втрату без повторної доставки. At least once допускає дублікати й вимагає ідемпотентності. У BudgetFlow використано at least once з publisher confirms, manual ack і повторними підключеннями; один бізнес-ефект забезпечують дедуплікація та SQL-транзакції. Глобальна гарантія exactly once не заявляється. [RabbitMQ reliability](https://www.rabbitmq.com/docs/reliability).

**Optimistic і pessimistic locking.** Оптимістичний підхід виявляє конфлікт через версію і відхиляє застаріле оновлення. Песимістичний блокує конкурентний доступ до завершення транзакції. Тут версії захищають проєкції, а `FOR UPDATE`, `SKIP LOCKED` та advisory locks координують зміни рядків, SAGA й бюджетів. [PostgreSQL locks](https://www.postgresql.org/docs/17/explicit-locking.html).

**Transactional Outbox.** Бізнес-дані й повідомлення зберігаються разом у локальній SQL-транзакції. Фоновий publisher надсилає повідомлення й позначає його опублікованим тільки після broker confirm. Збій між confirm і SQL commit може дати повтор, тому споживач має бути ідемпотентним. Сам Outbox не виконує бізнес-компенсацію.

**SAGA.** Послідовність локальних транзакцій із явними компенсаційними операціями при невдачі. Компенсація є новою транзакцією, яка усуває бізнес-ефект попередньої; вона повинна допускати повтор. У BudgetFlow це DELETE джерельної операції та версійні tombstones у двох проєкціях. [SAGA pattern](https://microservices.io/patterns/data/saga.html).
