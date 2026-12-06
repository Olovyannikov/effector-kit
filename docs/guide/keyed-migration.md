# Migrating from `@effector-kit/models`

This page maps the concepts of `@effector-kit/models` to
[models](./models) and [collections](./collections). Every snippet comes from the
[examples](./examples): each application exists in both versions with the
same interface and the same UI test.

## The main difference

In `@effector-kit/models` an instance is a small **graph**: `fn` declares
stores, events and `sample`s, and the runtime runs them for every instance.

A [model](./models#setup) keeps that shape: `fn` with its stores, events and
`sample` becomes the function passed to `model`, and every instance gets its
own units. The rest of this page maps the old API to
[collections](./collections), where the shape changes the most.

In a collection an instance is **data**, and an instance event is a
**reducer**. Everything that is not a pure update of one instance — effects,
reactions to other units, derived data — is written outside, with ordinary
Effector.

| `@effector-kit/models`                 | A collection                                         |
| -------------------------------------- | ---------------------------------------------------- |
| `contract` + `define.store`            | `defaults`                                           |
| events and `sample`s inside `fn`       | `events` — reducers                                  |
| derived stores inside `fn`             | `map` / `combine` over `$instances`, or a hook selector |
| `model.lens...target()`                | an instance event with one id or a list, or `update` |
| `model.lens.where(...).delete()`       | `sample` from `$instances` to `delete`               |
| `child(model)` inside `fn`             | `child({ parent, children, key })` — a field with the parent id |
| `ref(model)` inside `fn`               | a field with ids + `ref({ from, field, to })`        |
| `union` + `lens.match`                 | `union` + one `update` per kind                      |
| aliases | `model.alias` / `model.unalias`, or `rename` when the id simply changes |
| `useModel(model, lens)`                | `useInstanceIds` / `useInstance`                     |
| `useModel(model, { id, retain })`      | `upsert` on an application event + `useInstance`     |
| effects and side logic inside `fn`     | outside the model                                    |

The closest to `fn` is the experimental
[model with an interface](./models#setup) — `model(() => { ... })`:
stores, events, effects and `sample` inside one function, and its own units
for every instance. It fits tens and hundreds of instances; for larger
collections use the table above.

## A model

::: code-group

```ts [@effector-kit/models]
const todoModel = model({
  contract: contract({
    title: define.store(define.schema<TString>(), ''),
    completed: define.store(define.schema<TBoolean>(), false),
  })(),
  fn: ({ title, completed }) => {
    const toggled = createEvent();

    sample({
      clock: toggled,
      source: completed,
      fn: value => !value,
      target: completed,
    });

    return { title, completed, toggled };
  },
});
```

```ts [Collection]
const Todos = collection({
  name: 'todos',
  defaults: { title: '', completed: false },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
  },
});
```

:::

`name` is required: it becomes the sid of the model's state, so the collection is
serialized and seeded like any store.

## Bulk actions

A lens selected instances declaratively. With a collection an instance event
accepts a list of ids, and a selection is an ordinary read of `$instances`.

::: code-group

```ts [@effector-kit/models]
sample({
  clock: allToggled,
  target: todoModel.lens.completed.target(),
});

sample({
  clock: completedCleared,
  target: todoModel.lens.where(todo => todo.completed).delete(),
});
```

```ts [Collection]
sample({
  clock: allToggled,
  source: Todos.$ids,
  fn: (ids, completed) => ({ id: ids, payload: completed }),
  target: Todos.events.completedSet,
});

sample({
  clock: completedCleared,
  source: Todos.$instances,
  fn: todos =>
    Object.entries(todos)
      .filter(([, todo]) => todo.completed)
      .map(([id]) => id),
  target: Todos.delete,
});
```

:::

## Children

A child collection lived inside the parent instance. Now a child is an
instance of its own model that stores the id of its parent.

::: code-group

```ts [@effector-kit/models]
const todoModel = model({
  contract: todoContract,
  fn: ({ title, completed }) => {
    const subtasks = child(subtaskModel);
    const subtaskAdded = createEvent<string>();

    sample({
      clock: subtaskAdded,
      fn: value => ({
        id: createId('subtask'),
        data: { title: value, completed: false },
      }),
      target: subtasks.create,
    });

    return { title, completed, subtasks, subtaskAdded };
  },
});
```

```ts [Collection]
const Subtasks = collection({
  name: 'subtasks',
  defaults: { todoId: '', title: '', completed: false },
});

const subtasks = child({ parent: Todos, children: Subtasks, key: 'todoId' });

sample({
  clock: subtaskAdded,
  source: $lastSubtaskId,
  fn: (lastId, { todoId, title }) => ({
    id: `subtask-${lastId + 1}`,
    data: { todoId, title },
  }),
  target: Subtasks.create,
});
```

:::

Deleting the parent deletes the children in both versions. Unlike the old
`child`, a model can be [its own child](./collections#child) — a tree.

## References and unions

A `ref` was a tracked selection inside the parent. Now it is a field with
ids, and the relation keeps it consistent.

::: code-group

```ts [@effector-kit/models]
const bookingModel = model({
  contract: bookingContract,
  fn: ({ route }) => {
    const passengers = ref(union({ adult: adultModel, child: childModel }));

    sample({
      clock: documentsCleared,
      fn: () => '',
      target: passengers.lens.match({
        adult: adult => adult.passport.target(),
        child: child => child.birthCertificate.target(),
      }),
    });

    return { route, passengers };
  },
});
```

```ts [Collection]
const passengers = union({ adult: Adults, child: Children });

const Bookings = collection({
  name: 'bookings',
  defaults: { route: '', passengers: [] as PassengerRef[] },
});

ref({ from: Bookings, field: 'passengers', to: passengers });

sample({
  clock: documentsCleared,
  source: $booking,
  fn: booking => ({
    id: idsOf(booking?.passengers ?? [], 'adult'),
    data: { passport: '' },
  }),
  target: Adults.update,
});
```

:::

`lens.match` becomes one `update` per kind: each kind is a separate model
with its own fields.

## An instance bound to a screen

`useModel(model, { id, retain: true })` created an instance when a component
mounted. With a collection the instance is created by an application event,
and the component only reads it.

::: code-group

```tsx [@effector-kit/models]
function Menu({ restaurant }: { restaurant: Restaurant }) {
  const order = useModel(orderModel, {
    id: restaurant.id,
    data: { restaurant: restaurant.id },
    retain: true,
  });

  return <Lines lines={order.lines} />;
}
```

```tsx [Collection]
// model: `upsert` keeps an existing order and creates a missing one
sample({
  clock: restaurantOpened,
  fn: restaurant => ({ id: restaurant, data: { restaurant } }),
  target: Orders.upsert,
});

// view
function Menu({ restaurant }: { restaurant: Restaurant }) {
  const lineIds = useChildIds(orderLines, restaurant.id);

  return lineIds.map(id => <Line key={id} id={id} />);
}
```

:::

## React

`useModel` returned a resolved entity: values and `onXxx` handlers in one
object. A collection has separate hooks, and a component subscribes to
exactly what it reads.

The name stays for a [model](./models#setup-component): `useModel(Model, id)`
gives one instance — the values of its stores and its events under their
own names, without the `on` prefix. It takes an id only: no lens, no
`retain`, and it never creates an instance — for an id that is not in the
model it is `null`.

::: code-group

```tsx [@effector-kit/models]
function TodoList() {
  const todos = useModel(todoModel, todoModel.lens);

  return todos.map(todo => (
    <label key={todo.id}>
      <input
        type="checkbox"
        checked={todo.completed}
        onChange={() => todo.onToggled()}
      />
      {todo.title}
    </label>
  ));
}
```

```tsx [Collection]
function TodoList() {
  return useInstanceIds(Todos).map(id => <TodoItem key={id} id={id} />);
}

function TodoItem({ id }: { id: string }) {
  const { state: todo, events } = useCollection(Todos, id);

  if (!todo) return null;

  return (
    <label>
      <input
        type="checkbox"
        checked={todo.completed}
        onChange={() => events.toggled()}
      />
      {todo.title}
    </label>
  );
}
```

:::

## What has no direct counterpart

- **Effects and reactions inside an instance** — in a collection.
  In a [model](./models#setup) they stay inside. A `sample` inside `fn` that
  reacts to an external unit, or an effect whose result lands in the
  instance, moves outside: call the effect with the id in its params and
  write the result with an instance event.
- **`component(...)`.** There is no model-plus-view constructor: a view is a
  regular component that uses the hooks.
