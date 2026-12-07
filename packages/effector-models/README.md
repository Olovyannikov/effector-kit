# @effector-tools/models

Models for [Effector](https://effector.dev): units that belong together by meaning, described once by a function and created at run time — every instance gets its own units and lives under an id. For plain data there are collections: immutable values by id, instance events as pure reducers, relations and lenses.

Fork of [`@effector-kit/models`](https://github.com/movpushmov/effector-kit) by movpushmov, redesigned around one goal: **behave like ordinary Effector units**.

|                                                     | `@effector-kit/models` 0.4                                             | this package                                                                      |
| --------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Write through instance event                        | async effect, lands after `sample` of the same tick                    | synchronous, visible in the same tick                                             |
| Instance data                                       | mutated in place, `$instances` keeps its reference                     | immutable; untouched instances keep their reference                               |
| `map` / `combine` / `useStoreMap` over `$instances` | miss writes                                                            | just work                                                                         |
| Runtime                                             | global context, writes into `scope.reg`                                | public Effector API only                                                          |
| `fork({ values })` / `serialize`                    | `$instances` read-only in types, instance stores `serialize: 'ignore'` | one `$state` store with sid `effector-models:<name>`                              |
| Contract defaults on `create`                       | not applied                                                            | applied                                                                           |
| `create` over existing id                           | silently replaces                                                      | `create` replaces, `upsert` merges                                                |
| Write to missing instance                           | silent `Promise.reject`                                                | ignored and reported via `missed`                                                 |
| React `useModel(lens)`                              | re-renders on any instance change, new object every render             | `useInstance` subscribes to its own instance, stable reference, optional selector |

`fn` with a graph inside an instance is a [model](#model). For plain data, `child`, `ref` and `union` are available as [relations](#relations) between collections, and aliases are built into a collection: see [aliases](#aliases--one-instance-several-ids). In a collection side effects stay outside, as usual in Effector.

Documentation, a step-by-step tutorial and live examples: <https://olovyannikov.github.io/effector-kit/guide/models> (also in Russian).

## Install

```sh
pnpm add @effector-tools/models effector
# React bindings
pnpm add effector-react react
# Solid bindings
pnpm add effector-solid solid-js
# Vue bindings
pnpm add effector-vue vue
```

Up to 0.2.4 the package was published as `@olovyannikov/effector-models`; the API is the same, only the name changed.

## Model

A model is Effector units that belong together by meaning. `model` takes a
function that describes one instance: any units and logic inside, and outside
only what the function returns.

```ts
import { model } from '@effector-tools/models';

const Submission = model(({ deleted }) => {
  const submit = createEvent<string>();
  const $submitted = createStore(false);
  const submitFx = createEffect((by: string) => {});

  sample({ clock: submit, target: submitFx });
  $submitted.on(submitFx.done, () => true).reset(deleted);

  return { $submitted, $pending: submitFx.pending, submit };
});

const submission = Submission.single('submission'); // one instance
const Submissions = Submission.keyed('submissions'); // instances by id

Submissions.create(['a', 'b']);
Submissions.events.submit({ id: 'a', payload: 'me' }); // from the static graph
Submissions.instance('a').$pending; // the units of one instance
Submissions.$instances; // the states of all the instances by key
```

`Submissions.effect(handler)` makes an effect that owns an instance while it
runs, and `spawn` creates one for a single call: temporary state, nested
transactions, a rollback. Every instance gets its own units, so a model fits
tens and hundreds of instances, not thousands: for large lists keep the data
in a [collection](#collection). Effects, nesting, the context (`id`,
`deleted`, `$active`) and the limits are described in the
[guide](https://olovyannikov.github.io/effector-kit/guide/models#setup).

## Collection

For plain data — thousands of rows, a normalized answer of a backend — a
collection keeps values of one shape by id, without units per instance.
Instance events are pure reducers.

```ts
import { collection } from '@effector-tools/models';

interface Document {
  documentId: string | null;
  pending: Patch | null;
  failed: boolean;
}

const defaults: Document = { documentId: null, pending: null, failed: false };

export const DocumentModel = collection({
  name: 'document', // unique: sid of the state is `effector-models:document`
  defaults,
  events: {
    patched: (doc, patch: Patch) => ({
      ...doc,
      pending: merge(doc.pending, patch),
      failed: false,
    }),
    sent: doc => ({ ...doc, pending: null }),
  },
});
```

A reducer returning the same object means "nothing changed": no store update, no re-render.

### Collection API

| Unit              | Payload                                            | Behaviour                                                                                     |
| ----------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `$state`          | —                                                  | `{ ids, instances, aliases }`: read-only, has a sid                                           |
| `seed(instances)` | —                                                  | `[store, state]` for `fork({ values: [Todos.seed({ a: {...} })] })`                           |
| `restore`         | `CollectionState`                                  | replaces the whole state without facts: persistence, undo                                     |
| `$instances`      | —                                                  | `Record<id, State>`, derived from `$state`                                                    |
| `$ids`            | —                                                  | `string[]` in creation order; updates only when the set or the order changes                  |
| `create`          | `{ id, data? }` or array                           | creates with defaults; replaces existing id                                                   |
| `add`             | `data` or array                                    | creates with an id the model gives itself (`createId`); ids are never reused                  |
| `upsert`          | `{ id, data? }` or array                           | merges into existing or creates with defaults                                                 |
| `set`             | array of `{ id, data? }`                           | replaces the collection: deletes the missing, creates the new, replaces the rest              |
| `update`          | `{ id, data: Partial<State> \| (state) => State }` | existing only                                                                                 |
| `delete`          | `id` or `id[]`                                     |                                                                                               |
| `rename`          | `{ from, to }`                                     | moves instance in one step (e.g. draft → created document)                                    |
| `move`            | `{ id, to }`, `{ id, before }` or `{ id, after }`  | moves an instance in the order of the model                                                   |
| `clear`           | —                                                  | deletes everything; the ids are reported in `deleted`                                         |
| `events.<name>`   | `{ id \| id[], payload }`                          | applies reducer synchronously                                                                 |
| `missed`          | `{ action, ids }`                                  | writes addressed to instances that do not exist                                               |
| `applied`         | `{ action, changes }`                              | fact: an instance event or `update` changed instances; `changes` holds `{ id, prev, next }`   |
| `created`         | `string[]`                                         | fact: ids of the instances that did not exist before the write                                |
| `deleted`         | `string[]`                                         | fact: real ids of deleted instances, then their aliases                                       |
| `renamed`         | `{ from, to }`                                     | fact: the instance moved, `from` is the real id                                               |
| `$aliases`        | —                                                  | `Record<alias, id>`, derived from `$state`; see [aliases](#aliases--one-instance-several-ids) |
| `alias`           | `{ alias, id }` or an array                        | adds aliases to existing instances                                                            |
| `unalias`         | `alias` or `alias[]`                               | removes aliases, instances stay; the aliases go to `deleted`                                  |

With `autoCreate: true` an instance is created on the first write: `update` and instance events addressed to a missing id are applied to `defaults` instead of going to `missed`. It suits a model with one instance, or one whose instances appear by themselves.

```ts
sample({
  clock: saved,
  fn: patch => ({ id: documentId, payload: patch }),
  target: DocumentModel.events.patched,
});

// same tick: this sample already sees the patched instance
sample({
  clock: saved,
  source: DocumentModel.$instances,
  fn: instances => instances[documentId]?.pending,
  target: $pending,
});
```

Tests seed a model like any store: `fork({ values: [DocumentModel.seed({ a: { ... } })] })`.

## Relations

Relations connect collections without changing what an instance is: a reference is an ordinary field with an id, and a relation only keeps those fields consistent.

A relation reacts to data as it was at the moment of the fact. If one `sample` deletes a list and creates it again with new cards — reloading data from a server, for example — the cascade removes the old cards and leaves the new ones, although it runs after both commands. The same holds for references: a reference written after its target was deleted points to the new instance with that id and is kept.

One case is approximate: a list of references rewritten after the fact is kept as a whole, also when the new list still contains the deleted id.

### `child` — owned instances

Children store the id of their parent in a field and are deleted together with it.

```ts
import { child, collection, model } from '@effector-tools/models';

const Todos = collection({ name: 'todos', defaults: { title: '' } });
const Subtasks = collection({
  name: 'subtasks',
  defaults: { todoId: '', title: '', done: false },
  events: {
    toggled: subtask => ({ ...subtask, done: !subtask.done }),
  },
});

const subtasks = child({ parent: Todos, children: Subtasks, key: 'todoId' });

subtasks.$idsByParent; // Store<Record<todoId, subtaskId[]>>, in creation order
```

- `parent.delete` / `parent.clear` delete the children
- `parent.rename` moves the children to the new parent id
- children are created like any other instance: `Subtasks.create({ id, data: { todoId } })`

A model can be a child of itself — that is a tree of any depth. The key is
`null` for a root, and deleting a node deletes its whole branch:

```ts
const Nodes = collection({
  name: 'nodes',
  defaults: { parentId: null as string | null, title: '' },
});

const nodes = child({ parent: Nodes, children: Nodes, key: 'parentId' });
```

### `ref` — tracked instances

A field that points to instances living in another model: one id (`string | null`) or a list (`string[]`).

```ts
import { collection, ref } from '@effector-tools/models';

const Dashboards = collection({
  name: 'dashboards',
  defaults: { selected: [] as string[], pinned: null as string | null },
});

ref({ from: Dashboards, field: 'selected', to: Counters });
ref({ from: Dashboards, field: 'pinned', to: Counters });
```

- a deleted instance disappears from lists, a single reference becomes `null`
- a renamed instance is renamed in references
- instances that did not reference it keep their object reference

### `union` — several collections as one

An instance is addressed by `{ kind, id }`.

```ts
import { collection, ref, union } from '@effector-tools/models';

const passengers = union({ adult: Adults, kid: Kids });

passengers.$instances; // Store<{ adult: Record<id, Adult>; kid: Record<id, Kid> }>
passengers.create({ kind: 'adult', id: 'p2', data: { name: 'Ann' } }); // routed to Adults.create
passengers.delete({ kind: 'kid', id: 'p1' }); // routed to Kids.delete

type Passenger = { kind: 'adult'; id: string } | { kind: 'kid'; id: string };

const Bookings = collection({
  name: 'bookings',
  defaults: { passengers: [] as Passenger[] },
});

// References to a union are kept consistent the same way.
ref({ from: Bookings, field: 'passengers', to: passengers });
```

### Lenses — selections of instances

A lens describes which instances are meant, without listing them. Its stores and events are properties, created on first access.

```ts
import { collection, lens } from '@effector-tools/models';

const all = lens(Todos);
const completed = all.where(todo => todo.completed);

completed.$ids; // Store<string[]>
completed.$count; // Store<number>

sample({ clock: completedCleared, target: completed.delete });
sample({ clock: allToggled, target: all.field('completed').set });
```

- narrowing: `where(predicate)`, `only(ids)`, `first()`, `last()`
- reading: `$ids`, `$items`, `$count`; they update only when the selection really changes
- writing: `update`, `delete`, `events.<name>` — the selection is computed at the moment of the write
- `field(key)` — `$values`, `set`, `over` for one field of the selected instances

See the [tutorial](https://olovyannikov.github.io/effector-kit/guide/lenses).

### Aliases — one instance, several ids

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
const chat = useCollection(Chats, routeId);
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
- `unalias` reports the removed aliases in `deleted`: a reference that
  stores the alias is cleared, and children that store it are deleted, as
  for a deleted id. Keep real ids in data when you can;
  `useResolvedId(model, id)` and `resolveAlias(aliases, id)` give the real id

To react to changes, subscribe to the facts instead of the commands:
`model.deleted` carries the real ids of deleted instances followed by their
aliases, `model.renamed` carries `{ from, to }` with the real `from`.

Use `rename` when an instance simply moves to a new id, and aliases when
both ids must keep working.

### `normalize` — a nested answer into collections

A backend often answers with children inside their parents. `normalize` puts
such a document into the collections along the `child` relations, with one
event:

```ts
import { normalize } from '@effector-tools/models';

const menu = normalize(Restaurants, {
  id: (restaurant: RestaurantDto) => restaurant.name,
  nested: {
    dishes: {
      relation: dishes,
      id: (dish, { parentId }) => `${parentId}/${dish.name}`,
    },
  },
});

sample({ clock: loadRestaurantsFx.doneData, target: menu.set }); // or menu.upsert
```

## React

`useModel(Notes, id)` gives one instance of a model: the values of the stores
of its interface and its events and effects under the same names, `null` for
an id that is not in the model. The component is subscribed to its own
instance only. For a narrower subscription bind the units of
`Notes.instance(id)` with `useUnit`. The hooks below are for collections.

`useCollection` gathers everything a component needs about one instance:

```tsx
import {
  childrenOf,
  useInstanceIds,
  useCollection,
} from '@effector-tools/models/react';

function TodoItem({ id }: { id: string }) {
  // One hook for one instance: state, events, writes and its children.
  const todo = useCollection(Todos, id, {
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

| Field                    | Value                                                                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`                  | the instance or `undefined`                                                                                                                          |
| `exists`                 | whether the instance exists                                                                                                                          |
| `id`                     | the real id, also when an alias was passed                                                                                                           |
| `events.<name>(payload)` | instance events bound to the id and the scope                                                                                                        |
| `update(data)`           | a patch or a function, as in `model.update`                                                                                                          |
| `remove()`               | deletes the instance                                                                                                                                 |
| your keys                | a relation gives the ids of the children, `childrenOf(relation)` the children, `childrenOf(relation, selector, isEqual?)` a value selected from them |

The component rerenders when the instance changes or when a requested value
changes — an aggregate only when its result does. The actions keep their
references while the id is the same. Keep the set of keys constant between
renders, and pass a stable selector to `childrenOf` to avoid re-subscribing.

A [union](#relations) takes a reference instead of an id. The result is narrowed
by `kind` — the state and the events are those of the model of that kind —
and is `undefined` when there is no such instance:

```tsx
const passenger = useCollection(passengers, { kind: 'kid', id });

if (passenger?.kind === 'kid') {
  passenger.state.age;
  passenger.events.aged(7);
  passenger.remove();
}
```

The hooks below are the parts `useCollection` is made of. Use them when a
component needs one thing only — for example `useInstance` with a selector to
subscribe to a single field.

```tsx
import { useInstance, useInstanceIds } from '@effector-tools/models/react';

const Slide = ({ id }: { id: string }) => {
  const title = useInstance(SlideModel, id, slide => slide?.title);
  // re-renders only when this slide's title changes
};

const Slides = () =>
  useInstanceIds(SlideModel).map(id => <Slide key={id} id={id} />);
```

- `useInstance(model, id)` — instance or `undefined`, `id` may be an alias; `useInstance(model, id, selector, isEqual?)` — selected value. Pass a stable selector to avoid re-subscribing.
- `useInstanceIds(model)` — re-renders only when the set or order of ids changes.
- `useChildIds(relation, parentId)` — ids of the children of one parent; re-renders only when their set or order changes.
- `useChildren(relation, parentId)` — the children themselves; `useChildren(relation, parentId, selector, isEqual?)` — an aggregate over them (a total, a counter) that re-renders only when the selected value changes.
- `useComputed(computed, id)` — the value of one instance of `computed(Model, source?, fn)`: something derived for every instance, such as a price joined from another model. `useCollection(Model, id, { value: computedValue })` gives it together with the instance.
- `useReferrerIds(ref, targetId)` — ids of the instances that refer to a target of a `ref`; the relation itself has `$idsByTarget`.
- `useResolvedId(model, id)` — the real id for an id that may be an alias. The other hooks resolve aliases themselves; use it when the real id is needed as data, for example as a `key`.
- `useUnionInstance(union, { kind, id })` — `{ kind, id, state }` or `undefined`; `kind` narrows the type of `state`.

## Solid

> **Experimental.** These bindings are covered by tests, but no example
> application uses them yet. Their API may change in a minor version.

The same hooks for Solid, from `@effector-tools/models/solid`. They work
with the scope from `Provider` of `effector-solid`.

```tsx
import { For, Show } from 'solid-js';
import {
  childrenOf,
  useInstanceIds,
  useCollection,
} from '@effector-tools/models/solid';

function TodoItem(props: { id: string }) {
  const todo = useCollection(Todos, () => props.id, {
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
- `useCollection(collection, id, related?)` returns an object whose properties are
  read like `props`: `todo.state`, `todo.done`. Each one is tracked
  separately; destructuring breaks the tracking.
- The other hooks — and `useCollection(union, ref)` — return an accessor:
  `useInstance(Todos, id)()`.
- The actions read the id at the moment of the call, so they always go to
  the current instance.

`effector-solid` 0.23 works with Solid 1.x only, and so do these bindings.

## Vue

> **Experimental.** These bindings are covered by tests, but no example
> application uses them yet. Their API may change in a minor version.

The same hooks for Vue 3, from `@effector-tools/models/vue`. They work with
the scope given to `EffectorScopePlugin` of `effector-vue/composition`.

```vue
<script setup lang="ts">
import { childrenOf, useCollection } from '@effector-tools/models/vue';

const props = defineProps<{ id: string }>();
const todo = useCollection(Todos, () => props.id, {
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
- `useCollection(collection, id, related?)` returns a plain object whose properties
  are read like `props` — in a template and in `computed`: `todo.state`,
  `todo.done`. Each one is tracked separately; destructuring breaks the
  tracking. The object is not a `reactive`: the state stays the object the
  store holds.
- The other hooks — and `useCollection(union, ref)` — return a `ComputedRef`.
- The actions read the id at the moment of the call.

## AI agents

An [agent skill](https://github.com/Olovyannikov/effector-kit/tree/main/skills/effector-models) and [`llms-full.txt`](https://olovyannikov.github.io/effector-kit/llms-full.txt) teach coding agents the rules of the library. See [Working with AI agents](https://olovyannikov.github.io/effector-kit/guide/agents).

## Releasing

Bump `version` in `package.json`, describe the changes in `CHANGELOG.md` and merge into `main`. The `package` workflow checks the package, installs the packed tarball into an empty project and publishes the version if it is not on npm yet: a prerelease gets the dist-tag `next`, a stable version gets `latest`.

While the package is on `0.x`, a breaking change bumps the minor version and everything else bumps the patch.

## License

MIT. Original work © movpushmov.
