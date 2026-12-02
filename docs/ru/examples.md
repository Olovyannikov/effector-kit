# Примеры

Готовые приложения из каталога
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps)
работают прямо на этой странице. У каждого есть тесты модели и UI-тест.

Все они построены на [`@olovyannikov/effector-models`](./guide/keyed-models).

## Список задач

Список задач с подзадачами.

- задача — экземпляр модели, событие экземпляра — чистый редьюсер
- подзадачи — связь [`child`](./guide/keyed-models#child): они удаляются
  вместе со своей задачей
- «отметить все» и «удалить выполненные» — один `update` и один `delete` со
  списком id
- каждый элемент — один [`useModel`](./guide/keyed-models#react), подписанный
  на свой экземпляр

<Demo app="todo" title="Список задач · @olovyannikov/effector-models" :height="560" open-label="Открыть" source-label="Исходники" />

## Заказ еды

Выберите ресторан, соберите заказ, оформите его.

- один заказ на ресторан: `upsert` сохраняет существующий заказ, поэтому он
  переживает навигацию
- позиции заказа — связь `child`, они удаляются вместе с оформленным заказом
- итог — агрегат по дочерним экземплярам: перерисовка только при смене суммы
- заказ оформляет обычный эффект

<Demo app="food" title="Заказ еды · @olovyannikov/effector-models" :height="620" open-label="Открыть" source-label="Исходники" />

## Заказ билетов

Бронирование со взрослыми и детьми, у которых разные документы.

- две модели обрабатываются как одна коллекция через
  [`union`](./guide/keyed-models#union)
- бронирование хранит ссылки `{ kind, id }` в поле, за целостностью которого
  следит [`ref`](./guide/keyed-models#ref): удалённый пассажир сам пропадает
  из него
- карточка пассажира — один `useModel(union, ref)`: по `kind` сужаются
  состояние и события

<Demo app="tickets" title="Заказ билетов · @olovyannikov/effector-models" :height="820" open-label="Открыть" source-label="Исходники" />

## Дерево задач

Задачи произвольной вложенности: модель является `child` самой себя, а
удаление узла удаляет всю его ветку.

<Demo app="tree-todo" title="Дерево задач · @olovyannikov/effector-models" :height="640" open-label="Открыть" source-label="Исходники" />

## Заметки: оптимистичное создание

Заметка появляется сразу под временным id и сохраняется в фоне. Создайте
заметку и начните печатать, не дожидаясь сохранения.

- `rename` переносит экземпляр на id с сервера вместе с набранным текстом
- временный id остаётся [алиасом](./guide/keyed-models#алиасы): выбранную
  заметку не нужно переписывать
- хуки читают и пишут по id как есть — настоящему или алиасу

<Demo app="notes" title="Заметки · @olovyannikov/effector-models" :height="560" open-label="Открыть" source-label="Исходники" />

## Форма заказа

Форма со списком позиций на
[`@olovyannikov/effector-forms`](./guide/forms).

- правила — чистые функции; ошибка появляется, когда поле теряет фокус
- строки формы со своими полями и правилами
- ошибка с сервера попадает в поле — попробуйте `taken@example.com`
- каждое поле — отдельная подписка

<Demo app="form" title="Форма заказа · @olovyannikov/effector-forms" :height="640" open-label="Открыть" source-label="Исходники" />

## Запуск локально

```bash
git clone https://github.com/Olovyannikov/effector-kit.git
cd effector-kit
pnpm install
pnpm --filter @examples/todo dev
```
