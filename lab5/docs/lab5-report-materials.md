# Матеріали Word-протоколу ЛР5

## 1. Мета та постановка завдання

Мета — додати автентифікацію й багаторівневу авторизацію до мікросервісів BudgetFlow, варіант №14. На базі ЛР3 реалізовано CORS, локальний Keycloak, Authorization Code + PKCE, OIDC, JWT/JWKS, окремі scopes, перевірку власника, службову авторизацію, rate limiting, автоматизовані та браузерні тести. Збережено Outbox, RabbitMQ, DLQ, SAGA та масштабування.

Робоча папка — `E:\labs\ISOS\lab5`. Compose name — `budgetflow-lab5-security`. Вихідна база — ЛР3.

## 2. Архітектура

П'ять REST-сервісів і три Transaction replicas використовують окремі PostgreSQL DB та RabbitMQ. Traefik маршрутизує тільки контейнери поточного Compose-проєкту. Додано головний Keycloak, незалежний локальний training IdP та BFF/web client. Публічні порти — 8480–8485 на loopback. Realm configuration генерується з source builder і локальних випадкових секретів.

Готові flowchart, sequence diagram та карта файлів — у [lab5-architecture.md](lab5-architecture.md). Їх можна відтворити у Word як схему з підписом «Архітектура захисту BudgetFlow».

## 3. Authorization Code + PKCE

Користувач натискає Login. BFF створює state, nonce та code_verifier, передає challenge S256 у Keycloak. Користувач вводить пароль лише на Keycloak. Після callback BFF перевіряє state, обмінює code з verifier, перевіряє ID Token/nonce й Access Token. Приватний API отримує Bearer JWT від BFF та додатково перевіряє scopes і owner. Браузер не зберігає токени; cookie містить випадковий session ID.

