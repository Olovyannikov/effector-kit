# Examples

Complete applications from the
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps)
directory, running right on this page. Each one has model tests and a UI
test.

Every example exists in two versions with the same interface: on
`@effector-kit/models` and on [keyed models](./guide/keyed-models)
(`@olovyannikov/effector-models`).

## Todo list

A todo list with subtasks.

- a todo is a model instance
- subtasks are a [`child`](./guide/composition#child) collection
- "mark all" and "clear completed" are [lenses](./guide/lenses)
- the list is rendered with `useModel(model, lens)`

<Demo app="todo-list" title="Todo list · @effector-kit/models" :height="560" />

On keyed models: subtasks are a `child` relation, every item subscribes to
its own instance.

<Demo app="todo-next" title="Todo list · @olovyannikov/effector-models" :height="560" />

## Food order

Pick a restaurant, collect an order, place it.

- one order per restaurant, bound by id with `retain: true`, survives
  navigation
- order lines are a `child` collection
- a regular effect deletes the order when it is placed

<Demo app="food-order" title="Food order · @effector-kit/models" :height="620" />

On keyed models: `upsert` keeps an existing order, lines are deleted together
with the placed order.

<Demo app="food-next" title="Food order · @olovyannikov/effector-models" :height="620" />

## Tickets order

A booking with adults and children that have different documents.

- two models handled as one collection with
  [`union`](./guide/composition#union)
- the booking tracks passengers with a [`ref`](./guide/composition#ref)
- `lens.match` routes one action to different fields
- the booking is created on an explicit `appStarted` event

<Demo app="tickets-order" title="Tickets order · @effector-kit/models" :height="820" />

On keyed models: the booking keeps `{ kind, id }` references, a deleted
passenger disappears from it by itself.

<Demo app="tickets-next" title="Tickets order · @olovyannikov/effector-models" :height="820" />

## Tree todo list

Todos nested to any depth — only on keyed models: a model is a `child` of
itself, and deleting a node deletes its whole branch.

<Demo app="tree-todo-next" title="Tree todo list · @olovyannikov/effector-models" :height="640" />

## Notes: optimistic creation

A note appears at once under a draft id and is saved in the background —
only on keyed models. Create a note and start typing before it is saved.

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
pnpm --filter @effector-kit/todo-list-app dev
```
