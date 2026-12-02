# Линзы

Линза — это декларативная выборка экземпляров. Она отвечает на вопрос «какие
экземпляры?» и даёт для них юниты Effector.

У каждой модели есть корневая линза: `model.lens`. Она повторяет API, которое
вернула `fn`, включая вложенные обычные объекты.

## Юниты линзы

### `target()`

Событие, которое вызывает юнит в **каждом выбранном экземпляре**.

```ts
const allReset = createEvent<number>();

sample({
  clock: allReset,
  target: counterModel.lens.count.target(),
});
```

Передайте функцию, чтобы преобразовать payload:

```ts
counterModel.lens.count.target((message: { count: number }) => message.count);
```

Обращение к линзе, под которую ничего не подошло, — это no-op.

### `clock()`

Событие, которое срабатывает, когда юнит обновился в любом выбранном
экземпляре.

```ts
sample({
  clock: counterModel.lens.count.clock(),
  target: analyticsTrackedFx,
});
```

### `delete()`

Событие, которое удаляет все выбранные экземпляры.

```ts
const emptyCleared = counterModel.lens.where(item => item.count === 0).delete();
```

::: tip Объявляйте один раз
`target()`, `clock()` и `delete()` объявляют юниты. Вызывайте их на уровне
модуля или внутри `fn`, как любое другое объявление Effector, — не в рендере
и не в обработчике события. Повторные вызовы `target()` / `clock()` на одной
и той же линзе возвращают тот же юнит.
:::

## Выборка

### `where(predicate)`

```ts
counterModel.lens.where(item => item.count > 0).count.target();
counterModel.lens.where(item => item.id === 'a').count.target();
```

Предикат получает данные экземпляра и `id`.

### `ids(...ids)`

```ts
counterModel.lens.ids('a').count.target();
counterModel.lens.ids('a', 'c').count.target();
```

В качестве id можно передавать [алиасы](./models#aliases).

### `first()`, `last()`, `single()`

Сужают выборку до одного экземпляра. `single()` срабатывает, только когда
выбран ровно один экземпляр.

```ts
counterModel.lens.first().count.target();
counterModel.lens.ids('a').single().count.target();
```

В React суженная линза заставляет `useModel` вернуть одну сущность вместо
массива.

### `props<T>()`

Позволяет использовать payload действия внутри предиката — например, чтобы
направить сообщение из сокета в нужный экземпляр:

```ts
type Message = { id: string; count: number };

const messageReceived = createEvent<Message>();

sample({
  clock: messageReceived,
  target: counterModel.lens
    .props<Message>()
    .where((item, message) => item.id === message.id)
    .count.target(message => message.count),
});
```

## Вложенные объекты

Линза повторяет форму объекта, который вернула `fn`:

```ts
const settingsModel = model({
  contract: settingsContract,
  fn: ({ title }) => {
    const $opened = createStore(false);
    const toggled = createEvent();

    sample({
      clock: toggled,
      source: $opened,
      fn: value => !value,
      target: $opened,
    });

    return { title, panel: { $opened, toggled } };
  },
});

settingsModel.lens.panel.toggled.target();
settingsModel.lens.panel.$opened.clock();
```

## Дети

[Дочерняя модель](./composition#child), возвращённая из `fn`, доступна через
линзу родителя. К детям обращаются по их собственным id:

```ts
listModel.lens.ids('list-1').items.ids('item-7').completed.target();
listModel.lens
  .ids('list-1')
  .items.where(item => item.id === 'item-7')
  .completed.target();
```

## Алиасы из линзы

`addAlias()` создаёт алиас для единственного выбранного экземпляра:

```ts
const aliasAdded = createEvent<string>();

sample({
  clock: aliasAdded,
  target: counterModel.lens.ids('a1').addAlias(),
});
```

Если под линзу подошло ноль или несколько экземпляров, ничего не происходит.
