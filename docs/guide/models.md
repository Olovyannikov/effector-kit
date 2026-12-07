# Models

Effector units are static: they are created once, at module level. Lists of
cards, tabs, chats or form rows need the same logic many times, with a
lifetime that follows data. `@effector-tools/models` gives that logic a home
and is designed around one goal: **behave like ordinary Effector units**.

A **model** is Effector units that belong together by meaning — stores,
events, effects and `sample` — described once by a function and created at
run time: every instance gets its own units and lives under an id. Outside an
instance only what the function returns is visible.

When the instances are plain data — thousands of rows, a normalized answer of
a backend — keep them in a [collection](./collections) instead: values of one
shape without units per instance, with relations and lenses over them.

Why it is built this way is explained in [How it works](./design). Every
export with its signature and edge cases is listed in the
[API reference](./api); typical tasks are in the [recipes](./recipes). Coming
from [`@effector-kit/models`](https://github.com/movpushmov/effector-kit), the
library this package grew out of, see the [migration guide](./keyed-migration).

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

## Describing a model {#setup}

`model` takes a function that describes one instance: any units and logic
inside, and outside — only what the function returns, the interface.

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
description works as one instance or by id, and the logic is the
same in both:

```ts
// One instance: plain units, created here.
const submission = Submission.single('submission');
submission.submit('me');

// Instances by id.
const Submissions = Submission.keyed('submissions');

Submissions.create(['a', 'b']);
Submissions.events.submit({ id: 'a', payload: 'me' }); // from the static graph
Submissions.instance('a').$pending; // the units of one instance
```

`model` returns the model with its instances — `single` and `keyed` are there to
run the same description once more, for example inside another one. The
second argument holds the options:

| Option | Type | Description |
| --- | --- | --- |
| `name` | `string` | a unique name: the sids of the model are built from it |
| `serialize` | `'ignore'` | do not serialize the instances: their ids and states. For what lives only while the application runs — the runs of an effect, open dialogs |
| `destroyOnDelete` | `boolean` | destroy the units of an instance when it is deleted. Default: `true` |

The instances need sids, and they come from one of two places:

```ts
// 1. From a name.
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

::: code-group

```json [Babel]
{ "plugins": [["effector/babel-plugin", { "factories": ["@effector-tools/models"] }]] }
```

```json [SWC (.swcrc)]
{
  "jsc": {
    "experimental": {
      "plugins": [["@effector/swc-plugin", { "factories": ["@effector-tools/models"] }]]
    }
  }
}
```

```js [Next.js]
// next.config.js
module.exports = {
  experimental: {
    swcPlugins: [['@effector/swc-plugin', { factories: ['@effector-tools/models'] }]],
  },
};
```

:::

The version of `@effector/swc-plugin` follows the version of `@swc/core`:
pick it by the [table of the plugin](https://github.com/effector/swc-plugin#installation)
and pin both. The package is tested with `@swc/core` 1.16 and the plugin
2.0, and with the Babel plugin of effector 23.


The plugin (Babel or SWC) wraps every call of `model` and gives it a sid of
its own, as it does for any factory; the stores created inside the function
get sids too, so the state of the instances is serialized without writing
`sid` by hand.

Instances with `serialize: 'ignore'` need neither. Otherwise, without a
name and without the plugin, there are no instances: reading `create`,
`$instances` and the rest throws an error that says so, and `single(name)`
and `keyed(name)` still work.

| Property of a model | Type | Behaviour |
| --- | --- | --- |
| `$ids` | `Store<string[]>` | the ids, in the order the instances were created |
| `$instances` | `Store<Record<id, state>>` | the states of all the instances by id, where a state is the values of the stores of the interface. For lists, filters and totals. An instance that did not change keeps its reference. |
| `create` | `EventCallable<string \| readonly string[]>` | creates instances with these ids; an id that exists is skipped |
| `delete` | `EventCallable<string \| readonly string[]>` | deletes instances from the model; each of them learns about it from `deleted` of its description, and then its units are destroyed |
| `deleted` | `Event<string[]>` | a fact: the ids that were in the model and are deleted |
| `instance(id)` | the interface | the units of one instance: created by `create`, or on the first read for an id from `fork({ values })`, then cached. After `delete` the units are destroyed, and the next read creates new ones |
| `events.<name>` | `EventCallable<{ id, payload }>` | an event or an effect of the interface, addressed like an instance event of a [collection](./collections#collection): one id or several. A list of calls, each with its own payload, is accepted too. An id that is not in the model is ignored |
| `emitted.<name>` | `Event<{ id, payload }>` | an event of the interface as it fires inside the instances: [events from instances](#setup-emitted) |
| `at(id)` | `{ $state, events }` | one instance by an id from a store or by a string: [one instance by an id from a store](#setup-at) |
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

- `id` — the id of the instance in the model, `null` for a single one
- `deleted` — the instance is deleted from the model: by `delete`, or
  because the effect that owns it ended. Stop the requests, timers and subscriptions
  here; a rollback does not belong here — the event fires on success too
- `$active` — the instance is in the model in the current scope; it
  limits a subscription to an event from outside, see [Limits](#limits)

### One instance by an id from a store {#setup-at}

A screen often works with one instance whose id lives in a store: the order
of the restaurant on the route, the selected note. `at` gives that instance
as units of its own — its state and its events without an id:

```ts
const currentOrder = Orders.at($restaurant);

currentOrder.$state; // Store<{ dishes, total } | null>

sample({ clock: dishChosen, target: currentOrder.events.dishAdded });
```

- the id is a store of `string | null` or a constant string:
  `Bookings.at('current')`
- `$state` is `null` while the id is `null` or there is no such instance
- an event goes to the instance whose id is in the store at the moment of
  the call. With `null` the call is dropped; a collection reports a missing
  id in `missed`, as for any instance event. Every call arrives, also several
  in one tick
- an alias works in place of the id, as in the other commands of a collection
- call `at` at module level, like `lens`; a composite id is made by the
  application — `combine($restaurant, $dish, dishId)`
- in a component the same instance is read with `useModel(Orders, id)`

`at` exists on a model and on a [collection](./collections#collection) alike.

### Events from instances {#setup-emitted}

`events` carries calls into the instances. The way back is `emitted`: on
every firing of an event of any instance, `emitted.<name>` gets the id of
that instance and the payload. It is a plain event for the static graph:

```ts
const Note = model(() => {
  const save = createEvent();
  const saveFx = createEffect(() => {});
  const saved = saveFx.done;

  sample({ clock: save, target: saveFx });

  return { save, saved };
});

const Notes = Note.keyed('notes');

sample({
  clock: Notes.emitted.saved,
  fn: ({ id }) => `Note ${id} is saved`,
  target: notifyFx,
});
```

- every event of the interface is there, callable and derived. A callable
  event fires there whoever called it: `events`, `instance(id)`, or a
  `sample` inside the instance
- effects and stores are not there. Return what the outside should hear as
  an event: `saved: saveFx.doneData`; a state is read from `$instances`
- one firing of an instance is one firing of `emitted`, in the scope where
  it happened. An event called for several ids fires once per id
- the instances of [`effect`](#setup-effect) and [`spawn`](#setup-spawn)
  report under their service ids, as in `$ids`

### In a component {#setup-component}

`useModel` gives one instance: the values of the stores of its interface and
its events and effects under the same names. For an id that is not in the
model it returns `null`:

```tsx
import { useModel } from '@effector-tools/models/react';

function FileRow({ id }: { id: string }) {
  const file = useModel(Files, id);

  if (!file) return null;

  return (
    <li>
      {file.name}
      <button disabled={file.loading} onClick={() => file.start()}>
        Download
      </button>
    </li>
  );
}
```

- the component subscribes to its own instance: a write to another one does
  not rerender it
- an event is called with its payload and goes to this instance; a call of
  an effect returns nothing
- `null` covers the moment when the id is still in the props but the
  instance is already deleted: render neither reads nor creates units for it
- `effector-solid` and `effector-vue` have the same hook in
  `@effector-tools/models/solid` and `/vue`: it returns an accessor or a
  `computed`, and the id may be reactive

The hook reads `$instances`, so only the stores and the callable units of the
interface are there. For anything else — a derived event, a nested model —
read `Files.instance(id)`, and bind its units with `useUnit` when a component
needs a narrower subscription. `instance(id)` only reads the units `create`
made for the id, so render creates nothing. The units of an id that came
from `fork({ values })` are created on its first read — once per process,
then cached. After `delete` the units are destroyed; a read of the id
creates new ones, so a component that still holds the id does not throw.

Every instance runs on its own: two instances may wait for their effects at
the same time, each with its own `$pending`.

### An effect that owns an instance {#setup-effect}

An instance can live exactly as long as an effect runs. `effect` of a
model makes such an effect: every call brings up its own instance, the
handler works with it, and when the effect ends — with a result or with an
error — the instance is deleted and its units are destroyed.

```ts
const Confirmation = model(() => {
  const asked = createEvent<string>();
  const answered = createEvent<boolean>();
  const $question = createStore('').on(asked, (_, question) => question);

  return { question: $question, asked, answered };
});

const Confirmations = Confirmation.keyed('confirmations', {
  serialize: 'ignore',
});

const confirmFx = Confirmations.effect(async (run, question: string) => {
  run.api.asked(question);

  return run.once('answered'); // waits for an answer from outside
});
```

While the effect runs, its instance is in `$ids` and `$instances` like any
other, so an effect stops being a black box with `pending`: it has a state
that can be shown and events it can be answered with.

```ts
// The screen shows the open questions and answers through the model.
Confirmations.$instances; // { 'confirmations#1': { question: 'Delete “Groceries”?' } }
Confirmations.events.answered({ id, payload: true });

// The rest of the logic sees an ordinary effect.
sample({ clock: confirmFx.doneData, filter: Boolean, target: noteRemoved });
```

The handler gets `run`:

| Field | Type | Behaviour |
| --- | --- | --- |
| `api.<name>` | `(payload) => void \| Promise<Done>` | the callable events and effects of the instance, bound to the scope of the call: they work after `await` too |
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

#### A key of your own {#setup-effect-key}

By default the id of a run is made by the model and says nothing. When a run
belongs to something — an order of a restaurant, an upload of a file — give
it that key: the instance lives under it and is found without a search.

```ts
const placeOrderFx = Placements.effect(
  async (run, order: Order) => {
    // ...
  },
  { key: order => order.restaurant },
);

// The progress of the current restaurant, by the key.
const $progress = combine(
  Placements.$instances,
  $restaurant,
  (placements, restaurant) => placements[restaurant] ?? null,
);
```

- `key` gets the params of the call and returns the id of the instance
- a key that is taken in the scope — by an instance of the model or by
  another run — fails the effect with an error named `KeyTakenError`; the
  instance that holds the key is not touched. Two calls for one restaurant
  at once are an error, not two transactions
- when the run ends, the key is free again
- the same key in two scopes is two instances: deleting it in one scope does
  not stop the run in the other

#### How `effect` works {#setup-effect-how}

`effect` returns an ordinary Effector effect — with `done`, `fail` and
`pending`, usable in `sample`, replaceable in `fork({ handlers })`. The
difference is what happens around the handler on every call:

1. **Before the handler.** The model makes an id that is unique for the
   call (or takes the [key](#setup-effect-key) given for it), creates an instance with it and binds its units to the scope of the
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
// business of the model.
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
| An id, `create` and `delete` | written by hand | done by the model | not needed |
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
      // The name gives the stores of the query their sids; the model adds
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
- the stores of a Farfetched query have sids, and the model adds the id
  of the instance to them: the data of every instance is serialized and
  comes back from `fork({ values })` without a request

The price is the memory. A query is many units: an instance with a
Farfetched query takes about 0.8 MB, with a query of effector-refetch about
1.6 MB — against about 50 KB for an instance with one plain effect. A query
per instance fits a handful of instances: open tabs, panels, a wizard. For a
list keep one query for the whole list and put its result into a
[collection](./recipes#load-a-list-from-a-server).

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
- a [key of your own](#setup-effect-key) is given at the call:
  `Queries.spawn.loadFx(id, { key: id })`; a taken key is a `KeyTakenError`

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

// By id: an operation is addressed by id.
const Sharings = Sharing.keyed('sharings');
Sharings.events.linkCopied({ id: 'note-1' });
```

Such a model has nothing to serialize, and in `$instances` its instances
are empty objects: the model knows only their ids.

### Nesting {#setup-nesting}

A description may run other descriptions inside — one instance with
`single` or many by id with `keyed`. The logic of every level stays at its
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

  // Every todo has its own model of subtasks.
  const subtasks = Subtask.keyed('subtasks');

  sample({ clock: subtaskAdded, target: subtasks.create });
  sample({
    clock: subtaskToggled,
    fn: id => ({ id }),
    target: subtasks.events.toggle,
  });
  // The todo is deleted — its subtasks go with it.
  sample({ clock: deleted, source: subtasks.$ids, target: subtasks.delete });

  // A value over the nested model is the logic of the todo.
  const $progress = subtasks.$instances.map(items => {
    const all = Object.values(items);

    return { done: all.filter(item => item.done).length, total: all.length };
  });

  return { progress: $progress, subtaskAdded, subtaskToggled, subtasks };
});

