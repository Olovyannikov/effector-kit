---
name: effector-models
description: Use when writing, reviewing or refactoring code that uses @effector-tools/models — models for Effector (model(() => ...) with its own units per instance, effects that own an instance; collection with child, ref, union, lenses, aliases) and its React hooks (useModel, useCollection, childrenOf, useInstance, useInstanceIds). Covers lists of independent instances created and deleted at runtime (cards, rows, tabs, chats, tree nodes), optimistic creation with server ids, relations between collections, and tests with fork/allSettled.
---

# @effector-tools/models

Models for [Effector](https://effector.dev). A [model](#model) is Effector
units that belong together by meaning, described once by a function and
created at run time: every instance gets its own units and lives under an id.
A [collection](#collection) is an add-on for plain data: immutable values by
id, instance events as pure reducers, relations, lenses and aliases. Only the
public Effector API is used.

Full reference for agents: <https://olovyannikov.github.io/effector-kit/llms-full.txt>

```bash
pnpm add @effector-tools/models effector
pnpm add effector-react react   # for the React hooks
```

Entry points: `@effector-tools/models` (core),
`@effector-tools/models/react` (hooks), and the same hooks from
`@effector-tools/models/solid` and `@effector-tools/models/vue`
(experimental). Requires `effector` 23.4.4+
(23.x), React 18+.

## When to use it

Use a model when the same logic is needed many times and the instances appear
and disappear with data: list items, form rows, tabs, chats, tree nodes.
A single screen-level piece of state is an ordinary store, not a model.

Choose the form by what an instance is. Logic or a process of its own, in
tens or hundreds of instances — a model (`model(() => { ... })`), the default.
Plain data with synchronous rules, lists that may grow large, nested data
from a backend — a collection (`collection({ name, defaults })`).

## Model

A model is Effector units that belong together by meaning. `model` takes a
function that describes one instance: any units and logic inside — stores,
effects, `sample` — and outside only what the function returns. This is the
default form; use it when an instance owns logic or a process: a request, a
timer, an optimistic write with a rollback.

```ts
const Upload = model(({ id, deleted, $active }) => {
  const start = createEvent();
  const $loaded = createStore(0).reset(deleted);
  const uploadFx = createEffect(() => {});

  sample({ clock: start, target: uploadFx });

  return { loaded: $loaded, uploading: uploadFx.pending, start };
});

const upload = Upload.single('upload'); // one instance, plain units
const Uploads = Upload.keyed('uploads'); // instances by id
// or at once: const Uploads = model(({ id }) => { ... }, { name: 'uploads' })

Uploads.create('a');
Uploads.events.start({ id: 'a' }); // a target for `sample`
Uploads.emitted.start; // Event<{ id, payload }>: an event fired inside any instance
Uploads.$instances; // Store<Record<key, { loaded, uploading }>>
```

A process that needs a state and answers from outside — a confirmation, a
wizard, an upload with a pause, a transaction with a rollback — is
`Model.effect(handler)`: every
call brings up its own instance, `run.api` drives it, `run.once(event)` waits
for an event of it, and the instance is gone when the effect ends. After an
`await` call other units through `run.call(() => unit(params))`: a plain call
there has lost the scope. A transaction that shows no state needs no model:
write it with `createAsyncAction` from `effector-action`. The effect returned by
`effect` is an ordinary effect: pass it to `createMutation({ effect })` of
Farfetched or effector-refetch when the operation needs a status, retries or
invalidation. When the
process is an effect of the model itself, call it on an instance that lives
for one call — `createEffect((id: string) => Queries.spawn.loadFx(id))`, with
`Queries` declared at module level. When a run belongs to something — the
order of a restaurant — key it: `Model.effect(handler, { key: params =>
params.restaurant })` (or `spawn.loadFx(id, { key })`), and read it as
`$instances[key]` instead of searching; a taken key fails with `KeyTakenError`.

Rules of a model:

1. **`Model.single(name)` and `Model.keyed(name)` are called at module
   level** or inside another description. The units of an instance are
   created by the library; never call `instance(id)` for an id that is not
   in the model.
2. **The function is pure**: it only creates units. It is called once per
   instance and once more to learn the interface.
3. **Address instances through `events`** (`{ id, payload }` or a list) from
   the static graph; in a component use `useModel(Model, id)` — it is `null`
   for an id that is not in the model. Effect calls through it return nothing;
   for a derived event or a nested model read `Model.instance(id)`.
   **Listen to instances through `emitted`**: `Model.emitted.saved` gets
   `{ id, payload }` on every firing of `saved` in any instance — return what
   the outside must hear as an event (`saved: saveFx.doneData`).
4. **A subscription to an event from outside needs `filter: $active`**:
   the units of an instance are shared between scopes and survive `delete`.
5. **Stop processes on `deleted`**: abort requests, clear timers. The units
   of a deleted instance are destroyed afterwards, unless another scope has
   created the same instance — then `.reset(deleted)` what must not survive.
6. **Read the request before clearing its store.** `$request.reset(deleted)`
   next to a `sample` on `deleted` with `source: $request` leaves nothing to
   abort: derive an event with `sample` first and reset on that event.
7. **Give stores a `sid`** (or use the Effector plugin) when their state has
   to be serialized. Without sids the first change of a hydrated instance
   resets its fields to the defaults; the model warns about it in the console.
8. **Tens and hundreds of instances, not thousands** — about 25–140 KB per
   instance. For large lists keep the data in a [collection](#collection) and the effects at module level, taking the id. Do not
   use this form on a server for an unlimited set of keys: units are never
   freed automatically.

## Collection

For plain data — lists that may grow large, a normalized answer of a
backend — a collection keeps values of one shape by id, without units per
instance. An instance is plain immutable data; an instance event is a pure
reducer.

```ts
import { collection } from '@effector-tools/models';

interface Todo {
  title: string;
  completed: boolean;
}

export const Todos = collection({
  name: 'todos',
  defaults: { title: '', completed: false } as Todo,
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    renamed: (todo, title: string) => ({ ...todo, title }),
  },
});
```

| Unit                           | Payload                         | Behaviour                                                                                             |
| ------------------------------ | ------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `$state`                       | —                               | `{ ids, instances, aliases }`: read-only, has a sid                                                   |
| `seed(instances)`              | —                               | `[store, state]` for `fork({ values: [Todos.seed({ a: {...} })] })`                                   |
| `restore`                      | `CollectionState`               | replaces the whole state without facts: persistence, undo                                             |
| `$instances`                   | —                               | `Record<id, State>`, derived from `$state`                                                            |
| `$ids`                         | —                               | `string[]` in creation order, changed by `move` and `set`; updates only when the set or order changes |
| `create`                       | `{ id, data? }` or an array     | creates with defaults, replaces an existing id                                                        |
| `upsert`                       | `{ id, data? }` or an array     | merges into an existing instance or creates                                                           |
| `set`                          | an array of `{ id, data? }`     | replaces the collection: deletes the missing, creates the new, replaces the rest                      |
| `update`                       | `{ id \| id[], data }`          | `data` is a patch or `(state) => state`; existing instances only                                      |
| `delete`                       | `id` or `id[]`                  |                                                                                                       |
| `rename`                       | `{ from, to }`                  | moves an instance to a new id in one step                                                             |
| `move`                         | `{ id, to \| before \| after }` | moves an instance in the order of the model; a lens has `sortBy(compare)` for a computed order        |
| `clear`                        | —                               | deletes everything; the ids are reported in `deleted`                                                 |
| `events.<name>`                | `{ id \| id[], payload }`       | applies the reducer synchronously                                                                     |
| `created`                      | `string[]`                      | fact: ids of the instances that did not exist before the write                                        |
| `deleted`                      | `string[]`                      | fact: real ids of deleted instances, then their aliases                                               |
| `renamed`                      | `{ from, to }`                  | fact: the instance moved, `from` is the real id                                                       |
| `missed`                       | `{ action, ids }`               | writes addressed to missing instances; nothing is created                                             |
| `applied`                      | `{ action, changes }`           | fact: an instance event or `update` changed instances; `changes` holds `{ id, prev, next }`           |
| `$aliases`, `alias`, `unalias` | see Aliases                     |                                                                                                       |

Writes are synchronous: a `sample` in the same tick already sees the result. Every
write is a reducer of `$state`, so commands launched one after another in the
same tick are applied in order and none is lost.
`$instances` is an ordinary store — derived data is a plain `map` / `combine`.

With `autoCreate: true` an instance is created on the first write: `update`
and instance events addressed to a missing id are applied to `defaults`
instead of going to `missed`.

To react to an instance event with the resulting state, use `applied` — it
fires for every call. A `sample` with `source: Model.$instances` keeps only
the last call of a tick.

Forms are a separate package on this core, `@effector-tools/forms`:
<https://olovyannikov.github.io/effector-kit/guide/forms>.

```ts
export const $counters = Todos.$instances.map(countTodos);

sample({
  clock: allToggled,
  source: Todos.$ids,
  fn: (ids, completed) => ({ id: ids, data: { completed } }),
  target: Todos.update,
});
```

### Rules of a collection

1. **Create collections, relations and every Effector unit at module level.** Never
   inside a component, a hook, an effect handler or a reducer.
2. **Reducers are pure and synchronous.** They return a new instance, or the
   same reference when nothing changed. No side effects, no `Date.now()`, no
   random ids, no reading other stores.
3. **Side effects live outside the collection**: an ordinary effect plus `sample`
   that writes the result back with `update`, `upsert` or `rename`.
4. **`name` is unique per collection.** The sid of the store is built from it
   (`effector-models:<name>`), so `serialize` / `fork({ values })` work without
   a Babel/SWC plugin.
5. **Never mutate an instance or write to `$state` directly.** Write through `create`,
   `upsert`, `update`, `delete`, `rename`, `clear` and `events.<name>`.
6. **Ids are strings and come from the caller.** Generate them outside the
   reducer (a counter store, `crypto.randomUUID()` in an effect, a server id).
7. **A link between collections is a plain field with an id.** Declare `child` or
   `ref` so the library keeps such fields consistent; do not clean them up by
   hand.
8. **React to facts, not commands**: subscribe to `model.deleted` and
   `model.renamed` (real ids, fire only when something really happened), not
   to `model.delete` and `model.rename`.
9. **In React use `useCollection` for one instance** and render lists by ids, so
   every item subscribes to its own instance. Do not read `$instances` with
   `useUnit` in a list item.
10. **Pass stable selectors** (module-level functions) to `useInstance`,
    `useChildren` and `childrenOf`.

## Relations

```ts
import { child, collection, ref, union } from '@effector-tools/models';

// Children store the parent id in `key`; they are deleted with the parent
// and follow its rename. `subtasks.$idsByParent` is the index.
export const subtasks = child({
  parent: Todos,
  children: Subtasks,
  key: 'todoId',
});

// A tree: a model is a child of itself, the key is `string | null`.
// Deleting a node deletes its whole branch.
export const nodes = child({ parent: Nodes, children: Nodes, key: 'parentId' });

// A field with one id (`string | null`) or a list (`string[]`).
// Deleted targets disappear from it, renamed ones are renamed.
ref({ from: Boards, field: 'activeList', to: Lists });

// Several models as one collection addressed by `{ kind, id }`.
// `create`, `upsert`, `delete` are routed to the model of the kind.
export const passengers = union({ adult: Adults, kid: Kids });
ref({ from: Bookings, field: 'passengers', to: passengers });
```

## Lenses

A lens names a selection of instances once. Use it when a selection has a
meaning of its own ("completed", "overdue"); with an id in hand, plain
`update({ id })` is shorter.

```ts
import { collection, lens } from '@effector-tools/models';

const all = lens(Todos);
const completed = all.where(todo => todo.completed);

export const $counters = combine({
  total: all.$count,
  completed: completed.$count,
});

sample({ clock: completedCleared, target: completed.delete });
sample({ clock: allToggled, target: all.field('completed').set });
```

- narrowing: `where((state, id) => boolean)`, `only(ids)`, `first()`, `last()`
- stores: `$ids`, `$items`, `$count`, `field(key).$values`
- events: `update`, `delete`, `events.<name>`, `field(key).set`, `field(key).over`
- the selection is computed at the moment of the write — no `source` needed
- declare lenses at module level
- a predicate that needs another store takes it as a source:
  `lens(Todos).where($filter, (todo, filter) => ...)`; the source may be an
  object of stores. Writes through such a lens behave like a `sample` with
  `source`

## Aliases

One instance reachable by several ids. Everything that takes an id takes an
alias: `update`, `upsert`, `delete`, `rename`, instance events and all hooks.
`create` does not — an instance created with the id of an alias displaces the
alias.

```ts
Chats.alias({ alias: 'route-id', id: 'server-id' });
Chats.events.renamed({ id: 'route-id', payload: 'New title' });
Chats.unalias('route-id'); // the instance stays
```

Use `rename` when an instance simply moves to a new id; add an alias when
both ids must keep working. Keep real ids in data when you can:
`resolveAlias(aliases, id)` in a `sample`, `useResolvedId(model, id)` in React.

### Optimistic creation with a server id

```ts
sample({
  clock: draftRequested,
  fn: id => ({ id, data: { title: 'New note' } }),
  target: Notes.create,
});
sample({
  clock: draftRequested,
  fn: draftId => ({ draftId }),
  target: saveNoteFx,
});

// The instance moves to the server id together with what was typed meanwhile.
sample({
  clock: saveNoteFx.doneData,
  fn: ({ draftId, id }) => ({ from: draftId, to: id }),
  target: Notes.rename,
});

// The draft id stays valid for everything that still holds it.
sample({
  clock: Notes.renamed,
  fn: ({ from, to }) => ({ alias: from, id: to }),
  target: Notes.alias,
});
```

## React

One instance of a model is `useModel(Model, id)`: the values of its stores and
its events under their names, `null` for an id that is not in the model.

```tsx
const note = useModel(Notes, id);

if (!note) return null;

note.title; // a value
note.renamed('Groceries'); // goes to this instance
```

The hooks below are for collections.

```tsx
import {
  childrenOf,
  useInstanceIds,
  useCollection,
} from '@effector-tools/models/react';

function TodoItem({ id }: { id: string }) {
  const todo = useCollection(Todos, id, {
    subtaskIds: subtasks, // ids of the children
    done: childrenOf(subtasks, countCompleted), // a value selected from them
  });

  if (!todo.state) return null;

  return (
    <li>
      <input
        type="checkbox"
        checked={todo.state.completed}
        onChange={() => todo.events.toggled()}
      />
      {todo.state.title} ({todo.done}/{todo.subtaskIds.length})
      <button onClick={() => todo.remove()}>×</button>
    </li>
  );
}

function TodoList() {
  return useInstanceIds(Todos).map(id => <TodoItem key={id} id={id} />);
}

function countCompleted(items: Subtask[]): number {
  return items.filter(item => item.completed).length;
}
```

`useCollection(collection, id, related?)` returns `state`, `exists`, the real `id`,
`events`, `update(data)`, `remove()` and your keys from `related`. The keys
`id`, `exists`, `state`, `events`, `update`, `remove` are reserved, and the
set of keys must not change between renders.

`useCollection(union, { kind, id })` returns the same narrowed by `kind`, or
`undefined` when there is no such instance.

Lower-level hooks, for a component that needs one thing only:

| Hook                                                   | Returns                                        |
| ------------------------------------------------------ | ---------------------------------------------- |
| `useInstance(model, id, selector?, isEqual?)`          | the instance or a selected value               |
| `useInstanceIds(model)`                                | ids; rerenders when their set or order changes |
| `useChildIds(relation, parentId)`                      | ids of the children of one parent              |
| `useChildren(relation, parentId, selector?, isEqual?)` | the children or a value selected from them     |
| `useUnionInstance(union, ref)`                         | `{ kind, id, state }` or `undefined`           |
| `useReferrerIds(ref, targetId)`                        | who refers to a target of a `ref`              |
| `useComputed(computed, id)`                            | the value of a `computed` for one instance     |
| `useResolvedId(model, id)`                             | the real id for an id that may be an alias     |

Model-level commands that are not tied to one instance (`Todos.create`, your
own events) are bound with `useUnit` as usual.

## Tests and SSR

```ts
import { allSettled, fork, serialize } from 'effector';
import { collection } from '@effector-tools/models';

test('subtasks are deleted with their todo', async () => {
  const scope = fork();

  await allSettled(Todos.create, { scope, params: { id: 'a' } });
  await allSettled(Subtasks.create, {
    scope,
    params: { id: 'a1', data: { todoId: 'a' } },
  });
  await allSettled(Todos.delete, { scope, params: 'a' });

  expect(scope.getState(Subtasks.$instances)).toEqual({});
});

// Seed and hydrate like any store.
const scope = fork({
  values: [Todos.seed({ a: { title: 'A', completed: true } })],
});
const values = serialize(scope);
// { 'effector-models:todos': { ids, instances, aliases } }
```

Mock effects with `fork({ handlers: [[saveNoteFx, handler]] })`. In React
tests wrap the tree in `<Provider value={scope}>`.

## Common mistakes

| Mistake                                                                                                             | Do instead                                                                              |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `model(...)` or `child(...)` inside a component or a factory called on render                                       | declare at module level                                                                 |
| a fetch, a timer or `Math.random()` inside a reducer                                                                | an effect plus `sample` into `update`                                                   |
| a `sample` with `source: Todos.$instances` that filters ids to delete or update them                                | `lens(Todos).where(...)` and its `delete` / `update`                                    |
| `sample({ clock: Todos.delete, ... })` to react to a deletion                                                       | `clock: Todos.deleted`                                                                  |
| removing ids of deleted instances from another model by hand                                                        | `ref({ from, field, to })`                                                              |
| scanning `$instances` of another model to find who refers to an instance                                            | `ref(...).$idsByTarget` or `useReferrerIds(ref, id)`                                    |
| `flatMap` over a nested answer of a backend and a `sample` per model to store it                                    | `normalize(Model, { id, nested: { key: { relation, id } } })` and its `set`             |
| a counter store and a `sample` to make ids for new instances                                                        | `collection({ createId: index => `todo-${index}` })` and `Model.add(data)`              |
| reading `created` to learn the ids your own `add` gave                                                              | `attach({ effect: Model.addFx })`: its `doneData` is the ids of its own calls           |
| scanning `$instances` of a model effect for the run of one restaurant                                               | `Model.effect(handler, { key })` and `$instances[key]`                                  |
| `combine(Model.$instances, $id, ...)` to read one instance, and a `sample` with `{ id: $id }` to send it events     | `Model.at($id)`: `$state` and `events` without an id                                    |
| an instance event followed by a `delete` of what became empty                                                       | return `null` from the reducer: the instance is deleted                                 |
| a `combine` over the whole model to derive something for every instance, and a second subscription in the component | `computed(Model, source?, fn)` and `useCollection(Model, id, { value: computedValue })` |
| `typeof Todos.defaults` or a separately declared interface for the state                                            | `StateOf<typeof Todos>`                                                                 |
| deleting children in a `sample` on the parent's delete                                                              | `child({ parent, children, key })`                                                      |
| `useUnit(Todos.$instances)` in every list item                                                                      | `useCollection(Todos, id)`                                                              |
| an inline arrow as a selector on every render                                                                       | a module-level function                                                                 |
| `update` to create an instance                                                                                      | `create` or `upsert`; `update` only reports `missed`                                    |
| `clear` and `create` to load a fresh list from a server                                                             | `set`: only what is gone is deleted, references survive                                 |
| `create` to patch an existing instance                                                                              | `update` or `upsert`; `create` replaces it with defaults                                |
| deleting and creating to change an id                                                                               | `rename`, plus `alias` if the old id is still held somewhere                            |
| two models with the same `name`                                                                                     | unique names: the sid is built from the name                                            |
| a collection plus a pile of `sample` and effects for a process of one instance                                      | `model(() => { ... })`: the process lives inside the description                        |
| `model(() => { ... })` for a list of thousands of rows                                                              | a collection: units per instance cost 25–140 KB each                                    |
| `sample({ clock: outsideEvent, target })` inside a description                                                      | add `filter: $active`, or call instances through `api`                                  |
