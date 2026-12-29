# Changelog

## Unreleased

### Breaking changes

- Subscribe to functional events under `outputs` and select children through `instance.models`. Call `instances.resetAll()` for a full reset.
- Share repeated bindings per owner and address. Instance-local projections stay in their scope. UI commands follow a rename and expire on deletion or restore. All three adapters accept `forceScope`.
- Validate snapshots and relation ownership. Use application codecs for embedded signals. Normalize partial nested lists with `reconcile` and handle `failed`.

- Replace `collection` with `model(initial, reducers, options)`. Extend object models with `.api(reducers)`. Functional models still accept options second.
- Address both forms through `instances`, use `payload` and call commands directly. Duplicate creation skips existing ids. Lifecycle events are per id. Use `addFx` for generated ids and `reset` for initial values.
- Replace `lens` with `filter` and `sortBy`, relation `key` with `field`, and the old adapter hooks with `useModel` or store subscriptions. Use canonical ids after renaming.
- For object snapshots keep the original SID including any `effector-models:` prefix. Resolve aliases before migration. See [the upgrade guide](https://olovyannikov.github.io/effector-kit/guide/migration-0-13#object-migration). The process compatibility entry remains available at `/legacy`.

## 0.13.0

### Breaking changes

- `model(describe, options?)` creates a dynamic model. Define a reusable description as a function. Replace `keyed` with a named model and `single` with a fixed id or a plain factory.
- Move lifecycle operations under `instances`. Replace `Model.create('a')` with `Model.instances.create({ id: 'a' })` and `Model.$instances` with `Model.instances.$state`. Use `Model.instances.at(id).instance.$state` for one row.
- Call `Model.edit` directly. Return a derived event to observe delivery instead of subscribing to `Model.emitted.edit`. Use `spawn(Model.runFx)` for temporary instances.
- React, Solid and Vue `useModel` consume the new model. `ModelAt` describes a model binding. Collection types and commands, including `At`, keep their current contracts.
- SSR now uses a single SID per root tree. Activate saved instances with `instances.activate` before UI hydration. Upgrade client and server together and invalidate or version existing snapshots. There is no automatic conversion from 0.12. The previous core and its types remain available at `@effector-tools/models/legacy`.

See the [migration guide](https://olovyannikov.github.io/effector-kit/guide/migration-0-13). The runtime depends on Effector graph and scope internals. Compatibility checks cover Effector 23.4.4, 23.5.0 and 23.5.2.

## 0.12.0

### Added

- Model and collection: `at(id)` — one instance by an id from a store (or by
  a string): `$state` is its state or `null`, `events` are its events (and
  the effects of a model) without an id. A call goes to the instance whose id
  is in the store at that moment; with `null` it is dropped, a missing id of
  a collection goes to `missed`. Every call arrives, also several in one tick.
  An alias of a collection works in place of the id.
- Types `At`, `AtId` and `AtEvents`.

## 0.11.0

### Added

- Model: `effect(handler, { key })` and `spawn.<name>(params, { key })` give
  the instance of a run an id of your own, so it is read as
  `$instances[key]` instead of being searched for. A key taken in the scope —
  by an instance or by another run — fails the call with an error named
  `KeyTakenError`; two runs in one tick cannot take the same key.
- Collection: `addFx` — the same as `add`, and its result is the ids it gave.
  A copy made with `attach` gets the ids of its own calls only.
- Types `EffectConfig` and `SpawnConfig`.

### Changed

- Model: the registry of running effects lives in the state of the scope.
  A run whose instance was deleted from outside no longer removes an
  instance that took the same key after it.

## 0.10.2

### Fixed

- Model: `delete` and then `create` of the same id in one tick lost the
  instance. The order of the calls wins now: the instance stays.
- Model: `instance(id)` no longer throws for an id whose units were
  destroyed — it creates new ones. The ban was shared by all scopes, so a
  delete in one scope broke an id hydrated into another (SSR, tests), and the
  set of destroyed ids grew without limit on a server.
- Collection: `unalias` reports the removed aliases in `deleted`, so
  references and children that store an alias are cleaned up.
- Lens: `$ids`, `$items` and `field().$values` no longer update in a scope
  when another scope writes the same model and the selection stays the same.

### Added

- `seed(instances, aliases?, lastId?)` and `collectionState(..., lastId?)`:
  the number `add` goes on from, so its ids do not repeat after seeded ids are
  deleted.

## 0.10.1

### Changed

- An instance of a model takes about 20 KB less memory: an instance with a
  store and an event went from about 47 KB to 26 KB, the `Submission` model
  from 163 KB to 142 KB. The state of an instance is no longer gathered with
  a `combine` per instance, and the check of ownership after
  `fork({ values })` is one per model instead of one per instance.

## 0.10.0

### Breaking

- `collection.$state` is typed as `Store`, read-only. A write to it skipped
  the facts, the relations and `missed`. Seed tests with the new `seed`:
  `fork({ values: [Todos.seed({ a: { ... } })] })` instead of
  `[[Todos.$state, collectionState({ ... })]]`. Persist with `source` and
  `target`: `persist({ source: Todos.$state, target: Todos.restore, key })`.
- The internal members of a collection (`'~link'`, `'~react'`, `'~track'`,
  `'~reducers'`) moved behind a symbol: they no longer show up in
  autocomplete and `keyof`.
- `'~kind'` of a model is `'model'` instead of `'keyed'`.

### Added

- `collection.seed(instances, aliases?)`: a `[store, state]` pair for
  `fork({ values })`.
- `collection.restore`: replaces the whole state without facts and without
  checking relations — for persistence and undo by a snapshot.

## 0.9.3

### Fixed

- A run of `effect` or `spawn` took over an instance whose id matched its
  service id (`<name>#<n>`) and deleted it when it ended. The service id now
  skips ids that are in use.
- Two `create` calls in one launch read a stale owner mark of the scope.
  With different ids, the garbage collector could destroy the units of live
  instances; with the same id twice, `delete` no longer destroyed the units
  (a leak). The mark now exists before any effect reads it.
- `events.<name>` with the same id twice in one call (`{ id: ['a', 'a'] }`)
  wrote twice. It writes once now, as a collection does.
- `collection.rename` onto an id in use replaced that instance silently: no
  `deleted`, and its children and refs moved to the renamed one. The
  instance under `to` is now deleted first, by the rules of `delete`, and
  then the id moves.
- `computed` whose function reads `id` kept the result of the old id after
  `rename`.
- `lens(...).only(ids)` ignored aliases.

## 0.9.2

### Fixed

- An id that came from `fork({ values })` becomes the scope's own at its
  first touch: a call through `events` or a change of the instance. Before,
  only `create` made a scope an owner, so another scope in the same process
  that created and deleted the same id destroyed its units, and
  `instance(id)` threw in the hydrated scope.

## 0.9.1

### Added

- A warning when state is lost after hydration. An instance that came from
  `fork({ values })` and changes for the first time, in a model with stores
  that have no sid, logs `console.warn` once per model, outside production.
  The warning names the stores of the interface and counts the internal
  ones. Derived stores, stores with `serialize: 'ignore'` and models with
  `serialize: 'ignore'` are not checked.

### Fixed

- docs: without sids hydration does not render the defaults. The first
  render shows the state from the server, and the first change of the
  instance overwrites it.

## 0.9.0

### Added

- `Model.emitted.<name>`: the events of the interface as they fire inside the
  instances, `Event<{ id, payload }>` for the static graph. Every event is
  there, callable and derived, whoever called it; effects and stores are not.
  One firing of an instance is one firing of `emitted`, in its scope.
- type `ModelEmitted<Api>`: the type of `emitted`.

### Fixed

- docs: the table of `run` listed `events.<name>`; the handler gets `api.<name>`.

## 0.8.0

### Added

- `useModel(Model, id)` in `@effector-tools/models/react`, `/solid` and `/vue`:
  one instance of a model — the values of the stores of its interface and its
  events and effects under the same names. `null` for an id that is not in
  the model, so render never reads or creates the units of a deleted
  instance. The component is subscribed to its own instance only; in Solid
  and Vue the id may be reactive.
- type `ModelView<Api>`: the result of `useModel`.

`useModel` and `ModelView` were the names of the collection hook and its
view up to 0.6; since 0.7.0 those are `useCollection` and `CollectionView`.
Coming from 0.6, rename them first.

## 0.7.0

Model first: `model` is units created dynamically and grouped by meaning, and
a collection of plain data is an add-on with its own name. See
[ADR 0001](https://github.com/Olovyannikov/effector-kit/blob/main/docs/adr/0001-model-first.md).

### Changed

| Before                                         | Now                                                                                |
| ---------------------------------------------- | ---------------------------------------------------------------------------------- |
| `model({ name, defaults, events })`            | `collection({ name, defaults, events })`                                           |
| type `Model<State, Payloads>`                  | type `Collection<State, Payloads>`                                                 |
| type `ModelConfig<State, Payloads>`            | type `CollectionConfig<State, Payloads>`                                           |
| type `ModelState<State>`, `modelState()`       | type `CollectionState<State>`, `collectionState()`                                 |
| type `ModelLike<State>`                        | type `CollectionLike<State>`                                                       |
| type `Keyed<Api>`                              | type `Model<Api>`                                                                  |
| type `KeyedOptions`                            | type `ModelOptions`                                                                |
| type `KeyedEvents<Api>`                        | type `ModelEvents<Api>`                                                            |
| `child({ parent, model, key })`                | `child({ parent, children, key })`; the relation has `children` instead of `model` |
| `useModel(collection, id)` (React, Solid, Vue) | `useCollection(collection, id)`                                                    |
| types `ModelView`, `UnionModelView`            | `CollectionView`, `UnionView`                                                      |

`model(fn, options?)` takes only a function now; `useModel` is free for a
hook of a model later. Sids, snapshots and the behaviour of both forms stay
the same.

```ts
// before
import { model } from '@effector-tools/models';

const Todos = model({ name: 'todos', defaults: { title: '' } });

// now
import { collection } from '@effector-tools/models';

const Todos = collection({ name: 'todos', defaults: { title: '' } });
```

### Removed

- **`task`** and **`useTaskPending`** (React, Solid, Vue). A process over one
  instance is an effect inside a model: its `pending` is a store of the
  interface and is visible per instance in `$instances`; a process that lives
  for one call is `Model.effect`. The [food
  order](https://github.com/Olovyannikov/effector-kit/tree/main/apps/food)
  example places an order this way.

```ts
// before
const submission = task(Orders, { effect: submitOrderFx, map: ({ id }) => id });

// now
const Orders = model(({ id }) => {
  const submitFx = attach({ effect: submitOrderFx, mapParams: () => id });

  return { submitting: submitFx.pending, submitFx };
});
```

## 0.6.0

A model with an interface speaks the words of a collection of data: one
vocabulary for both forms of `model`.

### Changed

| Before                            | Now                                                                                                           |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `$keys`                           | `$ids`                                                                                                        |
| `add(keys)`                       | `create(ids)`                                                                                                 |
| `remove(keys)`                    | `delete(ids)`                                                                                                 |
| the fact `removed`                | the fact `deleted`                                                                                            |
| `instance(key)`                   | `instance(id)`                                                                                                |
| `api.<name>({ key, params })`     | `events.<name>({ id, payload })`; `id` is one id or several, as for an instance event of a collection of data |
| context `{ key, removed }`        | context `{ id, deleted }`                                                                                     |
| option `destroyOnRemove`          | option `destroyOnDelete`                                                                                      |
| sid `effector-models:<name>:keys` | sid `effector-models:<name>:ids`                                                                              |

```ts
// before
Files.add(['a', 'b']);
Files.api.start({ key: 'a' });
Files.remove('a');

// now
Files.create(['a', 'b']);
Files.events.start({ id: ['a', 'b'] });
Files.delete('a');
```

The sid of the list of ids changed: a snapshot saved by an earlier version
does not bring the list back.

### Fixed

- **The units of a model with an interface no longer pile up on a server.**
  A request scope is never deleted, it becomes garbage; the instances it
  created stayed in the process for good. Now, when the garbage collector
  takes a scope, its instances count as deleted and their units are
  destroyed unless another scope needs them.

### Tests

- Server rendering of both forms: a scope per request, `renderToString`,
  `serialize`, hydration with `hydrateRoot` and work after it; parallel
  requests do not see each other's instances.

### Removed

- **`any`** — the events of the interface from every instance. Values over
  all the instances are `$instances`.
- **`run.key` and `run.state()`** of an effect that owns an instance. The
  state of a run is in `$instances`.

## 0.5.0

### Removed

- **`optimistic`, `abort`, `aborted` and `signal` of a `task`.** No example
  used them any more: a process that is cancelled, reports its progress or
  writes optimistically and rolls back is written as a model with an
  interface (`model(() => { ... })`), where an instance has effects of its
  own.

  A `task` keeps what Effector itself does not give for a collection of
  data: at most one run per instance, `$pending` by id, `done` and `failed`
  with the id, and a run taken off when its instance is deleted.

  ```ts
  // before
  const pinning = task(Notes, {
    effect: pinNoteFx,
    map: ({ id, signal }, pinned: boolean) => ({ id, pinned, signal }),
    optimistic: (note, pinned) => ({ ...note, pinned }),
  });

  // after: see `apps/notes/src/model/note.ts` — the pin, its request and its
  // rollback live inside the description of a note
  ```

### Changed

- **`instance(key)` does not bring back an instance whose units were
  destroyed.** It throws until the key is added again. Before, a component
  still holding a removed key re-created the units, and nothing destroyed
  them afterwards. A key that came from `fork({ values })` still gets its
  units on the first read.
- **`run.state()` is typed `Promise<state | undefined>`:** it resolves
  `undefined` once the instance was removed, as it did before.
- **The `removed` event of a description is described as it behaves:** it
  fires whenever the instance goes away — removed from the collection, or
  the effect that owns it ended. Stop processes there; a rollback belongs
  in the handler.

### Fixed

- No `.watch` inside the package: waiting in `run.once` and stopping a run
  on removal go through the graph.
- The reducers of a `task` no longer mutate the object of a run; a run is
  recognised by a token. The behaviour is the same.

### Documentation

- The reference lists `run` as a table, `keyed(name, options?)`,
  `Keyed.name` and `destroyOnRemove` in the signature of `model`.
- The guide shows how to read an instance in a component: one `useUnit`
  with `on*` names.
- The downloads example turns the Effector plugin on, so the state of every
  instance is serialized.

## 0.4.3

### Changed

- **`remove` destroys the units of an instance.** A removed instance stops
  reacting to anything, and one added again with the same key starts from
  the defaults; before, its units and its state stayed until `destroy(key)`.
  The units are shared between scopes, so they are destroyed only when no
  other scope has added the same key. `destroyOnRemove: false` returns the
  previous behaviour.

### Added

- **`spawn` of a collection of models with an interface** (experimental) — an
  effect of the interface called on an instance that lives for one call. It
  is used inside the handler of an ordinary effect; the instance is brought
  up, its effect runs, and then the instance is removed and its units are
  destroyed.

  ```ts
  const loadTodoFx = createEffect((id: string) => Queries.spawn.loadFx(id));
  ```

  While the call is on the way, the instance is in `$keys` and `$instances`:
  the requests that run now are a list with a state of each.

- **`run.call`** for an effect that owns an instance: it runs a function in
  the scope of the call at any moment, also after `await` — units of other
  models, nested `effect` and `spawn`.

### Documentation

- **How `effect` works** — what happens around the handler on every call,
  and one process written in three ways: by hand, with `effect`, and
  without an instance. Plus the effect as a side effect of Farfetched and
  effector-refetch.
- **A long transaction** — a page section with a tested example: several
  steps with an undo and a nested transaction on `createAsyncAction` from
  `effector-action`, and the same with an instance when the progress of
  several transactions has to be shown.

### Added

- **`model` with an interface returns a collection and takes options.** One
  call instead of `model(create)` followed by `keyed(name)`; `single` and
  `keyed` stay on the result.

  ```ts
  const Queries = model(
    () => {
      // ...
    },
    { name: 'queries' },
  );
  ```

  - `name` — the sids of the collection are built from it. It is optional
    when the Effector plugin has `@effector-tools/models` in its
    `factories`: the plugin gives the call a sid of its own.
  - `serialize: 'ignore'` — the keys and the states of the instances are not
    serialized. For what lives only while the application runs: the runs of
    an effect, open dialogs. Such a collection needs no name.

  - `destroyOnRemove` — destroy the units of an instance when it is removed.
    `true` by default.

  Without a name, without the plugin and with a serialized collection there
  is no collection: its members throw an error that explains what to do,
  and `single(name)` and `keyed(name)` work as before.

## 0.4.2

### Added

- **An effect that owns an instance** (experimental) — `effect` of a
  collection of models with an interface. Every call brings up its own
  instance, the handler works with it, and when the effect ends the instance
  is removed and its units are destroyed.

  ```ts
  const confirmFx = Confirmations.effect(async (run, question: string) => {
    run.api.asked(question);

    return run.once('answered'); // waits for an answer from outside
  });
  ```

  While the effect runs, its instance is in `$keys` and `$instances`: the
  effect has a state that can be shown and events it can be answered with.
  The handler gets `run` — `{ key, api, once, state, signal }`; the units in
  `api` are bound to the scope of the call and work after `await`.

## 0.4.1

### Fixed

- **Nested collections of models with an interface.** A description may run
  `keyed` inside, and every parent gets its own collection. Two defects of
  that case are fixed:
  - the sid of a nested instance did not include the key of its parent, so
    after `serialize` and `fork({ values })` instances of different parents
    with the same key got the same state;
  - `destroy` of a parent left the units of its nested instances alive.

  Nesting is described in the guide, with an example.

### Documentation

- An example of a model without its own state: an interface of operations
  and facts only.

## 0.4.0

### Removed

- **`update` in the context of a `task`** and **`start` with a list**. Both
  were added for an example that is now written as a model with an
  interface, and no example used them any more. Progress of a request and
  several instances started at once are shown by
  [`apps/downloads`](../../apps/downloads) in the new form.

### Changed

- `$instances` of a collection of models with an interface is created
  together with the collection, not on first access: a state changed before
  the first access did not get into it.

## 0.3.3

### Added

- **`$active` in the context of a model with an interface** — whether the
  instance is in the collection of the current scope. The units of an
  instance are shared between scopes, so an event from outside reaches them
  also where the key is absent and after the instance was removed; `$active`
  limits such a subscription:

  ```ts
  model(({ $active }) => {
    sample({ clock: appFocused, filter: $active, target: refreshFx });
    // ...
  });
  ```

## 0.3.2

### Added

- **`$instances` of a collection of models with an interface** — the states
  of all the instances by key, for lists, filters and totals:

  ```ts
  const Files = File.keyed('files');

  const $activeCount = Files.$instances.map(
    files => Object.values(files).filter(file => file.loading).length,
  );
  ```

  A state is the values of the stores of the interface. The store is created
  on first access, and only then the instances start reporting to it.

## 0.3.1

### Added

- **A model with an interface** (experimental) — `model` takes a function:
  any units and logic inside, and outside only what the function returns.
  The description runs as one instance or as a collection by key.

  ```ts
  const Submission = model(() => {
    const submit = createEvent();
    const submitFx = createEffect(() => {});

    sample({ clock: submit, target: submitFx });

    return { submit, $pending: submitFx.pending };
  });

  const submission = Submission.single('submission');
  const Submissions = Submission.keyed('submissions');

  Submissions.add('a');
  Submissions.api.submit({ key: 'a' });
  Submissions.instance('a').$pending;
  ```

  The function gets `{ key, removed }`: the key of its instance and the
  event "the instance is being removed", by which it stops its requests and
  timers. `api` takes one call or a list of calls.

  Every instance gets its own units, so memory grows with the data: the
  form fits tens and hundreds of instances. The limits are listed in the
  guide.

## 0.3.0

The public API gets smaller: what duplicated other API and was used by no
example is removed.

### Removed

- **`aliases()`**, with the types `Aliases` and `AliasTarget` — the wrapper
  deprecated since aliases moved into the model. Use `model.$aliases`,
  `model.alias` and `model.unalias`; `useResolvedId` takes the model itself.
- **`useInstanceEvents`** in the React, Solid and Vue bindings — the same
  bound events are `useModel(model, id).events`.

  ```ts
  // before
  const { renamed } = useInstanceEvents(Chats, id);
  // after
  const { events } = useModel(Chats, id);
  events.renamed('New title');
  ```

## 0.2.18

### Added

- **`update` in the context of a `task`** — a write into the instance while
  the work goes: progress, an intermediate result.

  ```ts
  task(Files, {
    effect: downloadFx,
    map: ({ state, signal, update }) => ({
      url: state.url,
      signal,
      onProgress: (loaded: number) => update({ loaded }),
    }),
  });
  ```

  It can be called from outside of effector — a timer, a callback of a
  request — and stays in the scope of the run. It follows the instance
  through `rename` and does nothing once the run has ended or was stopped.

## 0.2.17

### Added

- `start` of a `task` takes a list and starts a run for every instance in
  it — "download all" without a loop:

  ```ts
  sample({
    clock: allStarted,
    source: Files.$ids,
    fn: ids => ids.map(id => ({ id })),
    target: download.start,
  });
  ```

  A single `{ id, params }` works as before.

## 0.2.16

### Added

- **Vue bindings** — `@effector-tools/models/vue`: the same hooks as for
  React, on top of `effector-vue/composition` (Vue 3.4 and later).

  ```ts
  const todo = useModel(Todos, () => props.id, {
    done: childrenOf(subtasks, countCompleted),
  });
  ```

  ```html
  <li v-if="todo.state" @click="todo.events.toggled()">
    {{ todo.state.title }} ({{ todo.done }})
  </li>
  ```

  An id may be a ref or a getter, `useModel` of a model returns a plain
  object whose properties are tracked when read, the other hooks return a
  `ComputedRef`. `effector-vue` and `vue` are optional peer dependencies.

## 0.2.15

### Added

- **Solid bindings** — `@effector-tools/models/solid`: the same hooks as
  for React, on top of `effector-solid` (Solid 1.x).

  ```tsx
  const todo = useModel(Todos, () => props.id, {
    done: childrenOf(subtasks, countCompleted),
  });

  todo.state?.title;
  todo.done;
  todo.events.toggled();
  ```

  An id may be a function, `useModel` of a model returns an object whose
  properties are tracked when read, the other hooks return accessors.
  `effector-solid` and `solid-js` are optional peer dependencies.

## 0.2.14

### Changed

- `map` of a `task` gets the parameters of the start as the second argument
  too. Their type is written once and everything else is inferred — the
  state from the model, the payloads of `start`, `done` and `failed` from
  the parameters:

  ```ts
  task(Orders, {
    effect: submitOrderFx,
    map: ({ id, signal }, dishes: DishOrder[]) => ({ id, dishes, signal }),
  });
  ```

  `params` in the first argument stays.

## 0.2.13

### Added

- **`optimistic` in `task`** — an optimistic write: the instance changes at
  the start, and the write is rolled back if the effect fails or the run is
  aborted. The rollback goes field by field: only the fields the write
  changed, and only those nobody changed since.

  ```ts
  const pinning = task(Notes, {
    effect: pinNoteFx,
    optimistic: (note, pinned: boolean) => ({ ...note, pinned }),
  });
  ```

### Fixed

- `task`: several `start` calls in one tick started only the last one, and
  several runs finishing or being aborted in one tick settled only the last
  one. Every call is handled now.

## 0.2.12

### Added

- **`task(model, { effect, map? })`** — work over an instance: an effect
  that runs for one instance, with at most one run per instance.

  ```ts
  const submission = task(Orders, {
    effect: submitOrderFx,
    map: ({ id, state, signal }) => ({ restaurant: id, order: state, signal }),
  });
  ```

  `start({ id, params })`, `abort(id)`, `$pending`, `done`, `failed`,
  `aborted`. Deleting an instance stops its run, `rename` moves it; `signal`
  is aborted together with the run, and the result of a stopped run is
  dropped.

- **`useTaskPending(task, id)`** — whether the instance has a run.

## 0.2.11

### Added

- **A reducer may return `null`** to delete its instance: "one less, and the
  last one takes the line away" is one instance event. The deletion is an
  ordinary one — with aliases, the `deleted` fact and the cascade over
  relations. Events of a lens behave the same.
- **`model.add(data)`** creates instances with ids the model gives itself.
  `createId` in the config turns the number of an instance into its id
  (default: `<name>-<number>`). The ids are never reused, also after
  `delete` and `clear`: the counter is kept in the state as `lastId` and is
  serialized with it. `created` reports the ids.

The state of a model has `lastId` only after the first `add`; models that do
not use it are stored as before.

## 0.2.10

### Added

- **`normalize(model, spec)`** puts a nested document — an answer of a
  backend where children lie inside their parents — into models with one
  event.

  ```ts
  const menu = normalize(Restaurants, {
    id: (restaurant: RestaurantDto) => restaurant.name,
    nested: {
      dishes: {
        relation: dishes,
        id: (dish, { parentId }) => `${parentId}/${dish.name}`,
      },
    },
  });

  sample({ clock: loadRestaurantsFx.doneData, target: menu.set });
  ```

  - `set` replaces the content of every model the document touches, as
    `model.set`; `upsert` merges and deletes nothing.
  - The field of the relation with the id of the parent is filled by itself.
  - `recursive: true` describes a level of children arranged like its
    parent — a tree of any depth.

- `child(...)` returns `key`, the name of the field with the id of the
  parent.

## 0.2.9

### Added

- **`computed(model, fn)`** — a value computed for every instance: a price
  that depends on another model, the errors of a row, counters over a
  branch of a tree.

  ```ts
  const rows = computed(OrderLines, Dishes.$instances, (line, menu) => ({
    total: (menu[line.dish]?.price ?? 0) * line.amount,
  }));

  useModel(OrderLines, id, { row: rows }).row?.total;
  ```

  - A source — a store or an object of stores — lets the value see other
    models.
  - Only the instances that changed are computed again; a result with the
    same fields keeps its reference.
  - `get(id)`, the last argument of the function, reads the value of another
    instance of the same computation.

- **`useComputed(computed, id)`**, and a computed value in `related` of
  `useModel`.

## 0.2.8

### Added

- **A lens can look outside its model.** `where` and `sortBy` take a source
  — a store or an object of stores, as in `combine` — and pass its value to
  the function:

  ```ts
  const visible = lens(Todos).where(
    $filter,
    (todo, filter) => filter === 'all' || todo.completed,
  );
  ```

  The stores of such a lens follow both the model and the source, and its
  events write into what is selected at the moment of the write. They read
  the source the way a `sample` with `source` does: the same event called
  several times in one tick is applied once, with the last payload. Lenses
  without a source work as before.

## 0.2.7

### Added

- **`ref(...)` returns the relation** with a reverse lookup:
  `$idsByTarget` holds the ids of the instances that refer to every target,
  by its real id and in the order of the model. For a union the index is
  keyed by the kind first. The store is created on first access. `ref` used
  to return nothing, so existing code is not affected.
- **`useReferrerIds(ref, targetId)`** — the same in React; takes an alias,
  and `{ kind, id }` when the target is a union.
- **`StateOf<typeof Model>`** — the type of an instance of a model.

## 0.2.6

### Added

- **`model.move`** changes the order of the instances: `{ id, to }` puts an
  instance at a position, `{ id, before }` and `{ id, after }` — next to
  another one. The id and the anchor may be aliases; a missing instance or
  anchor is reported in `missed`. The order of the children in a `child`
  relation follows.
- **`lens(...).sortBy(compare)`** — the selection in a computed order. The
  model is not changed; instances the comparator calls equal stay in the
  order of the model.

## 0.2.5

### Added

- **`model.set(items)`** replaces the collection with a list. Instances that
  are not in the list are deleted, new ones are created, the rest are
  replaced by `defaults` and `data`; the order of the ids becomes the order
  of the list.

  This is the way to put fresh data from a server into a model. Unlike
  `clear` followed by `create`, only what is really gone is reported in
  `deleted`, so references to the instances that stayed are kept. An
  instance whose values did not change keeps its reference.

- **`model.created`** — a fact with the ids of the instances that did not
  exist before the write. It fires for `create`, `upsert`, `set` and for the
  first write with `autoCreate`; replacing an existing instance is not
  reported.

## 0.2.4

The package is renamed: **`@effector-tools/models`** instead of
`@olovyannikov/effector-models`. The API is the same; replace the name in
`package.json` and in the imports. This version is the last one published
under the old name as well; later ones come out only as
`@effector-tools/models`.

### Added

- **Lenses**: `lens(Model)` describes a selection of instances.
  - Narrowing: `where(predicate)`, `only(ids)`, `first()`, `last()`.
  - Reading: `$ids`, `$items`, `$count` — derived stores that update only
    when the selection really changes.
  - Writing: `update`, `delete` and `events.<name>` act on what is selected
    at the moment of the write, so they go into `target` as they are.
  - `field(key)` — a lens on a field of the selected instances: `$values`,
    `set`, `over`.

  Stores and events are properties created on first access; there is nothing
  to call.

## 0.2.3

### Added

- `autoCreate: true` in `model(...)`: an instance is created on the first
  write. `update` and instance events addressed to a missing id are applied
  to `defaults` instead of going to `missed`.
- `model.applied` — a fact of a write through `update` or an instance event:
  `{ action, changes: [{ id, prev, next }] }`. It fires for every call that
  changed something, unlike a `sample` with `source`, which keeps the last
  call of a tick.

Both are what `@olovyannikov/effector-forms` is built on.

## 0.2.2

### Fixed

- **Relations between two models and commands of the same tick.** The
  limitation from 0.2.1 is gone. A relation reacts to a `deleted` or
  `renamed` fact after the commands already launched in that tick, so it used
  to reach data written after the fact: reloading lists and their cards in
  one `sample` (`clear`, `create`, `create`) deleted the new cards and
  cleared the new references. The model now remembers when a field used by a
  relation was written, and a relation skips what was written after the
  fact.

### Known limitation

- A list of references rewritten after the fact is kept as a whole, also
  when the new list still contains the deleted id.

### Internal

- The package folder is `packages/effector-models`; `repository.directory`
  and the release workflow follow.

## 0.2.1

A second review of the rewritten core.

### Fixed

- **Trees and self-references.** A model's reaction to its own fact (the
  cascade of a tree, a `ref` to itself) is applied inside the same write.
  Before, it ran after the commands already launched in the same tick, so
  `clear` followed by `create` of the same tree deleted the new nodes.
- Writing a previously seen state object back into `$state` (restoring a
  snapshot) no longer re-emits its old `deleted` / `renamed` / `missed`.
- The id or alias `'__proto__'` is stored as an ordinary key. It used to
  change the prototype of the dictionary and leave `ids` and `instances`
  out of sync.
- `ref` to a `union`: renaming a target keeps the other fields of the
  reference (`{ kind, id, seat }` used to become `{ kind, id }`).

### Changed

- Deleting a branch of a tree emits one `deleted` fact with every deleted id
  instead of one fact per level.

### Known limitation

- A relation between two models still reacts after the commands already
  launched in the same tick. See
  [Relations](https://olovyannikov.github.io/effector-kit/guide/keyed-models#relations).

## 0.2.0

A review of the core found that writes could be lost or reordered. The model
is rebuilt on one store with reducers, which changes how it is seeded and
serialized.

### Breaking

- **One writable store per model, `$state`**: `{ ids, instances, aliases }`
  under the sid `effector-models:<name>`. `$instances`, `$ids` and `$aliases`
  are derived from it and are no longer writable. The separate
  `effector-models:<name>:aliases` sid is gone.
  - Seed with `fork({ values: [[Model.$state, modelState({ ... })]] })`
    instead of `[[Model.$instances, { ... }]]`.
  - Serialized state has the new shape; state serialized by 0.1.x does not
    hydrate.
- `clear` reports the deleted ids and aliases in `deleted`.
- `ref` requires a single-reference field to accept `null`
  (`string | null`): that is what a deleted target is replaced with.
- `ModelLike` requires `$ids` and the internal `~link`.

### Fixed

- **Lost writes.** Commands launched one after another in the same tick —
  `target: [a, b]`, two prepends of one event — were coalesced: only the last
  payload of an instance event survived, and `rename` → `update` or
  `delete` → `create` ran in the wrong order. Every write is a reducer of
  `$state` now and is applied in order.
- **Lost facts in relations.** When `deleted` or `renamed` fired twice in one
  tick, `child` and `ref` saw only the last one: a tree with a `ref` to
  itself kept links to a deleted root, a tree with a second `child` kept the
  orphans, `union.delete` with mixed kinds cleaned only the last kind.
- **Order of ids.** `$ids` and `$idsByParent` follow creation order also for
  ids that look like numbers (`'10'` before `'2'`), and `rename` keeps the
  instance in its place instead of moving it to the end.
- Ids equal to `Object.prototype` property names (`'constructor'`,
  `'toString'`) were treated as existing instances by `update`, `upsert` and
  the hooks.
- `useChildren` and `useModel` threw when a request switched from a selector
  that returned `null` to plain children.
- `clear` on an empty model no longer marks the store as changed; `$ids` no
  longer updates when only a field of an instance changes.
- A reducer with an optional payload (`(state, by?: number) => ...`) no
  longer requires `payload` in the event params and in the bound event.

### Added

- `modelState(instances, aliases?)` — the value of `$state` for seeding.
- `ModelState` and `ModelLink` types.

## 0.1.2

### Added

- **React**: `useModel(union, { kind, id })` — the same hook for an instance
  of a union. The result is narrowed by `kind`: `state` and `events` belong
  to the model of that kind; `update` and `remove` go to it as well. It is
  `undefined` when there is no such instance. `UnionModelView` is the type
  of the result.

## 0.1.1

### Added

- **React**: `useModel(model, id, related?)` — one hook for one instance:
  `state`, `exists`, the real `id`, bound `events`, `update` and `remove`,
  plus the values requested from relations under your own keys. A relation
  gives the ids of the children; `childrenOf(relation, selector?, isEqual?)`
  gives the children or a value selected from them. The existing hooks stay
  as its building blocks.

## 0.1.0

The first release on the `latest` dist-tag. The code is the same as in
`1.0.0-alpha.3`.

Versioning moves to `0.x`: the API may still change, and a breaking change
bumps the minor version (`0.2.0`), so `^0.1.0` only receives compatible
updates. The `1.0.0-alpha.*` versions are superseded by this one, even
though they sort higher — install `@olovyannikov/effector-models` without a
tag.

## 1.0.0-alpha.3

### Added

- **Aliases in the core.** Every model has `$aliases`, `alias` and `unalias`.
  `update`, `upsert`, `delete`, `rename` and instance events accept an alias
  wherever they accept an id; so do `useInstance`, `useInstanceEvents`,
  `useChildIds`, `useChildren` and `useUnionInstance`.
- **Facts**: `model.deleted` (real ids of the deleted instances followed by
  their aliases) and `model.renamed` (`{ from, to }` with the real `from`).
  They fire only when something was actually deleted or moved.
- Relations see through aliases: a child or a reference that stores an alias
  of its target is cascaded and cleaned up like one that stores the real id.
  `$idsByParent` is always keyed by the real parent id.
- `union.$aliases`; `Child` has a `parent` field.

### Changed

- `upsert` with an alias id extends the aliased instance instead of creating
  a new one. `create` still displaces the alias.
- `rename` to the instance's own id is a no-op. It used to delete the
  instance.
- `ModelLike` also requires `$aliases`, `deleted` and `renamed`.
- `useUnionInstance` returns the real id when the reference holds an alias.

### Deprecated

- `aliases(model)` is a thin wrapper over the model now: `add` is
  `model.alias`, `remove` is `model.unalias`, `resolved(event)` returns the
  event itself. The sid of the alias store did not change, so serialized
  state from alpha.2 hydrates as is.

## 1.0.0-alpha.2

### Added

- **Aliases**: `aliases(model)` — one instance reachable by several ids:
  `$aliases`, `add`, `remove`, and `resolved(event)` to write through an
  alias. Aliases follow `delete`, `clear` and `rename` of the instances.
  `resolveAlias(aliases, id)` is exported for use in `sample`.
- **React**: `useResolvedId(aliases, id)` — the real id for an id that may
  be an alias.

## 1.0.0-alpha.1

### Added

- **Relations** between models. A reference is an ordinary field with an id;
  a relation keeps such fields consistent.
  - `child({ parent, model, key })` — children are deleted together with the
    parent and follow its `rename`; `$idsByParent` index.
  - Trees: a model can be a `child` of itself with a nullable key. Deleting a
    node deletes its whole branch.
  - `ref({ from, field, to })` — a field with one id or a list. Deleted
    targets disappear from references, renamed ones are renamed.
  - `union({ ... })` — several models as one collection addressed by
    `{ kind, id }`, with `create`, `upsert` and `delete` routed to the model
    of the kind. `ref` accepts a union as a target.
- **React hooks**: `useChildIds`, `useChildren` (the children of one parent
  or an aggregate over them) and `useUnionInstance`.

### Changed

- `exports` provide separate type declarations for ESM and CJS consumers.
- `engines.node` is declared: `>=18`.
- Peer ranges are bounded: `effector >=23.4.4 <24`,
  `effector-react >=23.3.0 <24`.

## 1.0.0-alpha.0

Initial release: `model` with immutable instances and synchronous reducers,
`create` / `upsert` / `update` / `delete` / `rename` / `clear`, the `missed`
event, and the React hooks `useInstance`, `useInstanceIds`,
`useInstanceEvents`.
