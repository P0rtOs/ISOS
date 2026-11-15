# BudgetFlow — лабораторні роботи №2 та №3, варіант №14

Локальна мікросервісна система реєстрації доходів і витрат щомісячного бюджету. Реалізує оркестрацію Docker Compose, синхронний HTTP-виклик, Service Discovery, подієву хореографію RabbitMQ та масштабування Transaction Service.

Для ЛР3 цей самий проєкт доповнено SAGA зі справжнім SQL-відкатом споживача, компенсаційним видаленням джерельної операції та підтвердженнями від Budget і Analytics. Дані й сценарії ЛР2 збережено.

## ЛР3 SAGA

```powershell
docker compose up -d --build --scale transaction-service=3 --wait --wait-timeout 180
.\scripts\saga-demo.ps1
```

Скрипт показує успіх, керовану помилку та таймаут. У невдалих сценаріях попередня витрата 100.00 зберігається, нова 850.00 фізично видаляється з `transactions`, а Budget і Analytics повертаються до 100.00. Результат зберігається у `.runtime/saga-demo.json`. Можна виконувати окремо: `-Scenario success`, `-Scenario failure`, `-Scenario timeout`.

Нові маршрути:

| Метод | Шлях | Результат |
|---|---|---|
| POST | `/api/transactions/sagas` | HTTP 202, `sagaId`, `transactionId`, початковий стан |
| GET | `/api/transactions/sagas/:sagaId` | Стан, учасники, дедлайн, причина компенсації та snapshot |

POST приймає ті самі фінансові поля, що звичайна операція, та необов'язковий `failureMode`: `none`, `reject`, `timeout`. `reject` справді кидає виняток у Budget Service, відкочує його SQL-транзакцію й надсилає `SagaStepFailed`. `timeout` так само відкочує транзакцію, але не надсилає відповідь; компенсацію запускає збережений дедлайн. В обох випадках оригінальна команда надходить у DLQ для діагностики. Звичайний API ЛР2 не активує ці помилки.

`pending` → `succeeded` після підтвердження обох учасників; або `pending` → `compensating` → `compensated` після фактичного видалення джерела й підтвердження компенсації обома учасниками. HTTP 202 не означає успішного завершення SAGA. Поки вона pending, PATCH/DELETE цієї операції повертають 409. Після успіху звичайний CRUD доступний.

Конфігурація: `SAGA_TIMEOUT_MS=15000`, `SAGA_DEMO_FAILURES_ENABLED=true` для локальної демонстрації. Змінні мають defaults у Compose; наявний `.env` ЛР2 працює без перезаписування паролів. `SAGA_DEMO_FAILURES_ENABLED=false` вимикає навмисні відмови. Нових контейнерів і портів не додано.

```powershell
npm test
npm run test:saga
```

SAGA-тести додатково перевіряють SQL-атомарність Outbox, DLQ, збереження попередньої витрати, повтор компенсації й запізнілий create, захист pending-операції та відновлення після зупинки всіх трьох producer-реплік довше за дедлайн. Під час `test:saga` короткочасно зупиняється Transaction Service у тесті відновлення; тому виконуйте цей набір окремо від інших сценаріїв.

- [Аналіз коду та обрана архітектура](docs/lab3-analysis.md)
- [Інструкція демонстрації та текст для Word-протоколу](docs/lab3-protocol.md)
- [Фактичні результати перевірок ЛР3](docs/lab3-verification.md)

## Запуск на Windows

Потрібні Docker Desktop у режимі **Linux containers**, Docker Compose V2 та Windows PowerShell 5.1 або PowerShell 7. Для розширених Node.js-тестів потрібен Node.js 24+. Сервери й PowerShell-демонстрація працюють без Node.js на хості.

Відкрийте цей каталог у VS Code. У PowerShell у корені `lab3`:

```powershell
.\scripts\setup.ps1
docker compose up -d --build --wait --wait-timeout 240
docker compose ps
.\scripts\smoke-test.ps1
.\scripts\demo.ps1
```

`setup.ps1` створює `.env` із випадковими локальними паролями, зберігає наявний файл. `.env` не включається до Git та Docker build context. У наданій робочій копії його вже створено. Якщо локальна політика блокує `.ps1`, можна виконати конкретний скрипт командою `powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup.ps1`.

Перший запуск завантажує зафіксовані образи та встановлює npm-залежності всередині Docker. Ініціалізація створює п'ять баз і п'ять окремих ролей; таблиці створюються сервісами автоматично. Повторний запуск зберігає дані.

| Компонент | Адреса |
|---|---|
| API Gateway | http://localhost:8080 |
| RabbitMQ Management | http://localhost:15672 |
| Traefik Dashboard | http://localhost:8081/dashboard/ |

Логін RabbitMQ та пароль — `RABBITMQ_USER`, `RABBITMQ_PASSWORD` із локального `.env`. Усі опубліковані порти прив'язані до `127.0.0.1`. PostgreSQL, AMQP та порти Node.js доступні тільки всередині Docker-мережі. Dashboard і доступ Traefik до Docker socket призначені для локальної лабораторної.

