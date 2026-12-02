# Примеры

Готовые приложения из каталога
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps)
работают прямо на этой странице. У каждого есть тесты модели и UI-тест.

Все они построены на [`@olovyannikov/effector-models`](./guide/keyed-models).
Первые три есть и на исходном рантайме, `@effector-kit/models`, с тем же
интерфейсом — раскройте блок под примером, чтобы сравнить.

## Список задач

Список задач с подзадачами.

- задача — экземпляр модели, событие экземпляра — чистый редьюсер
- подзадачи — связь [`child`](./guide/keyed-models#child): они удаляются
  вместе со своей задачей
- «отметить все» и «удалить выполненные» — один `update` и один `delete` со
  списком id
- каждый элемент — один [`useModel`](./guide/keyed-models#react), подписанный
  на свой экземпляр

<Demo app="todo-next" title="Список задач · @olovyannikov/effector-models" :height="560" open-label="Открыть" source-label="Исходники" />

::: details То же на исходном рантайме

- подзадачи — коллекция [`child`](./guide/composition#child)
- «отметить все» и «удалить выполненные» — [линзы](./guide/lenses)
- список рисуется через `useModel(model, lens)`

<Demo app="todo-list" title="Список задач · @effector-kit/models" :height="560" open-label="Открыть" source-label="Исходники" />

:::

## Заказ еды

Выберите ресторан, соберите заказ, оформите его.

- один заказ на ресторан: `upsert` сохраняет существующий заказ, поэтому он
  переживает навигацию
- позиции заказа — связь `child`, они удаляются вместе с оформленным заказом
- итог — агрегат по дочерним экземплярам: перерисовка только при смене суммы
- заказ оформляет обычный эффект

<Demo app="food-next" title="Заказ еды · @olovyannikov/effector-models" :height="620" open-label="Открыть" source-label="Исходники" />

::: details То же на исходном рантайме

- один заказ на ресторан, привязанный по id с `retain: true`
- позиции заказа — коллекция `child`
- обычный эффект удаляет заказ после оформления

<Demo app="food-order" title="Заказ еды · @effector-kit/models" :height="620" open-label="Открыть" source-label="Исходники" />

:::

## Заказ билетов

Бронирование со взрослыми и детьми, у которых разные документы.

- две модели обрабатываются как одна коллекция через
  [`union`](./guide/keyed-models#union)
- бронирование хранит ссылки `{ kind, id }` в поле, за целостностью которого
  следит [`ref`](./guide/keyed-models#ref): удалённый пассажир сам пропадает
  из него
- карточка пассажира — один `useModel(union, ref)`: по `kind` сужаются
  состояние и события

<Demo app="tickets-next" title="Заказ билетов · @olovyannikov/effector-models" :height="820" open-label="Открыть" source-label="Исходники" />

::: details То же на исходном рантайме

- [`union`](./guide/composition#union) и
  [`ref`](./guide/composition#ref)
- `lens.match` направляет одно действие в разные поля
- бронирование создаётся по явному событию `appStarted`

<Demo app="tickets-order" title="Заказ билетов · @effector-kit/models" :height="820" open-label="Открыть" source-label="Исходники" />

:::

## Дерево задач

Задачи произвольной вложенности: модель является `child` самой себя, а
удаление узла удаляет всю его ветку.

<Demo app="tree-todo-next" title="Дерево задач · @olovyannikov/effector-models" :height="640" open-label="Открыть" source-label="Исходники" />

## Заметки: оптимистичное создание

Заметка появляется сразу под временным id и сохраняется в фоне. Создайте
заметку и начните печатать, не дожидаясь сохранения.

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
pnpm --filter @effector-kit/todo-next-app dev
```
