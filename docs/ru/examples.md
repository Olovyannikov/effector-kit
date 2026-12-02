# Примеры

Готовые приложения из каталога
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps)
работают прямо на этой странице. У каждого есть тесты модели и UI-тест.

Каждый пример существует в двух версиях с одинаковым интерфейсом: на
`@effector-kit/models` и на [моделях с ключами](./guide/keyed-models)
(`@olovyannikov/effector-models`).

## Список задач

Список задач с подзадачами.

- задача — экземпляр модели
- подзадачи — коллекция [`child`](./guide/composition#child)
- «отметить все» и «удалить выполненные» — [линзы](./guide/lenses)
- список рисуется через `useModel(model, lens)`

<Demo app="todo-list" title="Список задач · @effector-kit/models" :height="560" open-label="Открыть" source-label="Исходники" />

На моделях с ключами: подзадачи — связь `child`, каждый элемент подписан на
свой экземпляр.

<Demo app="todo-next" title="Список задач · @olovyannikov/effector-models" :height="560" open-label="Открыть" source-label="Исходники" />

## Заказ еды

Выберите ресторан, соберите заказ, оформите его.

- один заказ на ресторан, привязанный по id с `retain: true`, переживает
  навигацию
- позиции заказа — коллекция `child`
- обычный эффект удаляет заказ после оформления

<Demo app="food-order" title="Заказ еды · @effector-kit/models" :height="620" open-label="Открыть" source-label="Исходники" />

На моделях с ключами: `upsert` сохраняет существующий заказ, позиции
удаляются вместе с оформленным заказом.

<Demo app="food-next" title="Заказ еды · @olovyannikov/effector-models" :height="620" open-label="Открыть" source-label="Исходники" />

## Заказ билетов

Бронирование со взрослыми и детьми, у которых разные документы.

- две модели обрабатываются как одна коллекция через
  [`union`](./guide/composition#union)
- бронирование отслеживает пассажиров через [`ref`](./guide/composition#ref)
- `lens.match` направляет одно действие в разные поля
- бронирование создаётся по явному событию `appStarted`

<Demo app="tickets-order" title="Заказ билетов · @effector-kit/models" :height="820" open-label="Открыть" source-label="Исходники" />

На моделях с ключами: бронирование хранит ссылки `{ kind, id }`, удалённый
пассажир сам пропадает из него.

<Demo app="tickets-next" title="Заказ билетов · @olovyannikov/effector-models" :height="820" open-label="Открыть" source-label="Исходники" />

## Дерево задач

Задачи произвольной вложенности — только на моделях с ключами: модель
является `child` самой себя, а удаление узла удаляет всю его ветку.

<Demo app="tree-todo-next" title="Дерево задач · @olovyannikov/effector-models" :height="640" open-label="Открыть" source-label="Исходники" />

## Заметки: оптимистичное создание

Заметка появляется сразу под временным id и сохраняется в фоне — только на
моделях с ключами. Создайте заметку и начните печатать, не дожидаясь
сохранения.

- `rename` переносит экземпляр на id с сервера вместе с набранным текстом
- временный id остаётся [алиасом](./guide/keyed-models#алиасы): выбранную
  заметку не нужно переписывать
- хуки читают и пишут по id как есть — настоящему или алиасу

<Demo app="notes-next" title="Заметки · @olovyannikov/effector-models" :height="560" open-label="Открыть" source-label="Исходники" />

## Запуск локально

```bash
git clone https://github.com/Olovyannikov/effector-kit.git
cd effector-kit
pnpm install
pnpm --filter @effector-kit/todo-list-app dev
```
