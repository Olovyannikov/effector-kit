# Why dynamic models

Effector units are static. Stores, events and effects are created once, at
module level, and live as long as the application does. That is what makes
the graph predictable, serializable and fast.

Real interfaces are less static. A chat list, a board of cards, a set of tabs
or the rows of a form all need **the same logic many times**, and the number
of copies follows the data.

## What people usually do

**One store with a map.** Keep `Record<id, Item>` in a single store and write
every handler as "find the item, copy the map, replace the item". It works,
but the logic of one item is never written as the logic of one item, and
every derived value has to be computed for the whole collection.

**Factories called at runtime.** Call a function that creates units for each
new item. Units created at runtime stay in the graph forever unless you
manage `withRegion` and `clearNode` yourself, and they do not get stable ids
for SSR.

## What a dynamic model gives you

A model is described once, with ordinary Effector code, as if there were a
single item:

```ts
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

The units inside `fn` are created **once**. An instance is just data: the
runtime routes every computation to the data of the instance it was started
for. Creating a thousand todos creates a thousand small objects, not a
thousand graphs.

On top of that you get:

- [lenses](./lenses) to address instances without carrying ids around
- [`child`, `ref` and `union`](./composition) to compose models
- [React bindings](./use-model) that manage instance lifetime for you

## Relation to `@effector/model`

The idea comes from the experimental
[dynamic models](https://effector.dev/en/essentials/dynamic-models/) in the
Effector documentation. `effector-kit` explores the same problem with a
different API: contracts, lenses and component-oriented React bindings.
Both are experimental.