## Масштабування та перевірка

```powershell
docker compose up -d --build --scale transaction-service=3 --wait
.\scripts\scale-test.ps1 -SkipScale
```

Або `.\scripts\scale-test.ps1` сам запускає масштабування. Скрипт виконує 30 запитів до `/api/transactions/debug/instance`, показує кількість відповідей від кожного hostname й перевіряє спільні операції через **всі три репліки**. Невідповідність очікуванням завершує скрипт помилкою.

У Transaction Service немає `container_name` чи фіксованого host port. Усі репліки працюють із `transactions_db`. Traefik автоматично знаходить репліки через Docker Provider і розподіляє запити між доступними екземплярами стандартним round-robin. Додаткові запити й перевірки здоров'я можуть впливати на видимий розподіл; рівність лічильників не є умовою тесту.

## API

Усі шляхи наведено відносно Gateway. Грошові суми передаються **рядками**, наприклад `"850.00"`. Єдина валюта — UAH. Ідентифікатори користувачів та операцій — UUID.

| Метод | Шлях | Дія |
|---|---|---|
| POST / GET | `/api/users` | Створення / список користувачів |
| GET | `/api/users/:id` | Користувач за UUID |
| POST / GET | `/api/transactions` | Створення / список операцій |
| GET / PATCH / DELETE | `/api/transactions/:id` | Перегляд / зміна / видалення |
| GET | `/api/transactions/debug/instance` | Реальний hostname поточної репліки |
| GET / POST | `/api/categories` | Список / створення категорій |
| POST | `/api/budgets` | Створення місячного бюджету |
| GET | `/api/budgets/:userId/:month` | Стан бюджету |
| GET | `/api/analytics/summary?userId=UUID&month=2026-10` | Місячна статистика |
| GET | `/api/notifications?userId=UUID&month=2026-10` | Сповіщення |
| GET | `/api/{users,transactions,budgets,analytics,notifications}/health` | Readiness через Gateway |

Список операцій підтримує необов'язкові `userId`, `month`. Для сповіщень обидва фільтри також необов'язкові. Для аналітики обидва обов'язкові. Створення повертає `201`, видалення `204`, некоректні дані `400`, відсутній запис `404`, дублювання email/бюджету/категорії `409`, помилка залежності `502`/`503`.

Внутрішні `/health` перевіряють БД та RabbitMQ для сервісів, які його використовують; `/live` перевіряє HTTP-процес. Заголовок `X-Instance-Id` показує репліку в кожній відповіді. `X-Request-Id` відповідає запису у структурованих логах.

### Основний сценарій PowerShell

```powershell
$user = Invoke-RestMethod -Method Post -Uri http://localhost:8080/api/users `
  -ContentType application/json -Body '{"name":"Test User","email":"test@example.com"}'

$body = @{userId=$user.id; month='2026-10'; totalLimit='1000.00'; currency='UAH'} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://localhost:8080/api/budgets -ContentType application/json -Body $body

$body = @{userId=$user.id; type='expense'; amount='850.00'; currency='UAH'; categoryId='food'; date='2026-10-22'} | ConvertTo-Json
$transaction = Invoke-RestMethod -Method Post -Uri http://localhost:8080/api/transactions -ContentType application/json -Body $body

