# component

`component` объявляет модель и её представление вместе. Это сокращение для
«создать модель, вызвать `useModel`, отрисовать».

```tsx
import { createEvent, sample } from 'effector';
import { component } from '@effector-kit/react';
import { contract, define, type TNumber } from '@effector-kit/models';

export const Counter = component({
  contract: contract({
    count: define.store(define.schema<TNumber>(), 0),
  })(),
  model: ({ count }) => {
    const incremented = createEvent();

    sample({
      clock: incremented,
      source: count,
      fn: value => value + 1,
      target: count,
    });

    return { count, incremented };
  },
  view: ({ id, count, onIncremented }) => (
    <button onClick={() => onIncremented()} type="button">
      {id}: {count}
    </button>
  ),
});
```

```tsx
<Counter count={5} />
```

Поля контракта — это пропсы: они задают начальные данные экземпляра.

## События жизненного цикла

`model` получает ещё два аргумента: `mounted` и `unmounted`.

```tsx
const Chat = component({
  contract: chatContract,
  model: ({ title }, mounted: Event<{ userId: string }>, unmounted) => {
    sample({
      clock: mounted,
      fn: ({ userId }) => userId,
      target: historyRequested,
    });

    sample({ clock: unmounted, target: connectionClosed });

    return { title };
  },
  view: ({ title }) => <h1>{title}</h1>,
});

<Chat title="General" userId="u1" />;
```

Каждый проп, который не является полем контракта, попадает в payload события
`mounted`.

## Один собственный ребёнок: `Component.create`

Когда родителю нужна ровно одна дочерняя модель — страница и её диалог, —
создайте её внутри модели родителя.

```tsx
const Dialog = component({
  contract: contract({
    opened: define.store(define.schema<TBoolean>(), false),
  })(),
  model: ({ opened }) => {
    const open = createEvent();
    const close = createEvent();

    sample({ clock: open, fn: () => true, target: opened });
    sample({ clock: close, fn: () => false, target: opened });

    return { opened, open, close };
  },
  view: ({ opened, onClose }) =>
    opened ? (
      <dialog open>
        <button onClick={() => onClose()} type="button">
          Close
        </button>
      </dialog>
    ) : null,
});

const Page = component({
  contract: pageContract,
  model: ({ title }) => {
    const dialog = Dialog.create({ opened: false });
    const dialogRequested = createEvent();

    sample({ clock: dialogRequested, target: dialog.open });

    return { title, dialog, dialogRequested };
  },
  view: ({ title, dialog, onDialogRequested }) => (
    <section>
      <h1>{title}</h1>
      <button onClick={() => onDialogRequested()} type="button">
        Open
      </button>
      <Dialog model={dialog} />
    </section>
  ),
});
```

- внутри `model` у `dialog` юниты в форме модели (`dialog.open`)
- внутри `view` `dialog` — уже развёрнутая сущность (`dialog.opened`,
  `dialog.onOpen`), её можно передать в `<Dialog model={dialog} />`

`Component.create` можно вызвать и вне модели, чтобы управлять экземпляром
снаружи:

```tsx
const controlled = Counter.create({ count: 5 });

<Counter model={controlled} />;
```

## Много детей: `child(Component.model)`

`Component.model` — обычная модель. Используйте её с
[`child`](./composition#child), когда родитель владеет коллекцией:

```tsx
const Dashboard = component({
  contract: dashboardContract,
  model: ({ title }) => {
    const cards = child(Counter.model);

    return { title, cards };
  },
  view: ({ title, cards }) => (
    <section>
      <h1>{title}</h1>
      {cards.map(card => (
        <span key={card.id}>{card.count}</span>
      ))}
    </section>
  ),
});
```

## Обобщённые компоненты

Оберните `component` в функцию и передайте тип в фабрику контракта:

```tsx
function createSelect<Value extends string>() {
  return component({
    contract: makeValueContract<{ Value: Value }>(),
    model: ({ value, change }) => {
      sample({ clock: change, target: value });

      return { value, change };
    },
    view: ({ value }) => <span>{value}</span>,
  });
}
```
