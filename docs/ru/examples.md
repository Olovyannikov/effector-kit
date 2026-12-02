# Примеры

Готовые приложения лежат в каталоге
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps).
У каждого есть тесты модели и UI-тест.

## Список задач

[`apps/todo-list`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/todo-list)

Список задач с подзадачами.

- задача — экземпляр модели
- подзадачи — коллекция [`child`](./guide/composition#child)
- «отметить все» и «удалить выполненные» — [линзы](./guide/lenses)
- список рисуется через `useModel(model, lens)`

## Заказ еды

[`apps/food-order`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/food-order)

Выберите ресторан, соберите заказ, оформите его.

- один заказ на ресторан, привязанный по id с `retain: true`, переживает
  навигацию
- позиции заказа — коллекция `child`
- обычный эффект удаляет заказ после оформления

## Заказ билетов

[`apps/tickets-order`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/tickets-order)

Бронирование со взрослыми и детьми, у которых разные документы.

- две модели обрабатываются как одна коллекция через
  [`union`](./guide/composition#union)
- бронирование отслеживает пассажиров через [`ref`](./guide/composition#ref)
- `lens.match` направляет одно действие в разные поля
- бронирование создаётся по явному событию `appStarted`

## Запуск локально

```bash
git clone https://github.com/Olovyannikov/effector-kit.git
cd effector-kit
pnpm install
pnpm --filter @effector-kit/todo-list-app dev
```
