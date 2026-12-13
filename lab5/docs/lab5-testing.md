# Фактичні перевірки ЛР5

Дата: **08.12.2026**. Windows, Node.js 24.21.0 на хості, 24.22.1 у контейнерах, Docker Desktop / Linux containers. Keycloak **26.8.2**, jose **6.3.1**, Playwright **1.65.2**. Проєкт `budgetflow-lab5-security`, API 8480, три репліки Transaction Service. Платні API та хмарні ресурси не використовувались.

## Завершальний чистий запуск

Після виправлень початкові **власні тестові volumes ЛР5** були перестворені з перевіркою імені проєкту та належності всіх volumes. Попередні лабораторні не зачіпалися. Потім фактично виконано `scripts/lab5-demo.ps1` з повною збіркою, автоматичним realm import, демонстраціями та послідовними тестами. Отже результат не залежить від ручних змін у Keycloak Admin Console.

| Команда | Passed | Failed | Skipped | Предмет перевірки |
|---|---:|---:|---:|---|
| `test:security:unit` | 3 | 0 | 0 | незалежні JWT claims/signature/algorithm, discovery/JWKS refresh, rate window |
| `test:security` | 8 | 0 | 0 | справжні JWT, CORS, scopes, ownership, internal identity, Keycloak rotation, 429 |
| `test:browser` | 3 | 0 | 0 | Code+PKCE/BFF/logout, verifier/replay/state, незалежний OIDC broker |
| `test` | 5 | 0 | 0 | збережена валідація ЛР2/ЛР3 |
| `test:integration` | 9 | 0 | 0 | CRUD, async projections, exact NUMERIC, idempotency, DB isolation, DLQ |
| `test:saga` | 7 | 0 | 0 | успіх, reject, timeout, SQL rollback/compensation, duplicates, persisted recovery |
| **Разом node:test** | **35** | **0** | **0** | усі сценарії виконані, а не пропущені |

Додатково завершились із exit code 0: `test:resilience`, `test:scale`, `demo`, `check`. Результати збережено в `.runtime/lab5-test-results.json`; журнали — `.runtime/lab5-*.log`; повний запуск — `.runtime/fresh-full-demo.log`.

## Що перевірено фактично

**CORS:** OPTIONS від cad.kpi.ua й localhost:8482 — 204 з правильними Allow-Origin/Allow-Headers/Vary. Сторонній Origin та зайвий preflight header — 403. Через Traefik правильний Access Token дає 200, а дозволений Origin без JWT — 401. Виконано також справжній browser fetch з Demo UI до API health.

**Scopes і owner:** Viewer навмисно запитує всі optional write scopes, але не отримує їх; запис витрати/бюджету — 403. Editor отримує потрібні scopes і справді зберігає 250.00. Budget/Analytics оновлюються до 250.00, бюджетний залишок — 750.00. Чужі URL/query/body/userId і transaction ID — 403; список без userId обмежений власником. Повторний login зберігає той самий локальний UUID. Окремий downscoped Editor має transactions:write без budgets:write, тому не може створити бюджет.

**JWT:** позитивні API-токени видаються реальним Keycloak після браузерного login. Missing/damaged/forged/ID tokens дають 401. Незалежні перевірки issuer/audience/expiration/nbf/type/algorithm виконані з коректним підписом довіреного тестового ключа у unit-наборі, тому негативні claims не маскуються тільки помилкою підпису. `alg:none` та HS256 не приймаються. ID Token реального Keycloak також відхиляється API.

**JWKS rotation:** окремий тест реального HTTP/JWKS server доводить кешування та повторне отримання ключів. Інтеграційний тест додає новий RSA signing provider у реальному Keycloak, отримує новий JWT через браузер, перевіряє зміну kid і успішний API-запит **без restart**. Старий чинний токен продовжує перевірятися, поки його ключ опублікований і строк не вичерпаний.

**Внутрішні API:** gateway не публікує `/internal/users/...` — 404. Прямий внутрішній запит без JWT — 401, із user JWT — 403, із точним service account — 200. Службовий JWT не має transactions:write і не допускається до звичайного user profile API. Витрата Editor проходить справжню Transaction → User validation.

**Браузер:** Chromium відкриває справжній Keycloak login, вводить згенеровані локальні test credentials, отримує code і виконує PKCE flow. Перевірені state/nonce/challenge S256, серверне зберігання токенів, порожні localStorage/sessionStorage, HttpOnly cookie, захищений GET/POST, CSRF 403 і справжній Keycloak logout з підтвердженням. Wrong verifier, повтор code, forged state та password grant для web client відхиляються. Implicit flow вимкнений у client configuration.

**Локальна федерація:** окремий Keycloak на 8485 автентифікує student; головний Keycloak робить OIDC brokering і видає власний токен. UI отримує scope Viewer та читає власний профіль. Провайдери мають незалежні сервери, issuer та ролі бази даних. Підключення додаткового GitHub IdP описано в розділі 4 [матеріалів протоколу](lab5-report-materials.md).

**Rate limit:** реальний burst із 110 авторизованих запитів містить і 200, і 429; відмова має Retry-After. Unit окремо перевіряє скидання вікна. Ліміт процесний, що прямо задокументовано.

**Регресії:** усі старі HTTP-клієнти отримують належні токени через Code+PKCE. Auth не вимикається жодною змінною tests-mode. Перевірено справжні SQL-стани SAGA, збереження попередньої операції після компенсації, DLQ, дедуплікацію і запізнілі події. Зупинка всіх трьох реплік довше за дедлайн не губить SAGA. Resilience перевіряє 503 без запису при недоступному User, атомарний DB/outbox без RabbitMQ, catch-up після його старту та збереження даних після restart. Scale виконує 30 запитів і читає спільні записи з кожної репліки.

## Докази без секретів

Завершальні додаткові перевірки:

- PowerShell-сценарії Smoke, Demo, Scale, SAGA, CORS, JWT та Scopes виконані успішно. Scale розподілив 30 запитів між трьома репліками як **12/9/9**.
- Одночасно працюють **13/13 healthy** контейнерів ЛР5 та **15/15 healthy** контейнерів ЛР4. Незалежні API на 8480 і 8280 доступні; приватний API ЛР5 без токена повертає 401.
- Контрольні суми **270 файлів** ЛР2–ЛР4 збігаються з початковими: змінених файлів — **0**. Результат записаний у `.runtime/final-source-verification.json`.
- Перевірка вихідних файлів не виявила згенерованих секретів, а журналів — повних JWT. `.env` і `.runtime` виключені з Git.
- `npm audit` після оновлення залежностей: **0 vulnerabilities**. `check` перевірив синтаксис **55 JavaScript-модулів** та JSON.

- `.runtime/lab5-all.json`, `lab5-cors.json`, `lab5-jwt.json`, `lab5-scopes.json` — статуси, безпечні claims та фінансовий результат, залежно від запущеного demo.
- `.runtime/screenshots/keycloak-login.png` — справжня сторінка входу до введення пароля.
- `.runtime/screenshots/oidc-editor-api.png` — реальна OIDC-сесія й дозволений API-запит.
- `.runtime/screenshots/local-oidc-broker.png` — реальний brokered Viewer.

Імпортні realm JSON та `.env` містять секрети й **не є матеріалами для публікації**. Не слід додавати їх до протоколу. Операторський helper login-fixture передає JWT лише внутрішнім pipe до приватної PowerShell-змінної; він не призначений для прямого консольного запуску чи скриншотів.