const Todos = Todo.keyed('todos');
```

- every parent gets its own nested model: subtasks of different todos
  with the same id are different instances, also after serialization
- a component reaches a nested instance through its parent —
  `Todos.instance(id).subtasks.instance(subtaskId)` — and calls its units directly
- from the static graph a nested instance is addressed through an event of
  the parent, like `subtaskToggled` above: `events` of a nested model
  belongs to one parent
- deleting the parent does not delete the nested instances by itself: pass
  it on with `deleted`, as above. When the units of the parent are destroyed, the
  units of the nested instances go with them
- a nested model is one more set of units per parent: count it in the
  memory

### Limits

Every instance gets its own units — this is the "units per instance"
approach from [How it works](./design), with its price.

- **Memory grows with the data.** An instance with one store and an event
  takes about 25 KB, with one effect about 50 KB (an effect is the heaviest
  unit of effector on its own), and the `Submission` model from the top of
  this page about 140 KB ([the measurement](https://github.com/Olovyannikov/effector-kit/blob/main/scripts/bench/memory.mjs)). This fits tens and
  hundreds of instances, not thousands — for those keep the data in a
  [collection](./collections) and the effects at module level, taking the id.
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
  the model and the id are added to them. Without sids the state of the
  instances stays on the server. The first render on the client still shows
  it — `$instances` is serialized by the model — but the stores of the
  instance start from their defaults, and its first change overwrites the
  rest of the fields with them. When that happens, the model warns once in
  the console outside production and names the stores; `serialize` on the
  server warns about the same stores too. It is the rule for any store of
  Effector; the
  [downloads](./examples#downloads-work-that-can-be-cancelled) example has
  the plugin on.
- **An id that came from `fork({ values })` becomes the scope's own at its
  first touch** — a call through `events` or a change of the instance. Until
  then, if another scope in the same process creates and deletes the same id,
  its units are destroyed; the hydrated scope reads the id again and gets new
  units with its own state. To hold the units from the start, call `create`
  with the ids after `fork`: an existing id keeps its state.
- **The state of an instance goes into `serialize` twice**: in the stores of
  the instance by their sids and in the summary store of the model, which
  `$instances` reads on the client before the instances are connected. The
  payload of a model is about twice its data.
- **The function must be pure.** It is called once per instance and once
  more to learn the shape of the interface.

## Tests and SSR

A [collection](./collections) lives in one ordinary store with a sid, `$state`, so it is
seeded and serialized like any other. `seed` builds an initial state from a
dictionary of instances:

```ts
import { collection } from '@effector-tools/models';

