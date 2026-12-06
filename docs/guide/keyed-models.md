# Keyed models

Effector units are static: they are created once, at module level. Lists of
cards, tabs, chats or form rows need the same logic many times, with a
lifetime that follows data. `@effector-tools/models` gives that logic
a home and is designed around one goal: **behave like ordinary Effector
units**.

A model is a collection of instances addressed by id. Every instance is plain
immutable data, and instance events are pure reducers. There is no runtime
context and no patching of Effector internals — only stores, events and
`sample`.

|                                   | `@effector-kit/models`                  | `@effector-tools/models`            |
| --------------------------------- | --------------------------------------- | ------------------------------------------ |
| Instance logic                    | arbitrary graph inside `fn`             | pure reducers                              |
| Instance data                     | mutable object, context identity        | immutable, untouched instances keep identity |
| Runtime                           | patches Effector internals              | public Effector API only                   |
| `fork({ values })` / `serialize`  | not supported for instances             | one `$state` store with a sid              |
| React                             | subscribes to the whole model graph     | subscribes to one instance                 |
| Side effects                      | inside the model                        | outside, as usual in Effector              |

[`@effector-kit/models`](https://github.com/movpushmov/effector-kit) is the library this package grew out of.
Coming from it, see the [migration guide](./keyed-migration).

A model may also be described by a function — as a unit with an interface
and a graph of its own, with effects inside: see
[A model with an interface](#setup). That form is experimental and gives
every instance its own units.

Why it is built this way — the ideas behind the design and the trade-offs —
is explained in [How it works](./design). Every export with its signature
and edge cases is listed in the [API reference](./api); typical tasks are
in the [recipes](./recipes).

## Installation

```bash
pnpm add @effector-tools/models effector
# React bindings
pnpm add effector-react react
# Solid bindings
pnpm add effector-solid solid-js
# Vue bindings
pnpm add effector-vue vue
```

Up to 0.2.4 the package was published as `@olovyannikov/effector-models`;
the API is the same, only the name changed.

## When it fits {#when}

A model is for **data whose amount follows the data**: rows, cards, chats,
the nodes of a tree. It does not replace factories: the two solve different
problems.

| The task | What to use |
| --- | --- |
| A collection: instances appear and disappear while the application runs | a model |
| Synchronous logic of an instance: toggling, renaming, a derived field | [instance events](#model) — pure reducers |
| A request or another effect per instance, several of them in parallel | a [task](#tasks) |
| A unit of logic with its own graph — stores, effects, `sample` — whose number is known when modules load | a factory: a plain function or [`@withease/factories`](https://withease.effector.dev/factories/) |
| The same graph for every item of a collection | a [model with an interface](#setup) — experimental, for tens and hundreds of items |

A factory describes a piece of the graph once and nests naturally:

```ts
const createSubmission = () => {
  const submit = createEvent<string>();
  const reset = createEvent<string>();
  const $submitted = createStore(false);
  const submitFx = createEffect((id: string) => {});
  const unsubmitFx = createEffect((id: string) => {});

  sample({ clock: submit, target: submitFx });
  sample({ clock: reset, target: unsubmitFx });
  $submitted.on(submitFx.done, () => true).on(unsubmitFx.done, () => false);

  return { $submitted, submit, reset };
};
```

For a collection the same logic is written once, outside the instances, and
addressed by id. The state is a field, the effects are tasks, and the runs
of different instances do not wait for each other:

```ts
const Items = model({ name: 'items', defaults: { submitted: false } });

const submitting = task(Items, { effect: submitFx, map: ({ id }) => id });
const unsubmitting = task(Items, { effect: unsubmitFx, map: ({ id }) => id });

sample({ clock: submit, fn: id => ({ id }), target: submitting.start });
sample({ clock: reset, fn: id => ({ id }), target: unsubmitting.start });
sample({
  clock: submitting.done,
  fn: ({ id }) => ({ id, data: { submitted: true } }),
  target: Items.update,
});
sample({
  clock: unsubmitting.done,
  fn: ({ id }) => ({ id, data: { submitted: false } }),
  target: Items.update,
});
```

What is lost compared with a factory:

- the logic of an instance is not one closed piece: reducers are in the
  model, `sample` and tasks are next to it, at module level
- nesting is nesting of data ([`child`](#child)), not of logic: when the
  top level becomes a collection, the logic of every level below it is
  written at module level too
- an instance cannot own a process — a timer, a subscription, a state
  machine with effects; see [How it works](./design#where-it-does-not-fit)

If the logic of an item is mostly such a graph, describe it as a
[model with an interface](#setup): every instance then gets its own units.

## A model with an interface {#setup}

::: warning Experimental
The API may change in a minor version. Read the limits below before using
it for a large collection or with server rendering.
:::

A model is not only state. Given a function, `model` describes a unit with
an interface: any units and logic inside, and outside — only what the
function returns.

```ts
import { model } from '@effector-tools/models';

const Submission = model(() => {
  const submit = createEvent<string>();
  const reset = createEvent();
  const $submitted = createStore(false);
  const submitFx = createEffect((by: string) => {});
  const unsubmitFx = createEffect(() => {});
  const $pending = combine(
    submitFx.pending,
    unsubmitFx.pending,
    (submitting, unsubmitting) => submitting || unsubmitting,
  );

  sample({ clock: submit, target: submitFx });
  sample({ clock: reset, target: unsubmitFx });
  $submitted.on(submitFx.done, () => true).on(unsubmitFx.done, () => false);

  // The interface: nothing else is visible from outside.
  return { $submitted, $pending, submit, reset };
});
```

The function is a description: it runs when an instance appears. One
description works as one instance or as a collection, and the logic is the
same in both:

```ts
// One instance: plain units, created here.
const submission = Submission.single('submission');
submission.submit('me');

// A collection by id.
const Submissions = Submission.keyed('submissions');

Submissions.create(['a', 'b']);
Submissions.events.submit({ id: 'a', payload: 'me' }); // from the static graph
Submissions.instance('a').$pending; // the units of one instance
```

`model` returns the collection itself — `single` and `keyed` are there to
run the same description once more, for example inside another one. The
second argument holds the options:

| Option | Type | Description |
| --- | --- | --- |
| `name` | `string` | a unique name: the sids of the collection are built from it |
| `serialize` | `'ignore'` | do not serialize the collection: its ids and the states of its instances. For what lives only while the application runs — the runs of an effect, open dialogs |
| `destroyOnDelete` | `boolean` | destroy the units of an instance when it is deleted. Default: `true` |

A collection needs sids, and they come from one of two places:

```ts
// 1. From a name, as in any model.
const Submissions = model(
  () => {
    // ...
  },
  { name: 'submissions' },
);

// 2. From the Effector plugin, when the package is listed in its `factories`.
const Submissions = model(() => {
  // ...
});
```

```json
{ "plugins": [["effector/babel-plugin", { "factories": ["@effector-tools/models"] }]] }
```

The plugin (Babel or SWC) wraps every call of `model` and gives it a sid of
its own, as it does for any factory; the stores created inside the function
get sids too, so the state of the instances is serialized without writing
`sid` by hand.

A collection with `serialize: 'ignore'` needs neither. Otherwise, without a
name and without the plugin, there is no collection: reading `create`,
`$instances` and the rest throws an error that says so, and `single(name)`
and `keyed(name)` still work.

| Property of a collection | Type | Behaviour |
| --- | --- | --- |
| `$ids` | `Store<string[]>` | the ids, in the order the instances were created |
| `$instances` | `Store<Record<id, state>>` | the states of all the instances by id, where a state is the values of the stores of the interface. For lists, filters and totals. An instance that did not change keeps its reference. |
| `create` | `EventCallable<string \| string[]>` | creates instances with these ids; an id that exists is skipped |
| `delete` | `EventCallable<string \| string[]>` | deletes instances from the collection; each of them learns about it from `deleted` of its description, and then its units are destroyed |
| `deleted` | `Event<string[]>` | a fact: the ids that were in the collection and are deleted |
| `instance(id)` | the interface | the units of one instance: created by `create`, or on the first read for an id from `fork({ values })`, then cached. Throws for an id whose units are destroyed |
| `events.<name>` | `EventCallable<{ id, payload }>` | an event or an effect of the interface, addressed like an instance event of a collection of data: one id or several. A list of calls, each with its own payload, is accepted too. An id that is not in the collection is ignored |
| `destroy(id)` | `(id) => void` | destroys the units of an instance by hand: with `destroyOnDelete: false` |

The function gets what it knows about its instance:

```ts
const Timer = model(({ id, deleted }) => {
  const start = createEvent();
  const stopFx = createEffect(() => {});
  const $running = createStore(false).on(start, () => true);

  // The instance stops its own process when it is deleted.
  sample({ clock: deleted, source: $running, filter: Boolean, target: stopFx });

  return { start, $running };
});
```

- `id` — the id of the instance in the collection, `null` for a single one
- `deleted` — the instance is deleted from the collection: by `delete`, or
  because the effect that owns it ended. Stop the requests, timers and subscriptions
  here; a rollback does not belong here — the event fires on success too
- `$active` — the instance is in the collection of the current scope; it
  limits a subscription to an event from outside, see [Limits](#limits)

In a component read the units of an instance with one `useUnit` and give
the events `on*` names:

```tsx
function FileRow({ id }: { id: string }) {
  const file = Files.instance(id);
  const { name, loading, onStart, onCancel } = useUnit({
    name: file.name,
    loading: file.loading,
    onStart: file.start,
    onCancel: file.cancel,
  });
  // ...
}
```

`instance(id)` here only reads the units `create` made for the id, so render
creates nothing. The units of an id that came from `fork({ values })` are
created on its first read — once per process, then cached. For an id whose
units were destroyed `instance` throws: create the instance again first.

Every instance runs on its own: two instances may wait for their effects at
the same time, each with its own `$pending`.

### An effect that owns an instance {#setup-effect}

An instance can live exactly as long as an effect runs. `effect` of a
collection makes such an effect: every call brings up its own instance, the
handler works with it, and when the effect ends — with a result or with an
error — the instance is deleted and its units are destroyed.

```ts
const Confirmation = model(() => {
  const asked = createEvent<string>();
  const answered = createEvent<boolean>();
  const $question = createStore('').on(asked, (_, question) => question);

  return { question: $question, asked, answered };
});

const Confirmations = Confirmation.keyed('confirmations');

const confirmFx = Confirmations.effect(async (run, question: string) => {
  run.api.asked(question);

  return run.once('answered'); // waits for an answer from outside
});
```

While the effect runs, its instance is in `$ids` and `$instances` like any
other, so an effect stops being a black box with `pending`: it has a state
that can be shown and events it can be answered with.

```ts
// The screen shows the open questions and answers through the collection.
Confirmations.$instances; // { 'confirmations#1': { question: 'Delete “Groceries”?' } }
Confirmations.events.answered({ id, payload: true });

// The rest of the logic sees an ordinary effect.
sample({ clock: confirmFx.doneData, filter: Boolean, target: noteRemoved });
```

The handler gets `run`:

| Field | Type | Behaviour |
| --- | --- | --- |
| `events.<name>` | `EventCallable<{ id, payload }>` | an event or an effect of the interface, addressed like an instance event of a collection of data: one id or several. A list of calls, each with its own payload, is accepted too. An id that is not in the collection is ignored |
| `once(name)` | `Promise<payload>` | the next firing of an event of the instance |
| `signal` | `AbortSignal` | aborted when the instance is deleted before the effect ends |
| `call(fn)` | `Promise<result>` | runs a function in the scope of the call at any moment, also after `await`: units of other models, nested `effect` and `spawn` |

- several calls run at once, each with its own instance
- a transaction of several steps with an undo is shown in
  [Several models in one action](./transactions#long-transaction): by itself
  it needs no instance, and an instance is added when its progress has to be
  shown
- if the instance is deleted from outside — `Confirmations.delete(id)` — a
  pending `once` rejects with an error named `AbortError`, and the effect
  fails unless the handler catches it
- `once` hears only what fires after it was called
- the units of a run are destroyed at the end, so the memory does not grow
  with the number of calls; bringing an instance up still takes time and
  memory, so this is for processes, not for a request called in a loop

#### How `effect` works {#setup-effect-how}

`effect` returns an ordinary Effector effect — with `done`, `fail` and
`pending`, usable in `sample`, replaceable in `fork({ handlers })`. The
difference is what happens around the handler on every call:

1. **Before the handler.** The collection makes an id that is unique for the
   call, creates an instance with it and binds its units to the scope of the
   call. From this moment the instance is in `$ids` and `$instances`.
2. **The handler runs** and gets the instance as `run`. `run.api` writes into
   it without an id, `run.once` waits for an event of it, `run.call` calls
   anything else. All of them work after `await`.
3. **After the handler** — whether it returned or threw — the instance is
   deleted, and its units are destroyed. The result or the error goes on as
   the `done` or the `fail` of the effect.

So an instance exists exactly from the start of a call to its end, and two
calls at once are two instances.

The same process written in three ways shows what `effect` takes upon
itself. A model says what is seen of the process:

```ts
// What is seen of a running process from outside.
const Checkouts = model(
  () => {
    const stepChanged = createEvent<Step>();
    const $step = createStore<Step>('reserving').on(
      stepChanged,
      (_, step) => step,
    );

    return { step: $step, stepChanged };
  },
  { serialize: 'ignore' },
);
```

By hand it is an effect that does all three steps itself:

```ts
// 1. By hand: an ordinary effect that brings an instance up and deletes it.
let runs = 0;

const byHandFx = createEffect(async (cart: Cart) => {
  const id = `checkout-${(runs += 1)}`;
  // After the first `await` a handler loses its scope, so everything needed
  // later is bound to it in advance.
  const remove = scopeBind(Checkouts.delete, { safe: true });
  const stepChanged = scopeBind(Checkouts.events.stepChanged, { safe: true });
  const pay = scopeBind(payFx, { safe: true });

  Checkouts.create(id);

  try {
    await reserveFx(cart.item);
    stepChanged({ id, payload: 'paying' });

    return await pay(cart.total);
  } finally {
    remove(id);
  }
});
```

With `effect` only the process is left:

```ts
// 2. `effect`: the same, but the id, the instance and the scope are the
// business of the collection.
const checkoutFx = Checkouts.effect(async (run, cart: Cart) => {
  await run.call(() => reserveFx(cart.item));
  run.api.stepChanged('paying');

  return run.call(() => payFx(cart.total));
});
```

And when nothing of the process has to be shown or answered, no instance is
needed at all —
[`createAsyncAction`](https://github.com/AlexeyDuybo/effector-action#createasyncaction)
from `effector-action` or an ordinary effect is enough:

```ts
// 3. Without an instance: when the progress does not have to be shown.
const plainFx = createAsyncAction({
  target: { reserveFx, payFx },
  fn: async (target, cart: Cart) => {
    await target.reserveFx(cart.item);

    return target.payFx(cart.total);
  },
});
```

| | By hand | `effect` | Without an instance |
| --- | --- | --- | --- |
| An id, `create` and `delete` | written by hand | done by the collection | not needed |
| Calls after `await` | `scopeBind` for every unit, in advance | `run.api`, `run.call` | `target` |
| The state of a running call | in `$instances` | in `$instances` | only `pending` |
| An answer from outside | by hand | `run.once` | no |

The first two behave the same — a test in the repository runs both through
one scenario.

#### With Farfetched and effector-refetch {#setup-effect-queries}

The effect made by `effect` — and an effect that calls `spawn` — is an
ordinary effect, so the libraries for remote operations take it as their
side effect. [Farfetched](https://ff.effector.dev) and
[effector-refetch](https://olovyannikov.github.io/effector-refetch/) both
accept an `effect`:

```ts
import { createMutation as createFarfetchedMutation } from '@farfetched/core';
import { createMutation, createQuery, invalidate } from 'effector-refetch';

// Farfetched: a mutation with a status, retries and everything else it can do.
const checkoutMutation = createFarfetchedMutation({ effect: checkoutFx });

// effector-refetch: after the checkout the list of orders is loaded again.
const fetchOrdersFx = createEffect<void, string[]>();
const ordersQuery = createQuery({ effect: fetchOrdersFx });
const checkout = createMutation({ effect: checkoutFx });

invalidate({ on: checkout, refetch: ordersQuery });
```

The two do not compete. The library of queries gives the status, the
retries, the cache and the invalidation of the operation; the instance gives
the state of every run that is on the way and the events to answer it with.
While `checkoutMutation.$pending` is `true`, `Checkouts.$instances` shows at
which step the checkout is.

#### A query inside a model {#setup-queries-inside}

The other way round works too: a query may be created inside a description,
and then every instance has a query of its own.

```ts
// Farfetched: every instance has its own query — its data, status and error.
const Products = model(
  ({ id }) => {
    const detailsQuery = createFarfetchedQuery({
      // The name gives the stores of the query their sids; the collection adds
      // the id of the instance to them.
      name: 'details',
      effect: attach({ effect: fetchDetailsFx, mapParams: () => id ?? '' }),
    });

    return {
      details: detailsQuery.$data,
      loading: detailsQuery.$pending,
      failed: detailsQuery.$failed,
      load: detailsQuery.start,
    };
  },
  { name: 'queries-products' },
);

// effector-refetch: the same with its query.
const Articles = model(
  ({ id }) => {
    const detailsQuery = createQuery({
      effect: attach({ effect: fetchDetailsFx, mapParams: () => id ?? '' }),
    });

    return {
      details: detailsQuery.$data,
      loading: detailsQuery.$pending,
      load: detailsQuery.start,
    };
  },
  { name: 'queries-articles' },
);
```

- `Products.events.load({ id })` starts the query of one instance;
  `Products.$instances` holds the data, the status and the error of each
- the answers come independently, and a deleted instance takes its query
  with it
- the stores of a Farfetched query have sids, and the collection adds the id
  of the instance to them: the data of every instance is serialized and
  comes back from `fork({ values })` without a request

The price is the memory. A query is many units: an instance with a
Farfetched query takes about 0.8 MB, with a query of effector-refetch about
1.6 MB — against about 70 KB for an instance with one plain effect. A query
per instance fits a handful of instances: open tabs, panels, a wizard. For a
list keep one query for the whole list and put its result into a
[collection of data](./recipes#load-a-list-from-a-server).

### An instance for one call {#setup-spawn}

The process may also be described inside the model, and only its lifetime
tied to a call. `spawn.<name>` calls an effect of the interface on a fresh
instance: it brings the instance up, runs the effect and, when it ends,
deletes the instance and destroys its units.

```ts
// A request as a model: what it does and what is seen of it is in one place.
const Queries = model(
  () => {
    const $id = createStore<string | null>(null);
    const $attempt = createStore(0);
  
    const loadFx = attach({
      source: $attempt,
      effect: async (attempt, id: string) => ({
        title: await fetchTodoFx(id),
        attempt,
      }),
    });
  
    $id.on(loadFx, (_, id) => id);
    $attempt.on(loadFx, attempt => attempt + 1);
  
    return { id: $id, attempt: $attempt, loading: loadFx.pending, loadFx };
  },
  { name: 'queries' },
);

// An ordinary effect: the instance is brought up for the time of the call.
const loadTodoFx = createEffect((id: string) => Queries.spawn.loadFx(id));
```

- `spawn` has every effect of the interface; it takes the params of the
  effect and returns its promise
- call it inside the handler of an effect, before the first `await`: this
  is how the instance gets into the scope of that effect
- while the call is on the way, the instance is in `$ids` and `$instances`:
  `Queries.$instances` is the list of the requests that run now, each with
  its state
- the outer effect stays ordinary: it is mocked in `fork({ handlers })`,
  wrapped in `attach` and used in `sample` as usual

Both forms are shown live by the
[exports](./examples#exports-a-process-as-a-model) example.

The difference from [`effect`](#setup-effect) is where the process is
written. With `effect` it is the handler, outside the model, and the model
only keeps the state. With `spawn` it is an effect of the model itself.

### A model without state {#setup-stateless}

A model does not have to keep anything. Its interface may consist of
operations alone: the outside calls an event and does not know which
effects stand behind it, in which order they run and what is sent where.

```ts
const Sharing = model(({ id }) => {
  const linkCopied = createEvent();
  const printed = createEvent();

  // How an operation is carried out is known only here.
  const copyFx = attach({
    effect: copyTextFx,
    mapParams: () => `https://example.com/notes/${id}`,
  });
  const printFx = attach({ effect: openPrintFx, mapParams: () => id ?? '' });

  sample({ clock: linkCopied, target: copyFx });
  sample({ clock: printed, target: printFx });
  sample({ clock: copyFx.done, fn: () => 'copy', target: trackFx });
  sample({ clock: printFx.done, fn: () => 'print', target: trackFx });

  return { linkCopied, printed, shared: copyFx.done };
});
```

The interface has two commands and one fact, and not a single store:

```ts
// One instance.
const sharing = Sharing.single('sharing');
sharing.linkCopied();

// A collection: an operation is addressed by id.
const Sharings = Sharing.keyed('sharings');
Sharings.events.linkCopied({ id: 'note-1' });
```

Such a model has nothing to serialize, and in `$instances` its instances
are empty objects: the collection knows only their ids.

### Nesting {#setup-nesting}

A description may run other descriptions inside — one instance with
`single` or a collection with `keyed`. The logic of every level stays at its
level:

```ts
const Subtask = model(() => {
  const toggle = createEvent();
  const $done = createStore(false).on(toggle, done => !done);

  return { done: $done, toggle };
});

const Todo = model(({ deleted }) => {
  const subtaskAdded = createEvent<string>();
  const subtaskToggled = createEvent<string>();

  // Every todo has its own collection of subtasks.
  const subtasks = Subtask.keyed('subtasks');

  sample({ clock: subtaskAdded, target: subtasks.create });
  sample({
    clock: subtaskToggled,
    fn: id => ({ id }),
    target: subtasks.events.toggle,
  });
  // The todo is deleted — its subtasks go with it.
  sample({ clock: deleted, source: subtasks.$ids, target: subtasks.delete });

  // A value over the nested collection is the logic of the todo.
  const $progress = subtasks.$instances.map(items => {
    const all = Object.values(items);

    return { done: all.filter(item => item.done).length, total: all.length };
  });

  return { progress: $progress, subtaskAdded, subtaskToggled, subtasks };
});

const Todos = Todo.keyed('todos');
```

- every parent gets its own nested collection: subtasks of different todos
  with the same id are different instances, also after serialization
- a component reaches a nested instance through its parent —
  `Todos.instance(id).subtasks.instance(subtaskId)` — and calls its units directly
- from the static graph a nested instance is addressed through an event of
  the parent, like `subtaskToggled` above: `api` of a nested collection
  belongs to one parent
- deleting the parent does not delete the nested instances by itself: pass
  it on with `deleted`, as above. When the units of the parent are destroyed, the
  units of the nested instances go with them
- a nested collection is one more set of units per parent: count it in the
  memory

### Limits

Every instance gets its own units — this is the "units per instance"
approach from [How it works](./design), with its price.

- **Memory grows with the data.** A store with an event takes about 12 KB,
  an effect about 50 KB; the model above is about 150 KB per instance. This fits tens and
  hundreds of instances, not thousands — for those keep the data in a
  [collection of data](#model) and the effects in [tasks](#tasks).
- **The units are shared between scopes; the state is not.** The state of
  an instance and the list of ids live in a scope, as usual. So the units
  of an instance are destroyed on `delete` only when no other scope has
  created the same instance. While another scope holds it:
  - an event from outside that the description subscribed to still reaches
    the units, also in the scope where the instance was deleted. Limit such
    a subscription with `$active`:

    ```ts
    model(({ $active }) => {
      sample({ clock: appFocused, filter: $active, target: refreshFx });
      // ...
    });
    ```

  - the state of the deleted instance stays in its scope, and creating it
    again continues from it. Reset on `deleted` what must never
    survive: `$count.reset(deleted)`.

  With one scope — an ordinary application in a browser — neither happens:
  a deleted instance is gone, and one created again starts from the defaults.
  Calls through `events` check the id by themselves.
- **A scope that is gone frees its instances.** A server does not delete the
  instances of a request: its scope just becomes garbage. When the garbage
  collector takes the scope, its instances count as deleted, and the units no
  other scope needs are destroyed. This happens when the collector runs, not at
  once, so memory follows the requests in flight, not all the requests served.
- **Serialization needs sids.** The stores of an instance are saved when
  they have sids — from the Effector plugin or given by hand; the name of
  the collection and the id are added to them. Without sids the state of the
  instances stays on the server, and hydration renders them from their
  defaults. It is the rule for any store of Effector; the
  [downloads](./examples#downloads-work-that-can-be-cancelled) example has
  the plugin on.
- **An id that came from `fork({ values })` is not counted** as created in that
  scope: if another scope creates and deletes the same instance, its units are
  destroyed for both.
- **The function must be pure.** It is called once per instance and once
  more to learn the shape of the interface.

## Model

```ts
import { model } from '@effector-tools/models';

interface Todo {
  title: string;
  completed: boolean;
}

export const Todos = model({
  name: 'todos', // unique: the sid of the state is `effector-models:todos`
  defaults: { title: '', completed: false } as Todo,
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    renamed: (todo, title: string) =>
      todo.title === title ? todo : { ...todo, title },
  },
});
```

A reducer that returns the same object means "nothing changed": no store
update and no rerender. A reducer that returns `null` deletes the instance:

```ts
const Lines = model({
  name: 'lines',
  defaults: { title: '', amount: 1 },
  // ids for `add`: line-1, line-2, …; they are never reused
  createId: index => `line-${index}`,
  events: {
    // one less; the last one takes the line away
    reduced: line =>
      line.amount > 1 ? { ...line, amount: line.amount - 1 } : null,
  },
});

Lines.add({ title: 'Tea' }); // the model gives the id itself
```

| Unit            | Payload                          | Behaviour                                   |
| --------------- | -------------------------------- | ------------------------------------------- |
| `$state` | — | `{ ids, instances, aliases }`: the single writable store, has a sid |
| `$instances` | — | `Record<id, State>`, derived from `$state` |
| `$ids` | — | `string[]` in the order of the model; updates only when the set or the order changes |
| `create`        | `{ id, data? }` or an array      | creates with defaults, replaces an existing id |
| `create` | `EventCallable<string \| string[]>` | creates instances with these ids; an id that exists is skipped |
| `upsert`        | `{ id, data? }` or an array      | merges into an existing instance or creates |
| `set` | an array of `{ id, data? }` | replaces the collection: deletes the missing, creates the new, replaces the rest |
| `update`        | `{ id, data }`                   | existing instances only                     |
| `delete`        | `id` or `id[]`                   |                                             |
| `rename`        | `{ from, to }`                   | moves an instance to a new id in one step   |
| `move` | `{ id, to }`, `{ id, before }` or `{ id, after }` | moves an instance in the order of the model |
| `clear` | — | deletes everything; the ids are reported in `deleted` |
| `events.<name>` | `{ id, payload }`                | applies the reducer synchronously           |
| `missed`        | `{ action, ids }`                | writes addressed to missing instances       |
| `applied` | `{ action, changes }` | fact: an instance event or `update` changed instances; `changes` holds `{ id, prev, next }` |
| `created` | `string[]` | fact: ids of the instances that did not exist before the write |
| `deleted` | `string[]` | fact: real ids of deleted instances, then their aliases |
| `renamed` | `{ from, to }` | fact: the instance moved, `from` is the real id |
| `$aliases` | — | `Record<alias, id>`; see [aliases](#aliases) |
| `alias` | `{ alias, id }` or an array | adds aliases to existing instances |
| `unalias` | `alias` or `alias[]` | removes aliases, instances stay |

Writes are synchronous: a `sample` in the same tick already sees the result. Every
write is a reducer of `$state`, so commands launched one after another in the
same tick are applied in the order Effector delivers them and none is lost.

With `autoCreate: true` an instance is created on the first write: `update`
and instance events addressed to a missing id are applied to `defaults`
instead of going to `missed`. It suits a model with one instance, or one whose
instances appear by themselves.

To put fresh data from a server into a model, use `set`. It compares the
list with what is there: missing instances are deleted, new ones are
created, the rest are replaced. Unlike `clear` followed by `create`, it
reports in `deleted` only what is really gone, so references to the
instances that stayed are kept, and an instance whose values did not change
keeps its reference and rerenders nothing.

```ts
sample({
  clock: loadTodosFx.doneData,
  fn: todos => todos.map(({ id, ...data }) => ({ id, data })),
  target: Todos.set,
});

// A fact, not a command: fires for `create`, `upsert`, `set` and `autoCreate`.
sample({ clock: Todos.created, target: analyticsFx });
```

The order of `$ids` is the order of creation until you change it. `move`
puts an instance at a position, or next to another one — that is all a
drag-and-drop needs. To show instances in a computed order without touching
the model, sort a [lens](#lenses):

```ts
Todos.move({ id: 'c', to: 0 });
Todos.move({ id: 'c', before: 'a' });
Todos.move({ id: 'c', after: 'b' });

const byTitle = lens(Todos).sortBy((a, b) => a.title.localeCompare(b.title));
byTitle.$ids; // Store<string[]>
```

A selection is deleted with a `sample` or, shorter, with a [lens](#lenses):

```ts
sample({
  clock: completedCleared,
  source: Todos.$instances,
  fn: todos =>
    Object.entries(todos)
      .filter(([, todo]) => todo.completed)
      .map(([id]) => id),
  target: Todos.delete,
});
```

## Relations

A reference is an ordinary field with an id. A relation only keeps those
fields consistent.

A relation reacts to data as it was at the moment of the fact. If one
`sample` deletes a list and creates it again with new cards — reloading data
from a server, for example — the cascade removes the old cards and leaves the
new ones, although it runs after both commands. The same holds for
references: a reference written after its target was deleted points to the
new instance with that id and is kept.

One case is approximate: a list of references rewritten after the fact is
kept as a whole, also when the new list still contains the deleted id.

### child

Children store the id of their parent and are deleted together with it.

```ts
import { child, model } from '@effector-tools/models';

export const Subtasks = model({
  name: 'subtasks',
  defaults: { todoId: '', title: '', completed: false },
  events: {
    toggled: subtask => ({ ...subtask, completed: !subtask.completed }),
  },
});

export const subtasks = child({
  parent: Todos,
  model: Subtasks,
  key: 'todoId',
});

subtasks.$idsByParent; // Store<Record<todoId, subtaskId[]>>
```

- `parent.delete` and `parent.clear` delete the children
- `parent.rename` moves the children to the new parent id

A model can be a child of itself — that is a tree of any depth. The key is
`null` for a root, and deleting a node deletes its whole branch:

```ts
const Nodes = model({
  name: 'nodes',
  defaults: { parentId: null as string | null, title: '' },
});

const nodes = child({ parent: Nodes, model: Nodes, key: 'parentId' });
```

### ref

A field that points to instances of another model: one id
(`string | null`) or a list (`string[]`).

```ts
import { ref } from '@effector-tools/models';

const Dashboards = model({
  name: 'dashboards',
  defaults: { selected: [] as string[], pinned: null as string | null },
});

ref({ from: Dashboards, field: 'selected', to: Counters });
ref({ from: Dashboards, field: 'pinned', to: Counters });
```

A deleted instance disappears from lists and single references become
`null`; a renamed instance is renamed in references.

The result of `ref` answers the reverse question — who refers to an
instance:

```ts
const selected = ref({ from: Dashboards, field: 'selected', to: Counters });

selected.$idsByTarget; // Store<Record<counterId, dashboardId[]>>
```

### union

Several models as one collection. An instance is addressed by
`{ kind, id }`.

```ts
import { ref, union } from '@effector-tools/models';

const passengers = union({ adult: Adults, kid: Kids });

passengers.$instances; // Store<{ adult: Record<id, Adult>; kid: Record<id, Kid> }>
passengers.create({ kind: 'adult', id: 'p2', data: { name: 'Ann' } }); // routed to Adults.create
passengers.delete({ kind: 'kid', id: 'p1' });

type Passenger = { kind: 'adult'; id: string } | { kind: 'kid'; id: string };

const Bookings = model({
  name: 'bookings',
  defaults: { passengers: [] as Passenger[] },
});

ref({ from: Bookings, field: 'passengers', to: passengers });
```

## Lenses

A lens describes a selection of instances; its stores and events are taken
from it. The [tutorial](./lenses) explains when lenses are worth using.

```ts
import { lens } from '@effector-tools/models';

const completed = lens(Todos).where(todo => todo.completed);

sample({ clock: completedCleared, target: completed.delete });
sample({ clock: allToggled, target: lens(Todos).field('completed').set });
```

| Step | Selects |
| --- | --- |
| `lens(Model)` | all instances, in the order of the model |
| `.where((state, id) => boolean)` | those for which the predicate is true |
| `.where(source, (state, source, id) => boolean)` | the same; the predicate also sees a store or an object of stores |
| `.only(ids)` | those with the given ids |
| `.sortBy((a, b) => number)` | the same instances in the order of the comparator |
| `.first()` / `.last()` | the first or the last of the selected |

| Property | Type | Behaviour |
| --- | --- | --- |
| `$ids` | `Store<string[]>` | updates only when the set or the order changes |
| `$items` | `Store<State[]>` | updates only when one of the selected changes |
| `$count` | `Store<number>` | |
| `update` | `EventCallable<Partial<State> \| (state) => State>` | for every selected instance |
| `delete` | `EventCallable<void>` | deletes the selected |
| `events.<name>` | `EventCallable<payload>` | an instance event for every selected |
| `field(key).$values` | `Store<Value[]>` | the field of the selected |
| `field(key).set` | `EventCallable<Value>` | writes the field of every selected |
| `field(key).over` | `EventCallable<(value) => Value>` | applies a function to it |

The selection is computed at the moment of the write, inside the reducer of
the model. Stores and events are created on first access, so declare lenses
at module level. A lens with a source reads it the way a `sample` with
`source` does.

## Computed values

Something that is derived for every instance — a price that depends on
another model, the errors of a row, counters over a branch — is a computed
value. It is one declaration, and a component gets it together with the
instance:

```ts
import { computed } from '@effector-tools/models';

// The price of an order line lives in the menu: the source is another model.
const rows = computed(OrderLines, Dishes.$instances, (line, menu) => ({
  total: (menu[line.dish]?.price ?? 0) * line.amount,
}));
```

```tsx
const line = useModel(OrderLines, id, { row: rows });

line.row?.total;
```

Only the instances that changed are computed again, and a result with the
same fields keeps its reference. The last argument of the function, `get`,
reads the value of another instance — this is how a value over a branch of
a tree is written. See the [API reference](./api#computed).

## Tasks

Saving a note, placing an order, loading the details of a row — work that
belongs to one instance. `task` runs an effect for an instance and keeps
track of it:

```ts
import { task } from '@effector-tools/models';

const submission = task(Orders, {
  effect: submitOrderFx,
  map: ({ id, state }) => ({ restaurant: id, order: state }),
});

sample({ clock: orderSubmitted, fn: id => ({ id }), target: submission.start });
sample({ clock: submission.done, fn: ({ id }) => id, target: Orders.delete });
```

- an instance has at most one run: a repeated `start` while it is on the way
  does nothing, and other instances run independently
- `useTaskPending(submission, id)` tells a component whether its instance is
  busy

### While a run is on the way {#task-abort}

Deleting an instance takes its run off: the result reaches neither `done`
nor `failed`. The request itself goes on — a task does not cancel it and
writes nothing into the instance before the answer. A process that has to
be cancelled, that reports its progress or writes optimistically and rolls
back is a [model with an interface](#setup): see the
[downloads](./examples#downloads-work-that-can-be-cancelled) and
[notes](./examples#notes-optimistic-creation) examples.

A request that changes something on the server — placing an order, a
payment — is better not cancelled at all. Cancelling it on the client does
not undo it: the server may have accepted the order already, the client will
never hear the answer, and placing the order again makes a second one. Close
the instance for changes while its run is on the way instead:

```ts
// An order that is being placed is closed for changes.
const $isOrderLocked = combine(
  submission.$pending,
  $restaurantName,
  (pending, restaurant) => Object.hasOwn(pending, restaurant),
);
```

This is what the [food order](./examples#food-order) example does: a dish
cannot be added to an order that is being placed, so what was sent is what
the user sees.

The full description is in the [reference](./api#task).

## Aliases

One instance reachable by several ids — a route id next to the server id.
The instance is still stored once; aliases live in the model, in `$aliases`,
and follow the life of instances.

```ts
Chats.alias({ alias: 'route-id', id: 'server-id' });
Chats.$aliases; // Store<Record<alias, id>>

// Everything that takes an id takes an alias.
Chats.events.renamed({ id: 'route-id', payload: 'New title' });
Chats.update({ id: 'route-id', data: { title: 'New title' } });
Chats.delete('route-id');

Chats.unalias('route-id'); // the instance stays
```

```tsx
const chat = useModel(Chats, routeId);
chat.events.renamed('New title');
const messageIds = useChildIds(messages, routeId);
```

- `update`, `upsert`, `delete`, `rename`, instance events and all hooks
  resolve aliases; `create` does not — an instance created with the id of an
  alias displaces the alias, a real id always wins
- deleting or clearing instances removes their aliases, `rename` moves them
- an alias to a missing instance, or with the id of an existing one, is not
  created
- relations see through aliases: a child or a reference may store an alias
  of its target and is still cascaded and cleaned up
- `unalias` does not touch references that store the alias — keep real ids
  in data when you can; `useResolvedId(model, id)` and
  `resolveAlias(aliases, id)` give the real id

To react to changes, subscribe to the facts instead of the commands:
`model.deleted` carries the real ids of deleted instances followed by their
aliases, `model.renamed` carries `{ from, to }` with the real `from`.

Use `rename` when an instance simply moves to a new id, and aliases when
both ids must keep working.

## React

`useModel` gathers everything a component needs about one instance:

```tsx
import {
  childrenOf,
  useInstanceIds,
  useModel,
} from '@effector-tools/models/react';

function TodoItem({ id }: { id: string }) {
  // One hook for one instance: state, events, writes and its children.
  const todo = useModel(Todos, id, {
    subtaskIds: subtasks,
    done: childrenOf(subtasks, countCompleted),
  });

  if (!todo.state) return null;

  return (
    <li>
      <label>
        <input
          type="checkbox"
          checked={todo.state.completed}
          onChange={() => todo.events.toggled()}
        />
        {todo.state.title} ({todo.done}/{todo.subtaskIds.length})
      </label>
      <button onClick={() => todo.remove()}>×</button>
    </li>
  );
}

function TodoList() {
  return useInstanceIds(Todos).map(id => <TodoItem key={id} id={id} />);
}
```

| Field | Value |
| --- | --- |
| `state` | the instance or `undefined` |
| `exists` | whether the instance exists |
| `id` | the real id, also when an alias was passed |
| `events.<name>(payload)` | instance events bound to the id and the scope |
| `update(data)` | a patch or a function, as in `model.update` |
| `remove()` | deletes the instance |
| your keys | a relation gives the ids of the children, `childrenOf(relation)` the children, `childrenOf(relation, selector, isEqual?)` a value selected from them |

The component rerenders when the instance changes or when a requested value
changes — an aggregate only when its result does. The actions keep their
references while the id is the same. Keep the set of keys constant between
renders, and pass a stable selector to `childrenOf` to avoid re-subscribing.

A [union](#union) takes a reference instead of an id. The result is narrowed
by `kind` — the state and the events are those of the model of that kind —
and is `undefined` when there is no such instance:

```tsx
const passenger = useModel(passengers, { kind: 'kid', id });

if (passenger?.kind === 'kid') {
  passenger.state.age;
  passenger.events.aged(7);
  passenger.remove();
}
```

The hooks below are the parts `useModel` is made of. Use them when a
component needs one thing only — for example `useInstance` with a selector to
subscribe to a single field.

| Hook                                  | Returns                                             |
| ------------------------------------- | --------------------------------------------------- |
| `useInstance(model, id)`              | the instance or `undefined`                         |
| `useInstance(model, id, selector)`    | a selected value; rerenders only when it changes    |
| `useInstanceIds(model)`               | ids; rerenders when their set or order changes      |
| `useChildIds(relation, parentId)`     | ids of the children of one parent                   |
| `useChildren(relation, parentId, selector?)` | the children or an aggregate over them |
| `useUnionInstance(union, ref)`        | `{ kind, id, state }` or `undefined`                |
| `useReferrerIds(ref, targetId)` | ids of the instances that refer to a target of a `ref` |
| `useComputed(computed, id)` | the computed value of one instance |
| `useResolvedId(model, id)` | the real id for an id that may be an alias |

## Solid

::: warning Experimental
These bindings are covered by tests, but no example application uses them
yet. Their API may change in a minor version.
:::

The same hooks for Solid, from `@effector-tools/models/solid`. They work
with the scope from `Provider` of `effector-solid`.

```tsx
import { For, Show } from 'solid-js';
import {
  childrenOf,
  useInstanceIds,
  useModel,
} from '@effector-tools/models/solid';

function TodoItem(props: { id: string }) {
  const todo = useModel(Todos, () => props.id, {
    subtaskIds: subtasks,
    done: childrenOf(subtasks, countCompleted),
  });

  return (
    <Show when={todo.state}>
      {state => (
        <li>
          <label>
            <input
              type="checkbox"
              checked={state().completed}
              onChange={() => todo.events.toggled()}
            />
            {state().title} ({todo.done}/{todo.subtaskIds.length})
          </label>
          <button onClick={() => todo.remove()}>×</button>
        </li>
      )}
    </Show>
  );
}

function TodoList() {
  const ids = useInstanceIds(Todos);

  return <For each={ids()}>{id => <TodoItem id={id} />}</For>;
}
```

The names and the arguments are the same as in React. The differences follow
from how Solid works — a component runs once:

- An id, a parent id or a reference may be a function: `() => props.id`.
  The result follows it. A plain value is read once.
- `useModel(model, id, related?)` returns an object whose properties are
  read like `props`: `todo.state`, `todo.done`. Each one is tracked
  separately; destructuring breaks the tracking.
- The other hooks — and `useModel(union, ref)` — return an accessor:
  `useInstance(Todos, id)()`.
- The actions read the id at the moment of the call, so they always go to
  the current instance.

`effector-solid` 0.23 works with Solid 1.x only, and so do these bindings.

## Vue

::: warning Experimental
These bindings are covered by tests, but no example application uses them
yet. Their API may change in a minor version.
:::

The same hooks for Vue 3, from `@effector-tools/models/vue`. They work with
the scope given to `EffectorScopePlugin` of `effector-vue/composition`.

```vue
<script setup lang="ts">
import { childrenOf, useModel } from '@effector-tools/models/vue';

const props = defineProps<{ id: string }>();
const todo = useModel(Todos, () => props.id, {
  subtaskIds: subtasks,
  done: childrenOf(subtasks, countCompleted),
});
</script>

<template>
  <li v-if="todo.state">
    <label>
      <input
        type="checkbox"
        :checked="todo.state.completed"
        @change="todo.events.toggled()"
      />
      {{ todo.state.title }} ({{ todo.done }}/{{ todo.subtaskIds.length }})
    </label>
    <button @click="todo.remove()">×</button>
  </li>
</template>
```

```vue
<script setup lang="ts">
import { useInstanceIds } from '@effector-tools/models/vue';

const ids = useInstanceIds(Todos);
</script>

<template>
  <TodoItem v-for="id in ids" :key="id" :id="id" />
</template>
```

The names and the arguments are the same as in React. The differences:

- An id, a parent id or a reference may be a ref or a getter:
  `() => props.id`. The result follows it.
- `useModel(model, id, related?)` returns a plain object whose properties
  are read like `props` — in a template and in `computed`: `todo.state`,
  `todo.done`. Each one is tracked separately; destructuring breaks the
  tracking. The object is not a `reactive`: the state stays the object the
  store holds.
- The other hooks — and `useModel(union, ref)` — return a `ComputedRef`.
- The actions read the id at the moment of the call.

## Tests and SSR

The whole model lives in one ordinary store with a sid, `$state`, so it is
seeded and serialized like any other. `modelState` builds its value from a
dictionary of instances:

```ts
import { modelState } from '@effector-tools/models';

const scope = fork({
  values: [[Todos.$state, modelState({ a: { title: 'A', completed: false } })]],
});

serialize(scope);
// { 'effector-models:todos': { ids: ['a'], instances: { a: { ... } }, aliases: {} } }
```

### Server rendering

The server makes a scope per request, renders, and sends the state along
with the markup; the client hydrates the same markup from it:

```tsx
// server
const scope = fork();

await allSettled(Todos.create, {
  scope,
  params: [
    { id: 'a', data: { title: 'A' } },
    { id: 'b', data: { title: 'B', completed: true } },
  ],
});

const html = renderToString(
  <Provider value={scope}>
    <List />
  </Provider>,
);
const state = JSON.stringify(serialize(scope));

// client
const scope = fork({ values: JSON.parse(state) });

hydrateRoot(
  container,
  <Provider value={scope}>
    <List />
  </Provider>,
);
```

A [model with an interface](#setup) works the same way. Its instances are
created in the scope of the request, and an event from outside reaches only
the instances of that scope through `$active`:

```tsx
const appStarted = createEvent();
const loadFx = createEffect<string, string>();

const Files = model(
  ({ id, deleted, $active }) => {
    const loaded = createEvent<string>();
    const renamed = createEvent<string>();
    const $title = createStore('', { sid: 'title' })
      .on(loaded, (_, title) => title)
      .on(renamed, (_, title) => title);
    const fetchFx = createEffect(() => loadFx(id ?? ''));

    sample({ clock: fetchFx.doneData, target: loaded });
    sample({ clock: appStarted, filter: $active, target: fetchFx });
    $title.reset(deleted);

    return { title: $title, renamed };
  },
  { name: 'files' },
);

// server: one request
const scope = fork();

await allSettled(Files.create, { scope, params: ['a', 'b'] });
await allSettled(appStarted, { scope });
```

- **The stores of an instance need sids** to reach the client. Here the sid
  is given by hand; the Effector plugin with `factories` gives it to every
  store of the description. Without a sid the client renders the instance
  from its defaults.
- **Parallel requests do not see each other**: two requests with `['a', 'b']`
  and `['b', 'c']` load and render only their own instances.
- **Nothing has to be cleaned up after a request**: when its scope becomes
  garbage, its instances count as deleted, see [Limits](#limits).

The code is checked by
[`ssr.test.tsx`](https://github.com/Olovyannikov/effector-kit/blob/main/packages/effector-models/__tests__/ssr.test.tsx).

## Examples

The [examples](./examples) of this site are complete applications with
model tests and a UI test:

- [`apps/todo`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/todo) — `child`, `useModel`
- [`apps/food`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/food) — nested data from a backend, `set`, a lens with a source, `autoCreate`
- [`apps/booking`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/booking) — `union`, `ref`, `useModel` with a union
- [`apps/tree-todo`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/tree-todo) — a tree: a model as a `child` of itself
- [`apps/notes`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/notes) — a [model with an interface](#setup): a note that saves and pins itself
- [`apps/exports`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/exports) — a process as a model: an instance that lives while an effect runs (`spawn`, `effect`, `serialize: 'ignore'`)
