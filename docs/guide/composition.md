# Child, ref, union

Three ways to connect models.

|               | Who owns the instances | Typical use                    |
| ------------- | ---------------------- | ------------------------------ |
| `child`       | the parent instance    | rows of a list, lines of an order |
| `ref`         | nobody (tracked only)  | selection, attached entities   |
| `union`       | —                      | several models as one collection |

## child {#child}

`child(model)` creates a collection that lives **inside** a parent instance.
Every parent gets its own isolated collection.

```ts
import { child } from '@effector-kit/models';

const orderModel = model({
  contract: orderContract,
  fn: ({ restaurant }) => {
    const lines = child(orderLineModel);

    const dishAdded = createEvent<Dish>();
    const lineRemoved = createEvent<string>();

    sample({
      clock: dishAdded,
      source: lines.$instances,
      filter: (current, dish) => !(dish.id in current),
      fn: (_, dish) => ({
        id: dish.id,
        data: { name: dish.name, price: dish.price, amount: 1 },
      }),
      target: lines.create,
    });

    sample({ clock: lineRemoved, target: lines.delete });

    return { restaurant, lines, dishAdded, lineRemoved };
  },
});
```

- `lines.create`, `lines.delete` and `lines.$instances` work in the context
  of the current parent instance
- deleting the parent deletes its children
- children are reachable through the parent lens:
  `orderModel.lens.ids('napoli').lines.first().increased.target()`

::: warning No recursion yet
A model cannot be a child of itself. Trees have to be modeled with a fixed
depth or with ids and a `ref` — or with [keyed models](./keyed-models#child),
where a model can be its own child.
:::

## ref {#ref}

`ref(model)` tracks instances that live elsewhere. The parent does not own
them: it only remembers their ids.

```ts
import { ref } from '@effector-kit/models';

const dashboardModel = model({
  contract: dashboardContract,
  fn: ({ name }) => {
    const selected = ref(counterModel);

    const tracked = createEvent<string>();
    const untracked = createEvent<string>();
    const selectedReset = createEvent<number>();

    sample({ clock: tracked, target: selected.add });
    sample({ clock: untracked, target: selected.remove });

    // Only the tracked instances are targeted.
    sample({
      clock: selectedReset,
      target: selected.lens.count.target(),
    });

    return { name, selected, tracked, untracked, selectedReset };
  },
});
```

| Unit               | Description                    |
| ------------------ | ------------------------------ |
| `selected.add`     | start tracking an id           |
| `selected.remove`  | stop tracking an id            |
| `selected.$ids`    | tracked ids                    |
| `selected.lens`    | a lens over tracked instances  |

When a tracked instance is deleted with `model.delete`, the ref forgets it.

## union {#union}

`union({ ... })` groups several models under keys. Use it through a lens or
a ref.

```ts
import { ref, union } from '@effector-kit/models';

const bookingModel = model({
  contract: bookingContract,
  fn: ({ route }) => {
    const passengers = ref(union({ adult: adultModel, child: childModel }));

    const adultAdded = createEvent<string>();
    const documentsCleared = createEvent();

    sample({ clock: adultAdded, target: passengers.add.adult });

    // One action, a different target for every variant.
    sample({
      clock: documentsCleared,
      fn: () => '',
      target: passengers.lens.match({
        adult: adult => adult.passport.target(),
        child: child => child.birthCertificate.target(),
      }),
    });

    return { route, passengers, adultAdded, documentsCleared };
  },
});
```

For a union ref, `add` and `remove` are objects with one event per key:
`passengers.add.adult(id)`, `passengers.remove.child(id)`.

### Union lens

| Method            | Description                                         |
| ----------------- | --------------------------------------------------- |
| `match({...})`    | route an action to a sub-lens per variant           |
| `only(...keys)`   | keep only some variants                             |
| `where(fn)`       | filter; the third argument has `match` and `uniqueId` |
| `ids(...ids)`     | filter by ids built with `lens.uniqueId(key, id)`   |
| `first()`, `last()`, `single()` | narrow to one entity                  |
| `delete()`        | delete the selected instances of every variant      |

```ts
passengers.lens.only('adult').adult.passport.target();

passengers.lens.where((entity, _, ctx) =>
  ctx.match({
    adult: adult => adult.passport.length === 0,
    child: child => child.age < 2,
  }),
);
```
