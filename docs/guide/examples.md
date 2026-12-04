# Examples: models

Complete applications from the
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps)
directory, running right on this page. Each one has model tests and a UI
test.

All of them are built on [`@effector-tools/models`](./keyed-models); the
example of a form is on [its own page](./forms-examples).

## Todo list

A todo list with subtasks.

- a todo is a model instance, an instance event is a pure reducer
- subtasks are a [`child`](./keyed-models#child) relation: they are
  deleted together with their todo
- filters, counters, "mark all" and "clear completed" are
  [lenses](./lenses)
- every item is one [`useModel`](./keyed-models#react) and subscribes
  to its own instance

<Demo app="todo" title="Todo list · @effector-tools/models" :height="560" />

## Food order

Pick a restaurant, collect an order, place it.

- one order per restaurant: `upsert` keeps an existing order, so it survives
  navigation
- order lines are a `child` relation and are deleted together with the
  placed order
- the total is an aggregate over the children: it rerenders only when the
  number changes
- a regular effect places the order

<Demo app="food" title="Food order · @effector-tools/models" :height="620" />

## Tickets order

A list of passengers of an order: every passenger is a small form with a
document, and the fields of the document depend on its type. The interface
repeats the
[tickets-order](https://github.com/effector/model/tree/main/apps/tickets-order)
reference application.

- a passenger is a model instance; the amount of passengers is `set`: it
  keeps those who stay and adds or drops the rest
- an edit of a document that fits only some of its types is an instance
  event — a reducer that returns the passenger as is for another type
- errors are a derived store over the model: a yup schema checked
  synchronously, so they never lag behind the values
- a card is one `useModel` and rerenders alone

<Demo app="tickets" title="Tickets order · @effector-tools/models" :height="900" />

## Booking

A booking with adults and children that have different documents.

- two models handled as one collection with
  [`union`](./keyed-models#union)
- the booking keeps `{ kind, id }` references in a field kept consistent by
  [`ref`](./keyed-models#ref): a deleted passenger disappears from it
  by itself
- a passenger card is one `useModel(union, ref)`: `kind` narrows the state
  and the events

<Demo app="booking" title="Booking · @effector-tools/models" :height="820" />

## Tree todo list

Todos nested to any depth: a model is a `child` of itself, and deleting a
node deletes its whole branch.

<Demo app="tree-todo" title="Tree todo list · @effector-tools/models" :height="640" />

## Notes: optimistic creation

A note appears at once under a draft id and is saved in the background.
Create a note and start typing before it is saved.

- `rename` moves the instance to the server id together with what was typed
- the draft id stays as an [alias](./keyed-models#aliases): the
  selection is never rewritten
- hooks read and write by the id as it is, real or alias

<Demo app="notes" title="Notes · @effector-tools/models" :height="560" />

## Run locally

```bash
git clone https://github.com/Olovyannikov/effector-kit.git
cd effector-kit
pnpm install
pnpm --filter @examples/todo dev
```
