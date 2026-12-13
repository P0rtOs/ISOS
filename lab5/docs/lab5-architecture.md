# Архітектура безпеки ЛР5

Основа — копія ЛР3 у `lab5`, Compose project `budgetflow-lab5-security`. П'ять сервісів, Outbox, RabbitMQ, versioned projections і SAGA збережено. Нові компоненти: головний Keycloak, незалежний навчальний Keycloak IdP та BFF із мінімальним вебінтерфейсом. API Gateway лишається Traefik; auth виконується також усередині сервісів, тому обхід gateway не відкриває приватні маршрути.

```mermaid
flowchart LR
  Browser[Браузер] --> BFF[Demo UI / BFF :8482]
  Browser --> KC[Keycloak :8481]
  KC <-->|OIDC brokering| IdP[Training IdP :8485]
  BFF -->|Access Token| Gateway[Traefik :8480]
  Gateway --> JWT[Спільні CORS / JWT / rate middleware]
  JWT --> User[User]
  JWT --> Tx[Transaction x3]
  JWT --> Budget[Budget]
  JWT --> Analytics[Analytics]
  JWT --> Notice[Notification]
  Tx -->|Client Credentials / internal scope| User
  Tx --> SQL[(Окремі PostgreSQL DB)]
  Tx --> Outbox[Transactional Outbox]
  Outbox --> Rabbit[RabbitMQ / DLQ]
  Rabbit --> Budget
  Rabbit --> Analytics
  Budget --> Rabbit
  Rabbit --> Notice
```

## Ізоляція

Gateway обмежений Compose project label. Порти 8480–8485 не перетинаються з ЛР4. Усі published ports — loopback. PostgreSQL має п'ять бізнес-БД, окремі `keycloak_db`/`training_idp_db` з власними ролями; жодні Keycloak-таблиці не змішані з бізнес-таблицями. Volumes `postgres-data`, `rabbitmq-data`, `keycloak-data`, `training-idp-data` мають префікс нового проєкту. Глобальних container_name або external volumes немає.

## Login і валідація

```mermaid
sequenceDiagram
  participant U as Браузер
  participant W as BFF
  participant K as Keycloak
  participant A as BudgetFlow API
  U->>W: Login
  W->>W: state + nonce + PKCE verifier; HttpOnly session
  W-->>U: Redirect /authorize, code_challenge S256
  U->>K: Автентифікація на Keycloak
  K-->>U: Authorization Code + state
  U->>W: callback
  W->>W: перевірка state; одноразовий callback
  W->>K: code + code_verifier
  K-->>W: Access / ID / Refresh Token
  W->>W: JWT ID signature/issuer/aud/nonce; Access Token verification
  U->>W: Захищені дані
  W->>A: Authorization Bearer Access Token
  A->>A: signature + issuer + audience + scopes + owner
  A-->>W: власні дані
  W-->>U: дані та безпечні claims, без JWT
```

