# Collections

A [model](./models) gives every instance its own units. That is the default,
and its price is memory: [measured per instance](./models#limits). A **collection** is an
add-on for the case where the instances are plain data — thousands of rows, a
normalized answer of a backend: values of one shape addressed by id, without
units per instance, with reducers, relations and lenses over them. The whole
collection is one store with a sid, `$state`.

## When you need a collection {#when}

| The task | What to use |
| --- | --- |
| An item with its own process — requests, timers, a state machine; tens and hundreds of items | a [model](./models#setup) |
| Plain data per item, up to thousands of items | a collection |
| Nested data from a backend: restaurants with menus, todos with subtasks | a collection with [`normalize`](./api#normalize) and [relations](#relations) |
| Synchronous logic of an instance: toggling, renaming, a derived field | [instance events](#collection) — pure reducers |
| A unit of logic whose number is known when modules load | a factory: a plain function or [`@withease/factories`](https://withease.effector.dev/factories/) |

Both forms live side by side: in the [food order](./examples#food-order)
example the menu is a collection, and an order is a model.

### A collection instead of a factory {#vs-factory}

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
addressed by id. The state is a field, and the effects take the id:

```ts
const Items = collection({ name: 'items', defaults: { submitted: false } });

sample({ clock: submit, target: submitFx });
sample({ clock: reset, target: unsubmitFx });
sample({
  clock: submitFx.done,
  fn: ({ params: id }) => ({ id, data: { submitted: true } }),
  target: Items.update,
});
sample({
  clock: unsubmitFx.done,
  fn: ({ params: id }) => ({ id, data: { submitted: false } }),
  target: Items.update,
});
```

What is lost compared with a factory:

- the logic of an instance is not one closed piece: reducers are in the
  collection, `sample` and effects are next to it, at module level
- nesting is nesting of data ([`child`](#child)), not of logic: when the
  top level becomes a collection, the logic of every level below it is
  written at module level too
- an instance cannot own a process — a timer, a subscription, a state
  machine with effects; see [How it works](./design#where-it-does-not-fit)

If the logic of an item is mostly such a graph, describe it as a
[model](./models#setup): every instance then gets its own units.

## Collection {#collection}

```ts
import { collection } from '@effector-tools/models';

interface Todo {
  title: string;
  completed: boolean;
}

export const Todos = collection({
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
const Lines = collection({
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

Lines.add({ title: 'Tea' }); // the collection gives the id itself
```

When the ids are needed right away — to reference the new instances from
another collection — use `addFx`: it does the same and returns the ids. A copy
made with `attach` hears only its own calls, so nothing else that creates
lines gets mixed in:

```ts
const addLinesFx = attach({ effect: Lines.addFx });

sample({ clock: linesRequested, target: addLinesFx });
sample({ clock: addLinesFx.doneData, target: orderLinesAttached });
```

| Unit            | Payload                          | Behaviour                                   |
| --------------- | -------------------------------- | ------------------------------------------- |
| `$state` | — | `{ ids, instances, aliases }`: read-only, has a sid |
| `seed(instances)` | — | `[store, state]` for `fork({ values: [Todos.seed({ a: {...} })] })` |
| `restore` | `CollectionState` | replaces the whole state without facts: persistence, undo |
| `$instances` | — | `Record<id, State>`, derived from `$state` |
| `$ids` | — | `string[]` in the order of the collection; updates only when the set or the order changes |
| `create`        | `{ id, data? }` or an array      | creates with defaults, replaces an existing id |
| `upsert`        | `{ id, data? }` or an array      | merges into an existing instance or creates |
| `set` | an array of `{ id, data? }` | replaces the collection: deletes the missing, creates the new, replaces the rest |
| `update`        | `{ id, data }`                   | existing instances only                     |
| `delete`        | `id` or `id[]`                   |                                             |
| `rename`        | `{ from, to }`                   | moves an instance to a new id in one step   |
| `move` | `{ id, to }`, `{ id, before }` or `{ id, after }` | moves an instance in the order of the collection |
| `clear` | — | deletes everything; the ids are reported in `deleted` |
| `events.<name>` | `{ id, payload }`                | applies the reducer synchronously           |
| `missed`        | `{ action, ids }`                | writes addressed to missing instances       |
| `applied` | `{ action, changes }` | fact: an instance event or `update` changed instances; `changes` holds `{ id, prev, next }` |
| `created` | `string[]` | fact: ids of the instances that did not exist before the write |
| `deleted` | `string[]` | fact: real ids of deleted instances, then their aliases |
| `renamed` | `{ from, to }` | fact: the instance moved, `from` is the real id |
| `$aliases` | — | `Record<alias, id>`; see [aliases](#aliases) |
| `alias` | `{ alias, id }` or an array | adds aliases to existing instances |
| `unalias` | `alias` or `alias[]` | removes aliases, instances stay; the aliases go to `deleted` |

Writes are synchronous: a `sample` in the same tick already sees the result. Every
write is a reducer of `$state`, so commands launched one after another in the
same tick are applied in the order Effector delivers them and none is lost.

With `autoCreate: true` an instance is created on the first write: `update`
and instance events addressed to a missing id are applied to `defaults`
instead of going to `missed`. It suits a collection with one instance, or one whose
instances appear by themselves.

To put fresh data from a server into a collection, use `set`. It compares the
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
the collection, sort a [lens](#lenses):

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

### Select one collection row {#at}

Use [`collection.at(id)`](./api#collection) to follow a string id or a store. A binding exposes `$state` and `events`. The store resolves aliases and returns `null` when the row is missing. A null selection skips the command.

```ts
import { createStore } from 'effector'

const $selected = createStore<string | null>('a')
const todo = Todos.at($selected)
Todos.create({ id: 'a', data: { title: 'Draft' } })
todo.events.renamed('Final')
const $todo = todo.$state
```

For a dynamic model use [`Notes.instances.at(id)`](./models#setup-at).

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
import { child, collection } from '@effector-tools/models';

export const Subtasks = collection({
  name: 'subtasks',
  defaults: { todoId: '', title: '', completed: false },
  events: {
    toggled: subtask => ({ ...subtask, completed: !subtask.completed }),
  },
});

export const subtasks = child({
  parent: Todos,
  children: Subtasks,
  key: 'todoId',
});

subtasks.$idsByParent; // Store<Record<todoId, subtaskId[]>>
```

- `parent.delete` and `parent.clear` delete the children
- `parent.rename` moves the children to the new parent id

A collection can be a child of itself — that is a tree of any depth. The key is
`null` for a root, and deleting a node deletes its whole branch:

```ts
const Nodes = collection({
  name: 'nodes',
  defaults: { parentId: null as string | null, title: '' },
});

const nodes = child({ parent: Nodes, children: Nodes, key: 'parentId' });
```

### ref

A field that points to instances of another collection: one id
(`string | null`) or a list (`string[]`).

```ts
import { collection, ref } from '@effector-tools/models';

const Dashboards = collection({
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

Several collections under one interface. An instance is addressed by
`{ kind, id }`.

```ts
import { collection, ref, union } from '@effector-tools/models';

const passengers = union({ adult: Adults, kid: Kids });

passengers.$instances; // Store<{ adult: Record<id, Adult>; kid: Record<id, Kid> }>
passengers.create({ kind: 'adult', id: 'p2', data: { name: 'Ann' } }); // routed to Adults.create
passengers.delete({ kind: 'kid', id: 'p1' });

type Passenger = { kind: 'adult'; id: string } | { kind: 'kid'; id: string };

const Bookings = collection({
  name: 'bookings',
  defaults: { passengers: [] as Passenger[] },
});

ref({ from: Bookings, field: 'passengers', to: passengers });
```

## Lenses

A lens describes a selection of instances; its stores and events are taken
from it. The [tutorial](./lenses) explains when lenses are worth using.

```ts
import { collection, lens } from '@effector-tools/models';

const completed = lens(Todos).where(todo => todo.completed);

sample({ clock: completedCleared, target: completed.delete });
sample({ clock: allToggled, target: lens(Todos).field('completed').set });
```

| Step | Selects |
| --- | --- |
| `lens(Todos)` | all instances, in the order of the collection |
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
the collection. Stores and events are created on first access, so declare lenses
at module level. A lens with a source reads it the way a `sample` with
`source` does.

## Computed values

Something that is derived for every instance — a price that depends on
another collection, the errors of a row, counters over a branch — is a computed
value. It is one declaration, and a component gets it together with the
instance:

```ts
import { collection, computed } from '@effector-tools/models';

// The price of an order line lives in the menu: the source is another collection.
const rows = computed(OrderLines, Dishes.$instances, (line, menu) => ({
  total: (menu[line.dish]?.price ?? 0) * line.amount,
}));
```

```tsx
const line = useCollection(OrderLines, id, { row: rows });

line.row?.total;
```

Only the instances that changed are computed again, and a result with the
same fields keeps its reference. The last argument of the function, `get`,
reads the value of another instance — this is how a value over a branch of
a tree is written. See the [API reference](./api#computed).

## Aliases

One instance reachable by several ids — a route id next to the server id.
The instance is still stored once; aliases live in the collection, in `$aliases`,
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
  `useResolvedId(collection, id)` and `resolveAlias(aliases, id)` give the real id

To react to changes, subscribe to the facts instead of the commands:
`Chats.deleted` carries the real ids of deleted instances followed by their
aliases, `Chats.renamed` carries `{ from, to }` with the real `from`.

Use `rename` when an instance simply moves to a new id, and aliases when
both ids must keep working.

## React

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

| Field | Value |
| --- | --- |
| `state` | the instance or `undefined` |
| `exists` | whether the instance exists |
| `id` | the real id, also when an alias was passed |
| `events.<name>(payload)` | instance events bound to the id and the scope |
| `update(data)` | a patch or a function, as in `collection.update` |
| `remove()` | deletes the instance |
| your keys | a relation gives the ids of the children, `childrenOf(relation)` the children, `childrenOf(relation, selector, isEqual?)` a value selected from them |

The component rerenders when the instance changes or when a requested value
changes — an aggregate only when its result does. The actions keep their
references while the id is the same. Keep the set of keys constant between
renders, and pass a stable selector to `childrenOf` to avoid re-subscribing.

A [union](#union) takes a reference instead of an id. The result is narrowed
by `kind` — the state and the events are those of the collection of that kind —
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

| Hook                                  | Returns                                             |
| ------------------------------------- | --------------------------------------------------- |
| `useInstance(Todos, id)`              | the instance or `undefined`                         |
| `useInstance(Todos, id, selector)`    | a selected value; rerenders only when it changes    |
| `useInstanceIds(Todos)`               | ids; rerenders when their set or order changes      |
| `useChildIds(relation, parentId)`     | ids of the children of one parent                   |
| `useChildren(relation, parentId, selector?)` | the children or an aggregate over them |
| `useUnionInstance(union, ref)`        | `{ kind, id, state }` or `undefined`                |
| `useReferrerIds(ref, targetId)` | ids of the instances that refer to a target of a `ref` |
| `useComputed(computed, id)` | the computed value of one instance |
| `useResolvedId(collection, id)` | the real id for an id that may be an alias |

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
- `useCollection(Todos, id, related?)` returns an object whose properties are
  read like `props`: `todo.state`, `todo.done`. Each one is tracked
  separately; destructuring breaks the tracking.
- The other hooks — and `useCollection(union, ref)` — return an accessor:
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
- `useCollection(Todos, id, related?)` returns a plain object whose properties
  are read like `props` — in a template and in `computed`: `todo.state`,
  `todo.done`. Each one is tracked separately; destructuring breaks the
  tracking. The object is not a `reactive`: the state stays the object the
  store holds.
- The other hooks — and `useCollection(union, ref)` — return a `ComputedRef`.
- The actions read the id at the moment of the call.
