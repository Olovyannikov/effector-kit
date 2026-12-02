# useModel

`useModel` connects models to React. What it returns is a plain object:

- stores become **values**
- events and effects become **`onXxx` handlers** (`toggled` → `onToggled`)
- a `child` or a `ref` becomes an **array of entities**
- nested plain objects are resolved recursively
- `id` is the instance id

```bash
pnpm add @effector-kit/react effector-react react
```

## A list by a lens

```tsx
function PositiveCounters() {
  const counters = useModel(
    counterModel,
    counterModel.lens.where(item => item.count > 0),
  );

  return (
    <ul>
      {counters.map(counter => (
        <li key={counter.id}>
          <button onClick={() => counter.onIncremented()} type="button">
            {counter.count}
          </button>
        </li>
      ))}
    </ul>
  );
}
```

A lens narrowed with `first()`, `last()` or `single()` gives one entity or
`undefined`:

```tsx
const chat = useModel(chatModel, chatModel.lens.ids(chatId).single());

if (!chat) return null;
```

::: tip
Create lenses outside of components (or memoize them): a lens is a
declaration, not a value to rebuild on every render.
:::

## An instance owned by a component

Without a lens, `useModel` creates an instance when the component mounts and
deletes it when the component unmounts.

```tsx
function CounterScreen() {
  const counter = useModel(counterModel, { data: { count: 10 } });

  return (
    <button onClick={() => counter.onIncremented()} type="button">
      {counter.count}
    </button>
  );
}
```

## An instance by id

Pass `id` to bind the component to a particular instance. If it does not
exist, it is created.

```tsx
function Order({ restaurantId }: { restaurantId: string }) {
  const order = useModel(orderModel, {
    id: restaurantId,
    data: { restaurant: restaurantId },
    retain: true,
  });

  return <div>{order.lines.length} dishes</div>;
}
```

`id` may be an [alias](./models#aliases).

## Lifetime rules

- Several hooks with the same `id` share one instance. It is deleted when
  the last of them unmounts.
- An instance that already existed when the hook mounted is only borrowed:
  the hook neither resets nor deletes it.
- `retain: true` — the hook never deletes the instance. Use it when the
  lifetime follows application state, not a React mount.
- A `Suspense` boundary hiding a mounted subtree does not destroy the
  instance.
- Without an `id`, one is derived from React `useId`, so server and client
  renders agree.

## Options

| Option    | Description                                              |
| --------- | -------------------------------------------------------- |
| `id`      | bind to an instance with this id (or alias)              |
| `data`    | initial contract data for a created instance             |
| `retain`  | do not delete the instance on unmount                    |
| `mounted` | payload for the `mounted` event of a [component](./component) |
| `scope`   | use this scope instead of the one from `Provider`        |

## Stability

Handlers keep their identity between renders, and the entity is the same
object while nothing in it has changed. Both are safe for `memo` and
dependency arrays:

```tsx
useEffect(() => {
  chat.onOpened();
}, [chat.onOpened]);
```

## Typing an entity

```tsx
import type { ReactModelEntity } from '@effector-kit/react';

interface Props {
  todo: ReactModelEntity<typeof todoModel>;
}
```
