# Examples: models

Complete applications from the
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps)
directory, running right on this page. Each one has model tests and a UI
test.

All of them are built on [`@effector-tools/models`](./models); the
example of a form is on [its own page](./forms-examples).

## Todo list

A todo list with subtasks.

- a todo is a collection row, an instance event is a pure reducer
- subtasks are a [`child`](./collections#child) relation: they are
  deleted together with their todo
- filters, counters, "mark all" and "clear completed" are
  [lenses](./lenses)
- every item is one [`useCollection`](./collections#react) and subscribes
  to its own instance

<Demo app="todo" title="Todo list · @effector-tools/models" :height="560" />

## Food order

Pick a restaurant, choose a dish with its additives, collect an order, place
it. The interface repeats the
[food-order](https://github.com/effector/model/tree/main/apps/food-order)
reference application.

The menu is plain data from a backend, so it is kept in
[collections](./collections#collection); what has behaviour is a
[model](./models#setup).

- the menu comes from the backend as one nested document; `normalize` puts
  it into two collections — restaurants and their dishes, a `child` relation
- an order is a model: one instance per restaurant with its lines, its total,
  and how it is placed. Its lines join what was chosen with the prices from
  the menu
- placing an order is a [long transaction](./transactions#long-transaction):
  every dish is reserved in parallel, then the payment — a transaction of its
  own — and the confirmation. A failed step undoes what was done before it in
  the reverse order. Both transactions are
  [effects that own an instance](./models#setup-effect): their steps are
  temporary state that is gone when they end. Open the app with `?fail=reserve`,
  and the kitchen has run out of the duck breast: an order with it shows the
  rollback
- an order that is being placed is closed for changes: the transaction is not
  aborted on purpose — the money may have been taken already, and placing the
  changed order again would make a second one

<Demo app="food" title="Food order · @effector-tools/models" :height="720" />

:::: details Order placement and payment

::: code-group

<<< ../../apps/food/src/model/placement.ts

<<< ../../apps/food/src/model/orders.ts

:::

::::

## Booking

A booking with adults and children that have different documents.

- two collections share one interface through
  [`union`](./collections#union)
- the booking keeps `{ kind, id }` references in a field kept consistent by
  [`ref`](./collections#ref): a deleted passenger disappears from it
  by itself
- a passenger card is one `useCollection(union, ref)`: `kind` narrows the state
  and the events

<Demo app="booking" title="Booking · @effector-tools/models" :height="820" />

## Tree todo list

Todos nested to any depth, with filters, editing in place and counters of
subtasks. The interface repeats the
[tree-todo-list](https://github.com/effector/model/tree/main/apps/tree-todo-list)
reference application.

- a collection is a `child` of itself: deleting a todo deletes its whole branch
- "clear completed" and "toggle all" are [lenses](./lenses): one declaration
  each, for the whole tree at once
- editing is instance events over a draft kept in the todo
- the counters of a todo depend on its branch and on the filter: a
  [computed value](./collections#computed-values) that reads the values of
  the subtasks
- the initial tree is a nested document loaded into the collection with
  `normalize`: the level of subtasks is `recursive`

<Demo app="tree-todo" title="Tree todo list · @effector-tools/models" :height="720" />

## Notes: optimistic creation

A note appears at once and is saved in the background. Create a note and
start typing before it is saved; pin it and let the server refuse.

- a note is a [model with an interface](./models#setup): typing,
  saving and pinning are inside one function, and the screen reads only what
  it returns
- the key of an instance is the id the note was created with and never
  changes; the id given by the server is a field, so nothing has to be moved
  or rewritten when the answer comes
- the title, the text and the pin are separate stores: a refused pin goes
  back, and the text typed meanwhile is not touched
- a note deleted while its request is on the way aborts it by itself
- the dialog uses the note id. When the user answers,
  [`perform`](./transactions#with-perform) closes the dialog and removes the
  original note on confirmation, even if the selection has changed
- the same scenario on a collection — `rename` and an alias — is a
  [recipe](./recipes#create-before-the-server-answers)

<Demo app="notes" title="Notes · @effector-tools/models" :height="560" />

::: details Deletion confirmation

<<< ../../apps/notes/src/model/confirm.ts

:::

## Downloads: work that can be cancelled

Files are downloaded independently, each with its progress. Start all of
them, cancel one, remove another on the way.

- a file is a [model with an interface](./models#setup): its state,
  its request and its rules are inside one function, and outside there are
  only `start`, `cancel` and what the screen reads
- every file is an instance with its own units, so several downloads go at
  once and each row knows only about itself
- "Cancel" aborts the `AbortController` the file keeps for its request; an
  answer that comes after that is thrown away
- deleting a file on the way needs no command: the instance learns that it
  is deleted and aborts its request by itself
- "Download all" and "Cancel all" call every instance with one list; a file
  decides by itself whether there is anything to start or to cancel
- the counter of active downloads is a value over `Files.instances.$state`, the states
  of all the instances by key

<Demo app="downloads" title="Downloads · @effector-tools/models" :height="560" />

::: details File creation and batch commands

<<< ../../apps/downloads/src/model/downloads.ts

:::

## Exports: a process as a model

Several exports run side by side, each with its progress, and report when
they are ready. Start a few, cancel one, dismiss a notification.

- an export is a model whose instance lives exactly as long as an effect
  runs: `spawn(Exports.runFx)` brings an
  instance up for [one call](./models#setup-spawn), and it is gone
  when the call ends
- the list "In progress" is `Exports.instances.$state`: the exports that run now,
  each with its state — an effect is no longer a black box with `pending`
- "Cancel" deletes the instance, and the instance stops its request by
  itself; the outer effect fails like any other
- a notification is an instance too, brought up by an
  [effect that owns it](./models#setup-effect): it stays on the screen
  while the effect waits — for the time to run out or for the button
- both models are created with `serialize: 'ignore'`: a process lives
  only while the application runs, so they need neither a name nor a place
  in a snapshot
- the rest of the logic is ordinary Effector: `exportFx.doneData` adds a
  file to the list and shows a notification

<Demo app="exports" title="Exports · @effector-tools/models" :height="620" />

:::: details Export and notification effects

::: code-group

<<< ../../apps/exports/src/model/exports.ts

<<< ../../apps/exports/src/model/toast.ts

:::

::::

## Run locally

```bash
git clone https://github.com/Olovyannikov/effector-kit.git
cd effector-kit
pnpm install
pnpm --filter @examples/todo dev
```
