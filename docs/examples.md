# Examples

Complete applications from the
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps)
directory, running right on this page. Each one has model tests and a UI
test.

All of them are built on [`@olovyannikov/effector-models`](./guide/keyed-models).
The first three also exist on the original runtime, `@effector-kit/models`,
with the same interface — open the block under an example to compare.

## Todo list

A todo list with subtasks.

- a todo is a model instance, an instance event is a pure reducer
- subtasks are a [`child`](./guide/keyed-models#child) relation: they are
  deleted together with their todo
- "mark all" and "clear completed" are one `update` and one `delete` with a
  list of ids
- every item is one [`useModel`](./guide/keyed-models#react) and subscribes
  to its own instance

<Demo app="todo-next" title="Todo list · @olovyannikov/effector-models" :height="560" />

::: details The same on the original runtime

- subtasks are a [`child`](./guide/composition#child) collection
- "mark all" and "clear completed" are [lenses](./guide/lenses)
- the list is rendered with `useModel(model, lens)`

<Demo app="todo-list" title="Todo list · @effector-kit/models" :height="560" />

:::

## Food order

Pick a restaurant, collect an order, place it.

- one order per restaurant: `upsert` keeps an existing order, so it survives
  navigation
- order lines are a `child` relation and are deleted together with the
  placed order
- the total is an aggregate over the children: it rerenders only when the
  number changes
- a regular effect places the order

<Demo app="food-next" title="Food order · @olovyannikov/effector-models" :height="620" />

::: details The same on the original runtime

- one order per restaurant, bound by id with `retain: true`
- order lines are a `child` collection
- a regular effect deletes the order when it is placed

<Demo app="food-order" title="Food order · @effector-kit/models" :height="620" />

:::

## Tickets order

A booking with adults and children that have different documents.

- two models handled as one collection with
  [`union`](./guide/keyed-models#union)
- the booking keeps `{ kind, id }` references in a field kept consistent by
  [`ref`](./guide/keyed-models#ref): a deleted passenger disappears from it
  by itself
- a passenger card is one `useModel(union, ref)`: `kind` narrows the state
  and the events

<Demo app="tickets-next" title="Tickets order · @olovyannikov/effector-models" :height="820" />

::: details The same on the original runtime

- [`union`](./guide/composition#union) and
  [`ref`](./guide/composition#ref)
- `lens.match` routes one action to different fields
- the booking is created on an explicit `appStarted` event

<Demo app="tickets-order" title="Tickets order · @effector-kit/models" :height="820" />

:::

## Tree todo list

Todos nested to any depth: a model is a `child` of itself, and deleting a
node deletes its whole branch.

<Demo app="tree-todo-next" title="Tree todo list · @olovyannikov/effector-models" :height="640" />

## Notes: optimistic creation

A note appears at once under a draft id and is saved in the background.
Create a note and start typing before it is saved.

- `rename` moves the instance to the server id together with what was typed
- the draft id stays as an [alias](./guide/keyed-models#aliases): the
  selection is never rewritten
- hooks read and write by the id as it is, real or alias

<Demo app="notes-next" title="Notes · @olovyannikov/effector-models" :height="560" />

## Run locally

```bash
git clone https://github.com/Olovyannikov/effector-kit.git
cd effector-kit
pnpm install
pnpm --filter @effector-kit/todo-next-app dev
```