Flow, access tokens і scopes є частиною [OAuth 2.0](https://www.rfc-editor.org/rfc/rfc6749). Безпекові вимоги PKCE та відмова від password/implicit grant для web client відповідають [OAuth Security BCP](https://www.rfc-editor.org/rfc/rfc9700). Client Credentials застосований тільки до службових взаємодій, а не замість user login.

## 4. Keycloak

Офіційний образ `quay.io/keycloak/keycloak:26.8.2`; realm `budgetflow-lab5`, public client `budgetflow-web`. Redirect — `http://localhost:8482/auth/callback`, Web Origin — `http://localhost:8482`. Увімкнено Code Flow/PKCE S256, вимкнено implicit/password/service-account flow для web client. Тестові Viewer та Editor мають різні permission roles. Адміністративні паролі й OAuth secrets генеруються в ignored `.env`.

Другий сервер на 8485 має realm training-idp й окрему DB/роль. Його OIDC provider у головному realm забезпечує федеративний вхід. GitHub підключається як додатковий провайдер за допомогою власного OAuth-застосунку:

1. У GitHub Settings → Developer settings → OAuth Apps створити застосунок із Homepage URL `http://localhost:8482` та Authorization callback URL `http://localhost:8481/realms/budgetflow-lab5/broker/github/endpoint`.
2. Записати Client ID та Client secret у локальний `.env`: `GITHUB_IDP_CLIENT_ID` і `GITHUB_IDP_CLIENT_SECRET`.
3. У папці `lab5` виконати `node scripts/security/configure-github.mjs` після запуску Keycloak.
4. Відкрити Demo UI, перейти до Login й вибрати GitHub. Після авторизації провайдер повертає користувача через Keycloak до BudgetFlow.

## 5. CORS

API допускає тільки `https://cad.kpi.ua` та `http://localhost:8482`, методи GET/POST/PATCH/DELETE/OPTIONS, заголовки Authorization і Content-Type. Preflight виконується перед JWT. Відповідь залежно від Origin має Vary: Origin; wildcard і credential cookies не використовуються. Traefik передає ці заголовки, що підтверджено HTTP-тестами. Справжній сайт кафедри не змінювався.

Дозволений Origin без JWT отримує 401. Отже CORS регулює браузерний cross-origin доступ, але не замінює автентифікацію. [MDN CORS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)

## 6. JWT middleware та identity binding

`shared/auth.mjs` використовує jose: перевіряє криптографічний RS256 підпис, JWKS, issuer, audience, exp/nbf, обов'язкові claims та Access Token type. JWKS кешуються й поновлюються при новому kid. Перевірку фактичної ротації Keycloak виконано без перезапуску API. ID Token та alg:none не приймаються.

Public issuer лишається localhost:8481, тоді як внутрішній HTTP transport звертається до keycloak:8080. Пара `(iss, sub)` визначає стабільний UUIDv8 BudgetFlow. User Service зберігає issuer/subject у профілі; URL, JSON або email не дозволяють вибрати іншу особу. Власник перевіряється для всіх фінансових ресурсів та SAGA.

## 7. Scopes і service account

| Право | Viewer | Editor |
|---|---|---|
| Власний профіль, операції, бюджет, аналітика, сповіщення | дозволено | дозволено |
| Створити/змінити/видалити власну операцію, запустити SAGA | 403 | дозволено зі scope |
| Створити власний бюджет | 403 | дозволено з budgets:write |
| Чужий userId або transaction ID | 403 | 403 |
| Глобальний довідник категорій: запис | 403 | 403 без окремої catalog-admin |

Keycloak включає право лише при перетині user role і client-scope role mappings. Write scope не надається через сам факт його запиту. У реалізації viewer/editor не composite, щоб уникнути перетину з дочірнім viewer при перевірці write scope.

Transaction → User використовує `budgetflow-transaction`, Client Credentials і internal:users:read. Gateway не публікує internal route; навіть у внутрішній мережі потрібна правильна service identity. User JWT там дає 403, missing token — 401, service JWT — 200.

## 8. Результати автентифікації та авторизації

Access Token реального Keycloak з достатніми правами дає 200/201. Відсутній, пошкоджений, недовірений або ID Token — 401. Дійсний JWT без потрібного scope чи з чужим owner — 403. Preflight дозволеного Origin — 204, стороннього — 403. При burst навантаженні — 429 із Retry-After.

Editor реально створює витрату 250.00 UAH; Budget показує витрати 250.00 та залишок 750.00, Analytics — 250.00 й одну операцію. У SAGA-перевірках нова невдала операція компенсується, попередня витрата зберігається, проєкції узгоджуються. Це підтверджено станом SQL, а не лише консольним повідомленням.

## 9. Позитивні та негативні перевірки

Перевірено allowed/denied CORS, JWT claims/signature/algorithm, scopes, ownership, internal endpoints, AS code replay, wrong PKCE verifier, forged state, CSRF і disabled password grant. При real browser login токени не потрапляють у storage; logout завершує BFF/головну Keycloak сесію. JWT самодостатній: без окремої introspection/revocation перевірки його строк дії обмежений exp, а не самим фактом logout.

Браузерні тести перевіряють brokering через локальний IdP. Для GitHub використовуються credentials власного OAuth-застосунку. Скриншоти зняті Chromium без raw JWT або паролів.

## 10. Тести

Повний запуск із чистих volumes ЛР5: **35 passed, 0 failed, 0 skipped**. Окремо пройдені Resilience, Scale, Demo та syntax check. Таблиця результатів і опис JWT-тестів — [lab5-testing.md](lab5-testing.md).

Основна команда: `.\scripts\lab5-demo.ps1`. Для короткого показу вже зібраної системи — `-SkipBuild -SkipTests`. Stop/restart тести запускаються послідовно, не разом із браузерною демонстрацією.

## 11. Додаткові рівні безпеки та межі

**TLS.** У лабораторії HTTP обмежений loopback. Для реального розгортання потрібен HTTPS зовнішніх і службових каналів та Secure cookie; hostname/redirect URI слід узгодити з HTTPS.

**CSRF.** OAuth state зв'язує login із сесією, nonce — ID Token із запитом, PKCE — code із клієнтом. Для BFF POST додатково перевіряються CSRF header та Origin, cookie HttpOnly/SameSite=Lax. Код і callback не можна повторити.

**Zero Trust.** Розміщення у внутрішній Docker-мережі не є достатнім дозволом: User Service перевіряє service JWT та scope. Власник даних перевіряється в кожному сервісі. Production також потребує захищених транспортів, керування секретами та незалежних broker permissions.

**MFA.** Keycloak підтримує додаткові фактори, наприклад OTP. Базовий локальний вхід використовує пароль та Code+PKCE. Для production до адміністративних і користувацьких входів додають MFA відповідно до політики доступу.

**Least privilege.** Viewer не пише фінансові дані, Editor не читає чужі й не змінює глобальний довідник. Transaction service account не має financial write scopes. Привілейований provisioning-клієнт використовується лише локальними тестами/налаштуванням і не є демонстраційним web client.

**Навантаження.** Rate limiter веде лічильник на кожному процесі. BFF sessions зберігаються в пам'яті; для масштабування BFF застосовують спільний session store. Після завершення строку дії токена користувач входить повторно.

## 12. Висновки

BudgetFlow отримав справжню локальну автентифікацію та авторизацію. Безпека перевіряється криптографічно й на рівні scopes/власника, CORS працює незалежно, service account захищає внутрішній HTTP. Реальні браузерні й регресійні перевірки підтверджують Code+PKCE, OIDC brokering, JWT rotation і збереження роботи ЛР2/ЛР3. Зовнішня федерація прозоро відокремлена від перевіреного локального IdP.

## Контрольні питання методички

Контрольні питання з методички `ЛР5_SOA.docx`.

### 1. Що таке JWT та з яких частин він складається?

JWT — компактний формат claims. У підписаній JWS compact-формі він має три частини, розділені крапками: header, payload і signature. Header задає службові параметри, payload містить claims, підпис захищає цілісність і підтверджує джерело. Base64url не шифрує дані: payload можна прочитати, тому токен не варто публікувати. Перевіряти потрібно не лише підпис, а й контекст використання: issuer, audience та строк. У BudgetFlow застосовано RS256 і public JWKS. [RFC 7519](https://www.rfc-editor.org/rfc/rfc7519)

### 2. Чим відрізняється автентифікація від авторизації?

Автентифікація встановлює особу; авторизація визначає дозволені дії цієї особи. У нашій системі Keycloak виконує login, API перевіряє Access Token, потім scope та owner. Missing/invalid token дає 401; правильний токен Viewer на write endpoint — 403. Успішний login не означає доступ до всіх ресурсів.

### 3. Поясніть least privilege principle.

Кожному користувачу або сервісу надають тільки потрібні повноваження на потрібний строк. Viewer читає свої дані, Editor пише тільки власні фінансові операції. Transaction service account може валідувати користувача, але не створює фінансові операції від імені довільного користувача. Менші права обмежують наслідки помилки або компрометації.

### 4. Що таке OAuth2 Grant flows?

Це способи, якими OAuth-клієнт отримує дозвіл і токен для доступу до ресурсу. Authorization Code використовує перенаправлення через браузер та обмін одноразового коду; у цій роботі його доповнено PKCE. Client Credentials представляє сам сервіс і використовується для службових запитів. Refresh Token Grant поновлює виданий доступ за умовами сервера. Password та implicit flow не використовуються для нашого web client і вимкнені. [OAuth 2.0](https://www.rfc-editor.org/rfc/rfc6749), [сучасні security-рекомендації](https://www.rfc-editor.org/rfc/rfc9700)

### 5. Що таке OIDC?

OpenID Connect — рівень ідентичності над OAuth 2.0. Він стандартизує login, ID Token та identity claims; запит містить scope openid. ID Token призначений клієнту для перевірки автентифікації, а Access Token — API для доступу до ресурсів. Discovery повідомляє endpoints і JWKS. У BudgetFlow BFF перевіряє ID Token/nonce, а API не приймає ID Token замість Access Token. [OIDC Core](https://openid.net/specs/openid-connect-core-1_0.html)

### 6. CORS

CORS — браузерний механізм контролю читання cross-origin відповідей. Сервер задає дозволений Origin і, для preflight, method/headers. Authorization header потребує належного preflight дозволу. CORS не перевіряє особу, не замінює JWT і не захищає API від звичайного server-to-server HTTP-клієнта. У лабораторії API дозволяє cad.kpi.ua/local UI, але приватні дані все одно вимагають правильного токена й scope. [MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Guides/CORS)

## Точні кроки для скриншотів

1. `cd E:\labs\ISOS\lab5`, запустити `.\scripts\lab5-demo.ps1`. Після завершення показати `docker compose ps`: 13 healthy, три transaction-service, окремі Keycloak та training-idp.
2. Відкрити `http://localhost:8481/admin/`. Увійти як admin із KEYCLOAK_ADMIN_PASSWORD з локального `.env`; пароль і сам `.env` не знімати.
3. Вибрати realm budgetflow-lab5. У Clients → budgetflow-web показати Standard flow, PKCE S256, redirect URI та Web Origins; implicit/direct access grants мають бути вимкнені.
4. Client scopes: показати read/write scopes. У transactions:write → Scope показати роль editor, а users:read — viewer/editor. Не відкривати Credentials інших clients у кадрі.
5. На `http://localhost:8482` натиснути Login. Зняти Keycloak login до введення пароля. Увійти Viewer або Editor.
6. Після повернення зняти ім'я, OIDC session і перевірені claims. Це доказ успішної видачі/перевірки токена без демонстрації raw JWT.
7. Editor → «Захищені дані» → «Створити витрату 250 грн» → повторне читання після оновлення проєкцій. Зафіксувати HTTP 200/201 і власні дані. Кожне натискання write створює нову операцію.
8. Logout і підтвердження Keycloak. Увійти Viewer; кнопка фінансового запису має показати HTTP 403.
9. `.\scripts\lab5-jwt.ps1`: зняти valid Access 200, missing/damaged/ID Token 401 та безпечні claims без token string.
10. `.\scripts\lab5-cors.ps1`: cad.kpi.ua/local — 204 з Allow-Origin/Allow-Headers/Vary, сторонній — 403, allowed Origin без JWT — 401.
11. `.\scripts\lab5-scopes.ps1`: Viewer read/write, Editor write, чужий userId і узгоджені Budget/Analytics. Паролі/JWT цей скрипт не показує.
12. На UI вибрати «Вхід через локальний IdP», увійти student на порту 8485. Зняти повернення в BudgetFlow з issuer головного realm і Viewer scopes. У Keycloak Identity Providers можна показати alias local-oidc без client secret.
13. `.\scripts\lab5-tests.ps1`: зняти компактні PASS counters. Фрагменти реальної signing-key rotation, internal 401/403/200 і rate limit є в `.runtime/lab5-test-security.log`.
14. Для регресій показати SAGA 7/7 і Scale у `.runtime/lab5-test-scale.log`; при потребі окремо виконати `smoke-test.ps1`, `scale-test.ps1 -SkipScale`, `saga-demo.ps1`.
15. Для демонстрації GitHub IdP підключити власний OAuth-застосунок за інструкцією розділу 4, виконати вхід і зняти повернення до BudgetFlow. Основна локальна демонстрація федерації використовує training-idp.

Три автоматичні реальні скриншоти вже формуються browser-тестами: `.runtime/screenshots/keycloak-login.png`, `oidc-editor-api.png`, `local-oidc-broker.png`. Вони не містять token strings або паролів. Не вставляйте в Word `.env`, realm import JSON, callback query, Authorization header, сторінки client secrets чи cookies з DevTools.