# Проєкції оновлюються асинхронно; готовий demo.ps1 очікує потрібний стан.
Invoke-RestMethod "http://localhost:8080/api/budgets/$($user.id)/2026-10"
Invoke-RestMethod "http://localhost:8080/api/analytics/summary?userId=$($user.id)&month=2026-10"
Invoke-RestMethod "http://localhost:8080/api/notifications?userId=$($user.id)"
```

Очікуваний стан після доставки подій: `spent="850.00"`, `remaining="150.00"`, `usagePercent="85.00"`, одна операція в аналітиці та одне сповіщення про 80%. Для повторних ручних запусків змінюйте email; `demo.ps1` генерує унікальний автоматично та зберігає результат у `.runtime/demo-state.json`.

PATCH приймає `type`, `amount`, `currency`, `categoryId`, `date`, `description`. `userId` і `version` змінювати не можна; версія збільшується автоматично. Базові категорії: `food`, `transport`, `utilities`, `other`. Нова категорія: `{"id":"health","name":"Health"}`.

У `docs/BudgetFlow.postman_collection.json` є готова колекція Postman. Запускайте її послідовно; вона записує створені `userId` і `transactionId` у змінні колекції. Оскільки обробка подій асинхронна, запити стану можна повторити після створення/оновлення.

## Автоматизовані перевірки

Без Node.js на хості:

```powershell
.\scripts\smoke-test.ps1
.\scripts\demo.ps1
.\scripts\scale-test.ps1
```

Повна перевірка з Node.js 24+ та запущеним Docker:

```powershell
npm ci
npm run check
npm test
npm run test:integration
npm run test:scale
npm run test:resilience
```

`test:integration` перевіряє готовність, помилки вхідних даних, унікальність email, відсутнього користувача, подієвий ланцюжок, точність сум, редагування/перенесення між місяцями/видалення, паралельні записи, повторну доставку та старі версії подій. Для replay тест використовує `docker compose exec` і **повторно публікує справжні повідомлення в RabbitMQ**. Бар'єрна подія дозволяє дочекатися обробки попередніх повідомлень споживачами.

`test:resilience` тимчасово зупиняє User Service і RabbitMQ саме цього Compose-проєкту, перевіряє помилку залежності, відновлення AMQP-з'єднань та доставку Outbox, потім перезапускає сервіси й перевіряє збережений стан. Виконуйте його окремо від інших тестів. Зупинені залежності запускаються у `finally`.

Усі сценарії створюють окремі тестові UUID/email. Вони не очищають наявні дані. Успішний `scale`-тест потребує трьох реплік. Параметр `-BaseUrl` у PowerShell або `BASE_URL` у Node.js дозволяє змінити адресу Gateway.

Фактично виконані перевірки та результати наведено у [docs/verification.md](docs/verification.md).

## Структура

```text
lab3/
  services/
    user-service/          # users_db: користувачі та унікальний email
    transaction-service/   # transactions_db: CRUD, категорії, HTTP-перевірка користувача, Outbox
    budget-service/        # budgets_db: проєкція операцій, бюджети, пороги, Outbox
    analytics-service/     # analytics_db: власна проєкція, статистика
    notification-service/  # notifications_db: повідомлення про пороги
  shared/                  # HTTP, PostgreSQL, AMQP, логування, валідація контрактів
  infrastructure/postgres/init/01-databases.sh
  scripts/                 # setup, smoke, demo, scale, resilience
  tests/unit/
  tests/integration/
  docs/                    # архітектура, Postman, результати перевірки
  compose.yaml
  package.json             # npm workspaces
  package-lock.json        # зафіксоване дерево залежностей
  .env.example
```

У кожному сервісі `routes.mjs` відповідає за HTTP, `service.mjs` — за правила, `repository.mjs` — за SQL, `schema.sql` — за таблиці. Docker build context — **корінь проєкту**: Dockerfile копіює спільні технічні модулі й вихідний код відповідного сервісу. Контейнери запускають Node.js під користувачем `node`.

## Спостереження та матеріали для протоколу

```powershell
docker compose ps
docker compose logs --since 5m transaction-service user-service
docker compose logs --since 5m budget-service analytics-service notification-service
docker compose logs -f
```

Для скриншотів відкрийте структуру у VS Code, `docker compose ps`, запустіть `demo.ps1`, перегляньте стан у Postman. У логах знайдіть `User validation started/successful`, `Event published`, `Event received`, `Budget usage updated`, `Notification created`. Кожен запис містить `timestamp`, `service`, `instanceId`, а HTTP/подієві записи — `requestId`/`eventId`.

У RabbitMQ Management відкрийте exchange `budgetflow.events`, три черги `budget.transactions`, `analytics.transactions`, `notifications.budget`, їх bindings та consumers. Після обробки порожня черга є нормальним станом; дивіться також лічильники delivery/ack. Вивід `scale-test.ps1` придатний для скриншота трьох instanceId і розподілу запитів.

Ролі оркестрації й хореографії, діаграми, контракти та гарантії доставки описані в [docs/architecture.md](docs/architecture.md).

## Зупинка, перезапуск і діагностика

```powershell
docker compose down
docker compose up -d --scale transaction-service=3 --wait
```

`down` зберігає іменовані томи PostgreSQL та RabbitMQ. **`docker compose down -v` видаляє дані**; використовуйте лише для свідомого повного скидання лабораторної. Зміна паролів у `.env` не змінює ролі й користувачів у вже створених томах: зберігайте початковий `.env` або оновлюйте облікові дані в БД/брокері окремо.

Якщо Docker не відповідає, запустіть Docker Desktop і дочекайтеся готовності Linux Engine (`docker version`). Для перевірки конфігурації використовуйте `docker compose config --quiet`: повний `config` друкує інтерпольовані локальні паролі. Якщо Gateway повертає 404/503 під час запуску, дочекайтеся `healthy`; Traefik включає у маршрутизацію готові контейнери. Зайняті порти можна змінити в `.env`.

## Межі навчальної реалізації

Немає автентифікації, банківських API, платежів чи зовнішнього надсилання повідомлень. GET-списки не мають пагінації. Один PostgreSQL і один RabbitMQ є спільними точками відмови. Історія `processed_events`, tombstones та Outbox зберігається без автоматичного очищення. Пороги 80%, 100% і перевищення 100% спрацьовують по одному разу за життя місячного бюджету, навіть після зменшення витрат. При стрибку одразу вище 100% можливі три різні сповіщення. Обмеження не блокує витрати; дохід не змінює витрачений бюджет.

Події доставляються щонайменше один раз; Outbox та ідемпотентні споживачі забезпечують узгодження після тимчасових збоїв. Проєкції бюджету й аналітики є eventually consistent. Гроші обробляються PostgreSQL `NUMERIC`; JavaScript перевіряє формат рядка, без фінансової арифметики `Number`.
