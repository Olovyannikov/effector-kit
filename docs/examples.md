# Examples

Complete applications from the
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps)
directory, running right on this page. Each one has model tests and a UI
test.

All of them are built on [`@olovyannikov/effector-models`](./guide/keyed-models).

## Todo list

A todo list with subtasks.

- a todo is a model instance, an instance event is a pure reducer
- subtasks are a [`child`](./guide/keyed-models#child) relation: they are
  deleted together with their todo
- "mark all" and "clear completed" are one `update` and one `delete` with a
  list of ids
- every item is one [`useModel`](./guide/keyed-models#react) and subscribes
  to its own instance

<Demo app="todo" title="Todo list · @olovyannikov/effector-models" :height="560" />

## Food order

Pick a restaurant, collect an order, place it.

- one order per restaurant: `upsert` keeps an existing order, so it survives
  navigation
- order lines are a `child` relation and are deleted together with the
  placed order
- the total is an aggregate over the children: it rerenders only when the
  number changes
- a regular effect places the order

<Demo app="food" title="Food order · @olovyannikov/effector-models" :height="620" />

## Tickets order

A booking with adults and children that have different documents.

- two models handled as one collection with
  [`union`](./guide/keyed-models#union)
- the booking keeps `{ kind, id }` references in a field kept consistent by
  [`ref`](./guide/keyed-models#ref): a deleted passenger disappears from it
  by itself
- a passenger card is one `useModel(union, ref)`: `kind` narrows the state
  and the events

<Demo app="tickets" title="Tickets order · @olovyannikov/effector-models" :height="820" />

## Tree todo list

Todos nested to any depth: a model is a `child` of itself, and deleting a
node deletes its whole branch.

<Demo app="tree-todo" title="Tree todo list · @olovyannikov/effector-models" :height="640" />

## Notes: optimistic creation

A note appears at once under a draft id and is saved in the background.
Create a note and start typing before it is saved.

- `rename` moves the instance to the server id together with what was typed
- the draft id stays as an [alias](./guide/keyed-models#aliases): the
  selection is never rewritten
- hooks read and write by the id as it is, real or alias

<Demo app="notes" title="Notes · @olovyannikov/effector-models" :height="560" />

## Order form

A form with a list of items on
[`@olovyannikov/effector-forms`](./guide/forms).

- rules are pure functions; an error appears when the field loses focus
- rows of the form with their own fields and rules
- an error from the server is put into the field — try `taken@example.com`
- every field is its own subscription

<Demo app="form" title="Order form · @olovyannikov/effector-forms" :height="640" />

## Run locally

```bash
git clone https://github.com/Olovyannikov/effector-kit.git
cd effector-kit
pnpm install
pnpm --filter @examples/todo dev
```
