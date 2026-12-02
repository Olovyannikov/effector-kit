# component

`component` declares a model and its view together. It is a shortcut for
"create a model, call `useModel`, render".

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

Contract fields are props: they are the initial data of the instance.

## Lifecycle events

`model` receives two more arguments: `mounted` and `unmounted`.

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

Every prop that is not a contract field goes to the payload of `mounted`.

## One owned child: `Component.create`

When a parent needs exactly one child model — a page and its dialog — create
it inside the parent model.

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

- inside `model`, `dialog` has model-shaped units (`dialog.open`)
- inside `view`, `dialog` is a resolved entity (`dialog.opened`,
  `dialog.onOpen`) and can be passed to `<Dialog model={dialog} />`

`Component.create` can also be called outside of any model to control an
instance from the outside:

```tsx
const controlled = Counter.create({ count: 5 });

<Counter model={controlled} />;
```

## Many children: `child(Component.model)`

`Component.model` is a regular model. Use it with
[`child`](./composition#child) when a parent owns a collection:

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

## Generic components

Wrap `component` in a function and pass the type to the contract factory:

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
