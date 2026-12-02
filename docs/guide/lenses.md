# Lenses

A lens is a declarative selection of instances. It answers "which
instances?" and then gives you Effector units for them.

Every model has a root lens: `model.lens`. It mirrors the API returned from
`fn`, including nested plain objects.

## Units of a lens

### `target()`

An event that calls the unit in **every selected instance**.

```ts
const allReset = createEvent<number>();

sample({
  clock: allReset,
  target: counterModel.lens.count.target(),
});
```

Pass a function to map the payload:

```ts
counterModel.lens.count.target((message: { count: number }) => message.count);
```

Targeting a lens that matches nothing is a no-op.

### `clock()`

An event that fires when the unit updates in any selected instance.

```ts
sample({
  clock: counterModel.lens.count.clock(),
  target: analyticsTrackedFx,
});
```

### `delete()`

An event that deletes all selected instances.

```ts
const emptyCleared = counterModel.lens.where(item => item.count === 0).delete();
```

::: tip Declare once
`target()`, `clock()` and `delete()` declare units. Call them at module level
or inside `fn`, like any other Effector declaration — not in a render or an
event handler. Repeated `target()` / `clock()` calls on the same lens return
the same unit.
:::

## Selecting

### `where(predicate)`

```ts
counterModel.lens.where(item => item.count > 0).count.target();
counterModel.lens.where(item => item.id === 'a').count.target();
```

The predicate receives the instance data plus `id`.

### `ids(...ids)`

```ts
counterModel.lens.ids('a').count.target();
counterModel.lens.ids('a', 'c').count.target();
```

Ids may be [aliases](./models#aliases).

### `first()`, `last()`, `single()`

Narrow the selection to one instance. `single()` matches only when exactly
one instance is selected.

```ts
counterModel.lens.first().count.target();
counterModel.lens.ids('a').single().count.target();
```

With React, a narrowed lens makes `useModel` return one entity instead of an
array.

### `props<T>()`

Use the payload of the action inside the predicate — for example, to route a
socket message to the right instance:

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

## Nested objects

The lens follows the shape returned from `fn`:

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

## Children

A [child model](./composition#child) returned from `fn` is reachable through
the parent lens. Children are addressed by their own ids:

```ts
listModel.lens.ids('list-1').items.ids('item-7').completed.target();
listModel.lens
  .ids('list-1')
  .items.where(item => item.id === 'item-7')
  .completed.target();
```

## Aliases from a lens

`addAlias()` creates an alias for the single selected instance:

```ts
const aliasAdded = createEvent<string>();

sample({
  clock: aliasAdded,
  target: counterModel.lens.ids('a1').addAlias(),
});
```

If the lens matches zero or several instances, nothing happens.
