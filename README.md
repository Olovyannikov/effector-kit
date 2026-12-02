# effector-kit

Dynamic models for [Effector](https://effector.dev): describe a piece of logic
once, then create and delete as many independent instances of it as you need
at runtime.

Effector units are static: they are created once at module level. Lists of
cards, tabs, chats or form rows need the same logic many times, with a
lifetime that follows data. This repository gives that logic a home without
creating units on the fly.

Documentation (English and Russian):
<https://olovyannikov.github.io/effector-kit/>

## Packages

| Package                                                   | Description                                                                |
| --------------------------------------------------------- | -------------------------------------------------------------------------- |
| [`@olovyannikov/effector-models`](./packages/models-next) | Keyed models: `model`, `child`, `ref`, `union`, aliases and React hooks    |
| [`@effector-kit/models`](./packages/models)               | The original runtime: `model`, `contract`, lenses, `ref`, `child`, `union` |
| [`@effector-kit/react`](./packages/react)                 | React bindings of the original runtime: `useModel` and `component`         |

`@olovyannikov/effector-models` is the package developed and published from
this repository. Instances are plain immutable data, instance events are pure
reducers, and only the public Effector API is used.

This repository is a fork of
[movpushmov/effector-kit](https://github.com/movpushmov/effector-kit). The
`@effector-kit/*` packages on npm are published from upstream and do not
include the fixes made here; see [Original runtime](#original-runtime).
`@effector-kit/forms` and `@effector-kit/inspector` are placeholders and are
not published.

## Installation

```bash
pnpm add @olovyannikov/effector-models effector
# React bindings
pnpm add effector-react react
```

Requires `effector` 23.4.4 or newer (23.x) and React 18 or newer.

## Quick look

A model is a collection of instances addressed by id. Describe the shape of
one instance and its events as reducers:

```ts
import { child, model } from '@olovyannikov/effector-models';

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
import { useInstanceIds, useModel } from '@olovyannikov/effector-models/react';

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
- **`child`** — owned collections and trees, deleted together with the parent
- **`ref`** — fields with ids that stay consistent when targets are deleted
  or renamed
- **`union`** — several models as one collection addressed by `{ kind, id }`
- **aliases** — one instance reachable by several ids, for example a draft id
  next to the server id
- **`useModel`** — the state, the events and what is needed from the children
  in one hook
- **Scope support** — one store with a sid per model: `fork`, `allSettled`,
  `serialize` and hydration work as with any other store

Full API: [`@olovyannikov/effector-models`](./packages/models-next/README.md).

## AI agents

An [agent skill](./skills/effector-models/SKILL.md) and
[`llms-full.txt`](https://olovyannikov.github.io/effector-kit/llms-full.txt)
teach coding agents the rules of the library. See
[Working with AI agents](https://olovyannikov.github.io/effector-kit/guide/agents).

## Examples

Runnable applications live in [`apps`](./apps). All of them run on the
[examples page](https://olovyannikov.github.io/effector-kit/examples) of the
documentation.

| App                                       | Shows                                                    |
| ----------------------------------------- | -------------------------------------------------------- |
| [`todo-next`](./apps/todo-next)           | `model`, `child`, `useModel`                             |
| [`food-next`](./apps/food-next)           | `upsert`, cascade delete, an aggregate over the children |
| [`tickets-next`](./apps/tickets-next)     | `union`, `ref`, `useModel` with a union                  |
| [`tree-todo-next`](./apps/tree-todo-next) | a tree of any depth: a model as a `child` of itself      |
| [`notes-next`](./apps/notes-next)         | optimistic creation: `rename`, aliases, facts            |

```bash
pnpm install
pnpm --filter @effector-kit/todo-next-app dev
```

The first three also exist on the original runtime with the same interface:
[`todo-list`](./apps/todo-list), [`food-order`](./apps/food-order),
[`tickets-order`](./apps/tickets-order).

## Original runtime

`@effector-kit/models` and `@effector-kit/react` are the runtime this project
started from: a model is a function that wires arbitrary Effector logic per
instance, addressed through lenses. It relies on Effector internals and is
experimental.

The sources here contain fixes that are not on npm: the published
`@effector-kit/*` versions come from the
[upstream repository](https://github.com/movpushmov/effector-kit). The
packages are kept for reference and for comparison in the examples; new work
goes into `@olovyannikov/effector-models`.

API: [`@effector-kit/models`](./packages/models/README.md),
[`@effector-kit/react`](./packages/react/README.md).
Coming from it: the
[migration guide](https://olovyannikov.github.io/effector-kit/guide/keyed-migration).

## Development

The repository is a pnpm workspace (pnpm 10).

```bash
pnpm install
pnpm build       # build the packages
pnpm typecheck
pnpm test
pnpm lint        # oxfmt --check && oxlint
pnpm docs:build  # examples, llms.txt and the documentation site
```

`@olovyannikov/effector-models` is released by bumping `version` in its
`package.json` and merging into `main`; see
[Releasing](./packages/models-next/README.md#releasing).

## License

MIT
