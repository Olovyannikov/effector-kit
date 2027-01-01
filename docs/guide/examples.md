# Examples: models

Complete applications from the
[`apps`](https://github.com/Olovyannikov/effector-kit/tree/main/apps)
directory, running right on this page. Each one has model tests and a UI
test.

All of them are built on [`@effector-tools/models`](./models); the
example of a form is on [its own page](./forms-examples).

## Todo list

A todo list with subtasks.

- Tasks and subtasks use the [object form of `model`](./api#object-model).
- A `child` relation on `todoId` removes subtasks when their parent is deleted.
- `instances.filter` drives the visible list and counters. `completed.delete` removes tasks that are complete at write time.
- `useList` keys each row by id and `useModel` subscribes it to its own instance.

<Demo app="todo" title="Todo list · @effector-tools/models" :height="560" />

## Food order

Pick a restaurant, choose a dish with its additives, collect an order, place
it. The interface repeats the
[food-order](https://github.com/effector/model/tree/main/apps/food-order)
reference application.

Both forms of [`model`](./api#model) use the same binding. Read the selected dish through `Dishes.instances.at($dishId).instance.$state` and the order through `Orders.instances.at($restaurantName).instance.$state`.

- Restaurants and dishes use [object models](./api#object-model). [`normalize`](./api#normalize) builds each dish id from the restaurant and dish names. The `child` relation fills the `restaurant` field.
- Reloading the menu preserves references to unchanged dishes. `useList` renders cards in server order and `useModel` subscribes each card to its own data.
- Each restaurant gets an instance of the functional order model. Price changes update its total. When `Dishes.instances.deleted` fires, the order drops the dish from both the cart and the request to the kitchen.
- [Order placement](./transactions#long-transaction) reserves dishes in parallel, takes payment and confirms the order. Placement and payment each use [`spawn`](./models#setup-effect) to track progress in a temporary instance for the lifetime of the effect.
- If a step fails, the app undoes the completed steps in reverse order. To see the rollback, open the app with `?fail=reserve` and order duck breast.
- The order stays locked until the restaurant responds. Payment may already have gone through, so submitting changes could place a second order.

<Demo app="food" title="Food order · @effector-tools/models" :height="720" />

:::: details Menu, order placement and payment

::: code-group

<<< ../../apps/food/src/model/restaurants.ts

<<< ../../apps/food/src/model/placement.ts

<<< ../../apps/food/src/model/orders.ts

:::

::::

## Booking

A booking with adults and children that have different documents.

- Adults and children use separate object models. [`union`](./api#union) addresses a passenger by `{ kind, id }`, so an adult and a child can share an id.
- Each `instances.addFx` call returns the ids it generated. The booking restores the requested passenger order when combining the two batches.
- [`ref`](./api#ref) keeps the booking's passenger list in sync. Removing a passenger drops only the matching reference. Removing the booking leaves its passengers alive.
- Each card calls `useModel(Passengers, passenger)`. The `view.kind` check narrows both the document fields and their editing commands.

<Demo app="booking" title="Booking · @effector-tools/models" :height="820" />

## Tree todo list

Todos nested to any depth, with filters, editing in place and counters of
subtasks. The interface repeats the
[tree-todo-list](https://github.com/effector/model/tree/main/apps/tree-todo-list)
reference application.

- A task can be a `child` of another task in the same model. Deleting it removes its whole branch.
- [`normalize`](./api#normalize) uses `recursive: true` to load all levels with one rule.
- The “toggle all” and “clear completed” actions update or delete a selection from `Todos.instances.filter`.
- [`computed`](./api#computed) reads each child's counters with `get` to count all descendants and those visible under the current filter.
- `useList` renders root tasks by id. Turn on title sorting to reorder the roots with `sortBy`. Subtasks stay in their original order.
- Each task uses `useModel` for editing and `useStoreMap` for its counters and child ids.

<Demo app="tree-todo" title="Tree todo list · @effector-tools/models" :height="720" />

### Tree todo list with Vue

Both versions share `src/model`. Only the components in `src/view/react` and `src/view/vue` differ.

- `TodoItem.vue` calls [`useModel`](./api#vue) for its task and renders itself for each child with `v-for` keyed by id.
- Text fields and the sort checkbox use `v-model` over a writable `computed`. It reads the store and writes through an event or a command of the model.

<Demo app="tree-todo" view="vue" title="Tree todo list with Vue · @effector-tools/models" :height="720" />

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