OAuth/OIDC семантика відповідає [OIDC Core](https://openid.net/specs/openid-connect-core-1_0.html). У коді public client `budgetflow-web` використовує Authorization Code, PKCE S256, точний redirect URI та state/nonce. Backend перевіряє ID Token, а API приймає тільки Access Token. Токени не передаються JavaScript, cookie містить випадковий ID. Після logout BFF видаляє session і спрямовує на Keycloak confirmation; токен не вставляється в URL.

`shared/auth.mjs` виконує RS256/JWKS, issuer, audience, exp/nbf, required claims і typ=Bearer. Discovery/JWKS URL всередині Docker транспортується на keycloak:8080, тоді як issuer лишається public localhost:8481. Оновлення при невідомому kid та фактична ротація Keycloak перевірені. Немає прийняття неперевірених claims, alg:none або ID Token як Access Token.

## Права й власник

Scopes — рольові Client Scopes Keycloak. Viewer має п'ять read scopes, Editor — read та дозволені optional write scopes. Запит scope не є дозволом: його eligibility обмежене ролями. Ураховано [правило перетину role scope mappings Keycloak](https://www.keycloak.org/docs/latest/server_admin/#_client_scopes): permission roles viewer/editor не composite, read scopes мають обидві ролі, write — тільки editor. Окремий catalog-admin контролює глобальний довідник категорій.

Власник не береться з email або JSON. Пара `(iss, sub)` дає UUIDv8 через SHA-256 та namespace; User Service зберігає цей зв'язок у колонках oidc_issuer/oidc_subject з унікальним індексом. `assertOwner` звіряє URL/query/body з перевіреним principal. Для операцій і SAGA належність перевіряється після читання рядка. При PATCH/DELETE ownership незмінний, а чинні SQL-lock і SAGA mutable guard збережені.

Transaction → User використовує client `budgetflow-transaction`: Client Credentials, `internal:users:read`, audience budgetflow-api, окрема перевірка azp. User route `/internal/users/:id` не опублікований gateway; навіть усередині мережі запити без service identity відхиляються. Service токен не дає доступу до фінансових write API. Outbox/worker функції не проходять через HTTP і зберігають наявні PostgreSQL/RabbitMQ механізми.

## CORS, CSRF і навантаження

`shared/cors.mjs` дозволяє тільки cad.kpi.ua та локальний UI, OPTIONS з потрібними method/headers, Vary: Origin. CORS працює перед auth, тому коректний preflight не потребує JWT, а фактичний private GET без JWT повертає 401. Відповіді перевірені через Traefik; cookie credentials для API CORS не вмикаються. Браузерна модель пояснена у [MDN CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS).

BFF має state/nonce/PKCE, HttpOnly/SameSite session cookie, CSRF token і Origin для POST, CSP та заборону framing. Access/ID tokens не потрапляють у browser storage або UI. API rate limiter рахує перевіреного subject: 100/10 s на процес, HTTP 429 із Retry-After. У кластерах потрібен спільний лічильник або gateway policy; поточний ліміт не видається за глобальний.

## Відтворення realm і тестові повноваження

`infrastructure/keycloak/realms.mjs` — чистий builder імпортних JSON. `setup.mjs` генерує випадкові секрети в ignored `.env` і пише імпорти в `.runtime`. Жодні plaintext паролі не вбудовані в source. Чинний realm не перезаписується під час звичайного restart.

Тестовий provisioning client має окрему службову роль realm-management та стандартний `kc-admin-api` audience/scope актуального Keycloak 26.8. Він створює тимчасові облікові записи та налаштовує signing key у тесті ротації. Його токен не має audience BudgetFlow і не використовується замість user login. Для всіх регресійних користувачів Chromium реально проходить Code+PKCE; тестові HTTP-клієнти лише вибирають відповідний отриманий JWT із пам'яті.

## Карта файлів

| Файл | Призначення |
|---|---|
| `shared/auth.mjs` | JWT/JWKS, namespace mapping, scopes/owner, service identity |
| `shared/cors.mjs` | Origin allowlist і preflight |
| `shared/rate-limit.mjs` | 429 і Retry-After |
| `shared/service-token.mjs` | кешований Transaction service token |
| `shared/http.mjs` | порядок middleware, public health, єдині помилки |
| `services/*/src/routes.mjs` | права конкретних ресурсів |
| `services/user-service/src/schema.sql` | стійка прив'язка OIDC до профілю |
| `web/server.mjs` | BFF login/callback/session, nonce/state/CSRF, захищені API calls |
| `web/public/` | мінімальний інтерфейс без токенів у storage |
| `infrastructure/keycloak/realms.mjs` | два realm, clients, roles, scopes, broker |
| `scripts/security/setup.mjs` | секрети й імпортні файли |
| `scripts/security/configure-github.mjs` | ручно надані credentials → локальний GitHub IdP config |
| `tests/security/fixtures.mjs` | реальні browser grants, службовий provisioning |
| `tests/security/*.test.mjs` | криптографія, API security, browser/OIDC brokering |
| `tests/helpers.mjs` | адаптовані клієнти ЛР2/ЛР3 з JWT |
| `scripts/lab5-*.ps1` | повторювані запуск, демонстрації та послідовні тести |

## Параметри локального середовища

Локальне середовище використовує HTTP на loopback, BFF sessions у пам'яті та процесний rate limiter. Для зовнішнього розгортання передбачають HTTPS, Secure cookie, MFA та спільне сховище сесій. Локальна федерація працює через незалежний OIDC-сервер. GitHub підключається окремо за допомогою OAuth client ID і client secret. Логи зберігають статуси та шляхи; Authorization, паролі й callback query виключені з логування.
