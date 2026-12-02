# Keyed models

`@olovyannikov/effector-models` is the next generation of the same idea,
redesigned around one goal: **behave like ordinary Effector units**.

A model is a collection of instances addressed by id. Every instance is plain
immutable data, and instance events are pure reducers. There is no runtime
context and no patching of Effector internals — only stores, events and
`sample`.

|                                   | `@effector-kit/models`                  | `@olovyannikov/effector-models`            |
| --------------------------------- | --------------------------------------- | ------------------------------------------ |
| Instance logic                    | arbitrary graph inside `fn`             | pure reducers                              |
| Instance data                     | mutable object, context identity        | immutable, untouched instances keep identity |
| Runtime                           | patches Effector internals              | public Effector API only                   |
| `fork({ values })` / `serialize`  | not supported for instances             | one `$instances` store with a sid          |
| React                             | subscribes to the whole model graph     | subscribes to one instance                 |
| Side effects                      | inside the model                        | outside, as usual in Effector              |

Both packages live in the same repository. Choose keyed models when instance
logic fits into reducers; the full guide of this site describes
`@effector-kit/models`.

## Installation

```bash
pnpm add @olovyannikov/effector-models effector
# React bindings
pnpm add effector-react react
```

## Model

```ts
import { model } from '@olovyannikov/effector-models';

interface Todo {
  title: string;
  completed: boolean;
}

export const Todos = model({
  name: 'todos', // unique: the sid of $instances is `effector-models:todos`
  defaults: { title: '', completed: false } as Todo,
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
    renamed: (todo, title: string) =>
      todo.title === title ? todo : { ...todo, title },
  },
});
```

A reducer that returns the same object means "nothing changed": no store
update and no rerender.

| Unit            | Payload                          | Behaviour                                   |
| --------------- | -------------------------------- | ------------------------------------------- |
| `$instances`    | —                                | `Record<id, State>`, writable, has a sid    |
| `$ids`          | —                                | `string[]`                                  |
| `create`        | `{ id, data? }` or an array      | creates with defaults, replaces an existing id |
| `upsert`        | `{ id, data? }` or an array      | merges into an existing instance or creates |
| `update`        | `{ id, data }`                   | existing instances only                     |
| `delete`        | `id` or `id[]`                   |                                             |
| `rename`        | `{ from, to }`                   | moves an instance to a new id in one step   |
| `clear`         | —                                |                                             |
| `events.<name>` | `{ id, payload }`                | applies the reducer synchronously           |
| `missed`        | `{ action, ids }`                | writes addressed to missing instances       |

Writes are synchronous: a `sample` in the same tick already sees the result.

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

### child

Children store the id of their parent and are deleted together with it.

```ts
import { child, model } from '@olovyannikov/effector-models';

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
import { ref } from '@olovyannikov/effector-models';

const Dashboards = model({
  name: 'dashboards',
  defaults: { selected: [] as string[], pinned: null as string | null },
});

ref({ from: Dashboards, field: 'selected', to: Counters });
ref({ from: Dashboards, field: 'pinned', to: Counters });
```

A deleted instance disappears from lists and single references become
`null`; a renamed instance is renamed in references.

### union

Several models as one collection. An instance is addressed by
`{ kind, id }`.

```ts
import { ref, union } from '@olovyannikov/effector-models';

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

## Aliases

One instance reachable by several ids — a route id next to the server id.
The instance is still stored once; aliases are a separate store that follows
the life of instances.

```ts
import { aliases } from '@olovyannikov/effector-models';

const chatAliases = aliases(Chats);

chatAliases.add({ alias: 'route-id', id: 'server-id' });

// An event that accepts aliases and writes to the real instance.
const renamed = chatAliases.resolved(Chats.events.renamed);

renamed({ id: 'route-id', payload: 'New title' });
```

```tsx
const chat = useInstance(Chats, useResolvedId(chatAliases, routeId));
```

- deleting or clearing instances removes their aliases, `rename` moves them
- an instance created with the id of an alias displaces the alias
- an alias to a missing instance is not created

Use `rename` when an instance simply moves to a new id, and aliases when
both ids must keep working.

## React

```tsx
import {
  useChildIds,
  useInstance,
  useInstanceEvents,
  useInstanceIds,
} from '@olovyannikov/effector-models/react';

function TodoItem({ id }: { id: string }) {
  const todo = useInstance(Todos, id);
  const { toggled } = useInstanceEvents(Todos, id);
  const subtaskIds = useChildIds(subtasks, id);

  if (!todo) return null;

  return (
    <li>
      <label>
        <input
          type="checkbox"
          checked={todo.completed}
          onChange={() => toggled()}
        />
        {todo.title} ({subtaskIds.length})
      </label>
    </li>
  );
}

function TodoList() {
  return useInstanceIds(Todos).map(id => <TodoItem key={id} id={id} />);
}
```

| Hook                                  | Returns                                             |
| ------------------------------------- | --------------------------------------------------- |
| `useInstance(model, id)`              | the instance or `undefined`                         |
| `useInstance(model, id, selector)`    | a selected value; rerenders only when it changes    |
| `useInstanceIds(model)`               | ids; rerenders when their set or order changes      |
| `useInstanceEvents(model, id)`        | instance events bound to the id and the scope       |
| `useChildIds(relation, parentId)`     | ids of the children of one parent                   |
| `useChildren(relation, parentId, selector?)` | the children or an aggregate over them |
| `useUnionInstance(union, ref)`        | `{ kind, id, state }` or `undefined`                |
| `useResolvedId(aliases, id)` | the real id for an id that may be an alias |

## Tests and SSR

`$instances` is an ordinary store with a sid, so it is seeded and serialized
like any other:

```ts
const scope = fork({
  values: [[Todos.$instances, { a: { title: 'A', completed: false } }]],
});
```

## Examples

The three [examples](../examples) of this site are also built on this
package. Each one passes the UI test of its counterpart unchanged:

- [`apps/todo-next`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/todo-next) — `child`, per-instance hooks
- [`apps/food-next`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/food-next) — `upsert`, cascade delete, `useChildIds`
- [`apps/tickets-next`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/tickets-next) — `union`, `ref`, `useUnionInstance`
- [`apps/tree-todo-next`](https://github.com/Olovyannikov/effector-kit/tree/main/apps/tree-todo-next) — a tree: a model as a `child` of itself
