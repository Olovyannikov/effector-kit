# Модели и контракты

## Контракт

Контракт описывает данные одного экземпляра.

```ts
import {
  contract,
  define,
  type TNumber,
  type TString,
} from '@effector-kit/models';

const makeCounterContract = contract({
  label: define.store(define.schema<TString>(), ''),
  count: define.store(define.schema<TNumber>(), 0),
  reset: define.event(define.schema<TNumber>()),
});

const counterContract = makeCounterContract();
```

- `define.store(schema, defaultValue)` — изменяемый стор
- `define.event(schema)` — событие
- `contract(shape)` возвращает фабрику; вызовите её, чтобы получить контракт

Типы описываются хелперами схемы: `TString`, `TNumber`, `TBoolean`, `TVoid`,
`TArray`, `TObject`, `TRecord`, `TUnion`, `TIntersect`, `TEnum`.

::: warning Зарезервированное имя
`id` зарезервирован под идентификатор экземпляра. Его нельзя использовать как
поле контракта или ключ верхнего уровня в объекте, который возвращает `fn`.
:::

### Обобщённые контракты

Используйте `TRef<'Name'>` как параметр типа и передайте настоящий тип в
фабрику:

```ts
const makeValueContract = contract({
  value: define.store(define.schema<TRef<'Value'>>(), '' as never),
  change: define.event(define.schema<TRef<'Value'>>()),
});

const stringValueContract = makeValueContract<{ Value: string }>();
```

## Модель

```ts
import { createEvent, sample } from 'effector';
import { model } from '@effector-kit/models';

const counterModel = model({
  contract: counterContract,
  fn: ({ label, count, reset }) => {
    const incremented = createEvent();

    sample({
      clock: incremented,
      source: count,
      fn: value => value + 1,
      target: count,
    });

    sample({ clock: reset, target: count });

    return { label, count, incremented, reset };
  },
});
```

`fn` выполняется **один раз**. Всё, что она вернула, становится API модели:
сторы, события, эффекты, вложенные обычные объекты, [дочерние модели и
ссылки](./composition).

### Локальные и производные сторы

Сторы, созданные внутри `fn`, тоже принадлежат экземпляру:

```ts
fn: ({ count }) => {
  const $opened = createStore(false);
  const $isEmpty = count.map(value => value === 0);

  return { count, panel: { $opened }, $isEmpty };
},
```

### Внешние юниты

Модель может читать и вызывать юниты, объявленные вне её:

```ts
const $filter = createStore<'all' | 'active'>('all');

const todoModel = model({
  contract: todoContract,
  fn: ({ completed }) => {
    const $visible = combine(completed, $filter, (isCompleted, filter) =>
      filter === 'all' ? true : !isCompleted,
    );

    return { completed, $visible };
  },
});
```

`sample`, у которого `clock` — внешний юнит, срабатывает для **каждого**
экземпляра.

## Экземпляры

```ts
counterModel.create({ id: 'a', data: { label: 'A', count: 1 } });
counterModel.create([
  { id: 'b', data: { label: 'B', count: 2 } },
  { id: 'c', data: { label: 'C', count: 3 } },
]);

counterModel.delete('a');
counterModel.delete(['b', 'c']);
```

| Юнит                 | Описание                                   |
| -------------------- | ------------------------------------------ |
| `model.create`       | создать один или несколько экземпляров     |
| `model.delete`       | удалить по id, алиасу или их списку        |
| `model.$instances`   | `Record<id, data>` живых экземпляров       |
| `model.$aliases`     | `Record<aliasId, instanceId>`              |
| `model.lens`         | корневая [линза](./lenses)                 |
| `model.static(data)` | обычные юниты с формой API модели          |

### `$instances`

Объекты экземпляров изменяемы: рантайм использует их идентичность как
контекст экземпляра. Когда меняется стор любого экземпляра, `$instances`
получает **новую ссылку на коллекцию** с теми же объектами внутри, поэтому
производные сторы остаются актуальными:

```ts
const $completedCount = todoModel.$instances.map(
  todos => Object.values(todos).filter(todo => todo.completed).length,
);
```

Не полагайтесь на идентичность объекта экземпляра, чтобы отследить
изменения.

## Алиасы {#aliases}

Алиас позволяет обращаться к одному экземпляру по нескольким id — например,
по временному клиентскому id и по id, выданному сервером.

```ts
chatModel.create({ id: 'server-id', data: { title: 'Chat' } });
chatModel.addAlias({ aliasId: 'draft-id', instanceId: 'server-id' });

// Targets the original instance.
chatModel.lens.ids('draft-id').title.target();

chatModel.removeAlias('draft-id');
```

Правила:

- удаление экземпляра удаляет все его алиасы
- удаление по алиасу удаляет исходный экземпляр
- создание экземпляра с id, совпадающим с алиасом, удаляет этот алиас
- настоящий id экземпляра всегда важнее алиаса с тем же значением

## `model.static(data)`

Обычные юниты Effector с формой API модели, не привязанные ни к одному
экземпляру. Удобно для единственной всегда живой копии:

```ts
const api = counterModel.static({ label: 'Total', count: 10 });

api.count.getState(); // 10
```