const TodoList = collection({
  name: 'todos',
  defaults: { title: '', completed: false },
});

const scope = fork({
  values: [TodoList.seed({ a: { title: 'A', completed: false } })],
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

await allSettled(TodoList.create, {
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
  store of the description. Without a sid the state is lost on the client at
  the first change of the instance, and the model warns about it — see
  [Limits](#limits).
- **Parallel requests do not see each other**: two requests with `['a', 'b']`
  and `['b', 'c']` load and render only their own instances.
- **Nothing has to be cleaned up after a request**: when its scope becomes
  garbage, its instances count as deleted, see [Limits](#limits).

The code is checked by
[`ssr.test.tsx`](https://github.com/Olovyannikov/effector-kit/blob/main/packages/effector-models/__tests__/ssr.test.tsx).

## Examples

The [examples](./examples) of this site are complete applications with
model tests and a UI test:

- [`apps/todo`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/todo) — `child`, `useCollection`
- [`apps/food`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/food) — a collection for the menu next to a model of an order; placing it is a transaction with a rollback
- [`apps/booking`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/booking) — `union`, `ref`, `useCollection` with a union
- [`apps/tree-todo`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/tree-todo) — a tree: a model as a `child` of itself
- [`apps/notes`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/notes) — a [model](#setup): a note that saves and pins itself
- [`apps/exports`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/exports) — a process as a model: an instance that lives while an effect runs (`spawn`, `effect`, `serialize: 'ignore'`)
