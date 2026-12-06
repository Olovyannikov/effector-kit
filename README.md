# effector-tools

Dynamic models for [Effector](https://effector.dev): describe a piece of logic
once, then create and delete as many independent instances of it as you need
at runtime.

Effector units are static: they are created once at module level. Lists of
cards, tabs, chats or form rows need the same logic many times, with a
lifetime that follows data. This repository gives that logic a home: as
plain data in one store, without creating units on the fly, or — for a model
with effects and a graph of its own — as a unit with an interface.

Documentation (English and Russian):
<https://olovyannikov.github.io/effector-kit/>

Two packages are developed and published from this repository:

| Package                                                | Description                                                             |
| ------------------------------------------------------ | ----------------------------------------------------------------------- |
| [`@effector-tools/models`](./packages/effector-models) | Keyed models: `model`, `child`, `ref`, `union`, aliases and React hooks |
| [`@effector-tools/forms`](./packages/effector-forms)   | Forms on the same core: fields, validation, lists of rows, React hooks  |

In a collection of data instances are plain immutable data, instance events
are pure reducers, and only the public Effector API is used.

The project started as a fork of
[movpushmov/effector-kit](https://github.com/movpushmov/effector-kit) and grew into a
separate library. The original `@effector-kit/*` packages live in that
repository; coming from them, see the
[migration guide](https://olovyannikov.github.io/effector-kit/guide/keyed-migration).

## Installation

```bash
pnpm add @effector-tools/models effector
# React bindings
pnpm add effector-react react
```

Requires `effector` 23.4.4 or newer (23.x) and React 18 or newer.

## Quick look

A model is a collection of instances addressed by id. Describe the shape of
one instance and its events as reducers:

```ts
import { child, model } from '@effector-tools/models';

export const Todos = model({
  name: 'todos',
  defaults: { title: '', completed: false },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
  },
});

export const Subtasks = model({
  name: 'subtasks',
  defaults: { todoId: '', title: '', completed: false },
});

// Subtasks belong to a todo: they are deleted together with it.
export const subtasks = child({
  parent: Todos,
  model: Subtasks,
  key: 'todoId',
});
```

Create and change instances with ordinary events. `$instances` is an ordinary
store, so everything else is plain Effector:

```ts
Todos.create({ id: 'a', data: { title: 'Write docs' } });
Todos.events.toggled({ id: 'a' });

// Delete every completed todo.
sample({
  clock: completedCleared,
  source: Todos.$instances,
  fn: todos => Object.keys(todos).filter(id => todos[id]!.completed),
  target: Todos.delete,
});
```

Render in React. A list renders ids; every item is one hook and subscribes to
its own instance:

```tsx
import { useInstanceIds, useModel } from '@effector-tools/models/react';

function TodoItem({ id }: { id: string }) {
  const todo = useModel(Todos, id, { subtaskIds: subtasks });

  if (!todo.state) return null;

  return (
    <li>
      <label>
        <input
          type="checkbox"
          checked={todo.state.completed}
          onChange={() => todo.events.toggled()}
        />
        {todo.state.title} ({todo.subtaskIds.length})
      </label>
      <button onClick={() => todo.remove()}>×</button>
    </li>
  );
}

function TodoList() {
  return useInstanceIds(Todos).map(id => <TodoItem key={id} id={id} />);
}
```

## What is inside

- **`model`** — instances as immutable data, events as pure reducers,
  `create` / `upsert` / `update` / `delete` / `rename`
- **`model(() => { ... })`** (experimental) — a model as a unit with an
  interface: stores, effects and `sample` inside one function, outside only
  what it returns; runs as one instance or as a collection by key
- **`task`** — an effect per instance of a collection of data: at most one
  run, `pending` by id
- **`child`** — owned collections and trees, deleted together with the parent
- **`ref`** — fields with ids that stay consistent when targets are deleted
  or renamed
- **`union`** — several models as one collection addressed by `{ kind, id }`
- **`lens`** — a named selection of instances ("completed", "the first
  urgent") with its own stores and events
- **aliases** — one instance reachable by several ids, for example a draft id
  next to the server id
- **`useModel`** — the state, the events and what is needed from the children
  in one hook
- **Scope support** — one store with a sid per model: `fork`, `allSettled`,
  `serialize` and hydration work as with any other store

Full API: [`@effector-tools/models`](./packages/effector-models/README.md).

## Forms

`@effector-tools/forms` describes a form the same way: once, at module
level, with pure rules.

```ts
import { form, required } from '@effector-tools/forms';

export const order = form({
  name: 'order',
  initial: { customer: '', email: '' },
  validate: { customer: required('Enter a name') },
  lists: { items: { initial: { title: '', qty: 1 } } },
});

sample({
  clock: order.submitted,
  fn: ({ values }) => values,
  target: placeOrderFx,
});
```

```tsx
const { value, error, change, blur } = useField(order, 'customer');
```

See the [forms guide](https://olovyannikov.github.io/effector-kit/guide/forms).

## AI agents

Agent skills for [models](./skills/effector-models/SKILL.md) and
[forms](./skills/effector-forms/SKILL.md), and
[`llms-full.txt`](https://olovyannikov.github.io/effector-kit/llms-full.txt)
teach coding agents the rules of the library. See
[Working with AI agents](https://olovyannikov.github.io/effector-kit/guide/agents).

## Examples

Runnable applications live in [`apps`](./apps). All of them run on the
[examples page](https://olovyannikov.github.io/effector-kit/guide/examples) of the
documentation.

| App                             | Shows                                                          |
| ------------------------------- | -------------------------------------------------------------- |
| [`todo`](./apps/todo)           | `model`, `child`, `useModel`                                   |
| [`food`](./apps/food)           | nested data from a backend, `set`, lenses, `autoCreate`        |
| [`tickets`](./apps/tickets)     | `@effector-tools/forms`: rows as cards, `variants`             |
| [`booking`](./apps/booking)     | `union`, `ref`, `useModel` with a union                        |
| [`tree-todo`](./apps/tree-todo) | a tree of any depth: a model as a `child` of itself            |
| [`notes`](./apps/notes)         | `model(() => ...)`: a note that saves and pins itself          |
| [`form`](./apps/form)           | `@effector-tools/forms`: rules, rows, server errors            |
| [`downloads`](./apps/downloads) | `model(() => ...)`: an instance with its own request           |
| [`exports`](./apps/exports)     | a process as a model: `spawn`, `effect`, `serialize: 'ignore'` |

```bash
pnpm install
pnpm --filter @examples/todo dev
```

## Development

The repository is a pnpm workspace (pnpm 10).

```bash
pnpm install
pnpm build       # build the packages
pnpm typecheck
pnpm test
pnpm lint        # oxfmt --check, oxlint and the rules of eslint-plugin-effector
pnpm docs:build  # examples, llms.txt and the documentation site
```

A package is released by bumping `version` in its `package.json` and merging
into `main`; see
[Releasing](./packages/effector-models/README.md#releasing).

## License

MIT
