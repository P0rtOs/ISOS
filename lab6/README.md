# BudgetFlow

```powershell
.\scripts\lab6-demo.ps1
```

Повторний запуск без перебудови образів:

```powershell
.\scripts\lab6-demo.ps1 -SkipBuild
```

## Postman

У `docs/BudgetFlow.postman_collection.json` запити виконуються послідовно. Суми передаються десятковими рядками. Запити читання можна повторювати, доки асинхронні проєкції не оновляться.

У `docs/BudgetFlow-LR3.postman_collection.json` параметр `failureMode` приймає `none`, `reject` або `timeout`. Запити створення виконуються послідовно, після чого перевіряються стан SAGA та проєкції до статусу `succeeded` або `compensated`. Після компенсації GET вихідної транзакції повертає 404.
