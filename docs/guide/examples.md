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

Pick a restaurant, choose a dish with its additives, collect an order, place
it. The interface repeats the
[food-order](https://github.com/effector/model/tree/main/apps/food-order)
reference application.

- the menu comes from the backend as one nested document; `normalize` puts
  it into two models — restaurants and their dishes, a `child` relation
- the filter by cuisine is a [lens with a source](./lenses#a-predicate-with-a-source)
- the additives being chosen are a model with `autoCreate`: an instance
  appears with the first choice and is deleted when nothing is left
- one order per restaurant; a placed order is deleted together with its
  dishes
- a row of an order is a [computed value](./keyed-models#computed-values):
  what was chosen joined with the prices from the menu; the total is computed
  over the rows
- placing an order is a [task](./keyed-models#tasks) of this order: orders of
  different restaurants are placed independently
- an order that is being placed is closed for changes: a dish of its
  restaurant cannot be added until the answer comes. The request is not
  aborted on purpose — the server may have accepted the order already, and
  placing the changed order again would make a second one
  ([more](./keyed-models#task-abort))

<Demo app="food" title="Food order · @effector-tools/models" :height="720" />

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

Todos nested to any depth, with filters, editing in place and counters of
subtasks. The interface repeats the
[tree-todo-list](https://github.com/effector/model/tree/main/apps/tree-todo-list)
reference application.

- a model is a `child` of itself: deleting a todo deletes its whole branch
- "clear completed" and "toggle all" are [lenses](./lenses): one declaration
  each, for the whole tree at once
- editing is instance events over a draft kept in the todo
- the counters of a todo depend on its branch and on the filter: a
  [computed value](./keyed-models#computed-values) that reads the values of
  the subtasks
- the initial tree is a nested document put into the model with
  `normalize`: the level of subtasks is `recursive`

<Demo app="tree-todo" title="Tree todo list · @effector-tools/models" :height="720" />

## Notes: optimistic creation

A note appears at once under a draft id and is saved in the background.
Create a note and start typing before it is saved; pin it and let the server
refuse.

- `rename` moves the instance to the server id together with what was typed
- the draft id stays as an [alias](./keyed-models#aliases): the
  selection is never rewritten
- hooks read and write by the id as it is, real or alias
- pinning is an optimistic [task](./keyed-models#tasks): turn on "the server
  refuses" and the pin goes back, while the typed text stays

<Demo app="notes" title="Notes · @effector-tools/models" :height="560" />

## Downloads: work that can be cancelled

Files are downloaded independently, each with its progress. Start all of
them, cancel one, remove another on the way.

- a download is a [task](./keyed-models#tasks) of its file: every file has
  its own run, and "Download all" starts them with one `start` of a list
- "Cancel" is `abort`: the `signal` given to the request is aborted, and the
  request [stops by itself](./keyed-models#task-abort) — the progress freezes
  where it was
- the progress is written by `update` from the
  [context of the task](./keyed-models#task-update): a callback of the
  request goes straight into its file
- removing a file on the way needs no command: deleting an instance stops
  its run
- how a download ended — downloaded, cancelled, failed — is written from the
  facts `done`, `aborted` and `failed`
- the row of a file is one `useModel` and `useTaskPending`

<Demo app="downloads" title="Downloads · @effector-tools/models" :height="560" />

## Run locally

```bash
git clone https://github.com/Olovyannikov/effector-kit.git
cd effector-kit
pnpm install
pnpm --filter @examples/todo dev
```
