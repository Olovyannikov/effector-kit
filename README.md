# effector-kit

Dynamic models for [Effector](https://effector.dev): describe a piece of logic
once, then create and delete as many independent instances of it as you need
at runtime.

Effector units are static: they are created once at module level. Lists of
cards, tabs, chats or form rows need the same logic many times, with a
lifetime that follows data. `effector-kit` gives that logic a home without
creating units on the fly.

> **Status: experimental.** The API is still changing and the runtime relies
> on Effector internals. Pin exact versions and do not use it in production
> yet.

## Packages

| Package                                     | Description                                          |
| ------------------------------------------- | ---------------------------------------------------- |
| [`@effector-kit/models`](./packages/models) | `model`, `contract`, lenses, `ref`, `child`, `union` |
| [`@effector-kit/react`](./packages/react)   | React bindings: `useModel` and `component`           |

`@effector-kit/forms` and `@effector-kit/inspector` are placeholders and are
not published.

[`@olovyannikov/effector-models`](./packages/models-next) is the next
generation of the same idea: instances are plain immutable data, instance
events are pure reducers, and only the public Effector API is used. It is
developed side by side with the packages above.

## Installation

```bash
pnpm add @effector-kit/models effector
pnpm add @effector-kit/react effector-react react
```

Requires `effector` 23.5 or newer and React 18 or newer.

The `@effector-kit/*` versions on npm are published from the
[upstream repository](https://github.com/movpushmov/effector-kit) and do not
include the fixes made in this fork. The package published from here is
`@olovyannikov/effector-models`:

```bash
pnpm add @olovyannikov/effector-models effector
```

Working with coding agents: an
[agent skill](./skills/effector-models/SKILL.md) and
[`llms-full.txt`](https://olovyannikov.github.io/effector-kit/llms-full.txt),
see [the guide](https://olovyannikov.github.io/effector-kit/guide/agents).

## Quick look

Describe the model: a contract for the instance data and a function that
wires the logic with regular Effector operators.

```ts
import { createEvent, sample } from 'effector';
import {
  contract,
  define,
  model,
  type TBoolean,
  type TString,
} from '@effector-kit/models';

export const todoModel = model({
  contract: contract({
    title: define.store(define.schema<TString>(), ''),
    completed: define.store(define.schema<TBoolean>(), false),
  })(),
  fn: ({ title, completed }) => {
    const toggled = createEvent();

    sample({
      clock: toggled,
      source: completed,
      fn: value => !value,
      target: completed,
    });

    return { title, completed, toggled };
  },
});
```

Create instances and address them through lenses — no ids to carry around
and no loops:

```ts
todoModel.create({ id: 'a', data: { title: 'Write docs', completed: false } });

// Delete every completed todo.
const completedCleared = todoModel.lens.where(todo => todo.completed).delete();

// Set `completed` on all todos at once.
const allToggled = todoModel.lens.completed.target();
```

`.target()`, `.clock()` and `.delete()` create new units, so call them once at
module level, like any other Effector declaration.

Render the instances in React. Stores arrive as plain values, events as
`onXxx` handlers:

```tsx
import { useModel } from '@effector-kit/react';

function TodoList() {
  const todos = useModel(todoModel, todoModel.lens);

  return (
    <ul>
      {todos.map(todo => (
        <li key={todo.id}>
          <label>
            <input
              type="checkbox"
              checked={todo.completed}
              onChange={() => todo.onToggled()}
            />
            {todo.title}
          </label>
        </li>
      ))}
    </ul>
  );
}
```

## What is inside

- **`model` / `contract`** — a reusable definition and the shape of its data
- **lenses** — select instances with `where`, `ids`, `first`, `last`,
  `single` and target, watch or delete them declaratively
- **`child`** — a collection owned by a parent instance and isolated per
  parent
- **`ref`** — a parent tracks instances it does not own
- **`union`** — several models handled as one collection, with `match` to
  route an action per variant
- **aliases** — one instance reachable by several ids
- **`useModel`** — create an instance for a component, keep one by id, or
  read instances selected by a lens
- **`component`** — a model and its view declared together
- **Scope support** — works with `fork`, `allSettled` and `Provider`

Documentation (English and Russian):
<https://olovyannikov.github.io/effector-kit/>

Full API: [`@effector-kit/models`](./packages/models/README.md),
[`@effector-kit/react`](./packages/react/README.md).

## Examples

Runnable applications live in [`apps`](./apps):

| App                                     | Shows                                                     |
| --------------------------------------- | --------------------------------------------------------- |
| [`todo-list`](./apps/todo-list)         | `model`, `child`, lenses, a list rendered by a lens       |
| [`food-order`](./apps/food-order)       | instances retained by id, `child`, effects next to models |
| [`tickets-order`](./apps/tickets-order) | `union`, `ref`, `lens.match`, a `single()` lens           |

The same applications are also built on `@olovyannikov/effector-models`
([`todo-next`](./apps/todo-next), [`food-next`](./apps/food-next),
[`tickets-next`](./apps/tickets-next)), plus a tree of any depth
([`tree-todo-next`](./apps/tree-todo-next)) and notes with optimistic
creation ([`notes-next`](./apps/notes-next)). All of them run on the
[examples page](https://olovyannikov.github.io/effector-kit/examples) of the
documentation.

```bash
pnpm install
pnpm --filter @effector-kit/todo-list-app dev
```

## Development

The repository is a pnpm workspace (pnpm 10).

```bash
pnpm install
pnpm build       # build the packages
pnpm typecheck
pnpm test
pnpm lint        # oxfmt --check && oxlint
```

Run `pnpm build` before `pnpm typecheck` and `pnpm test` on a fresh clone:
`@effector-kit/react` resolves `@effector-kit/models` through its `dist`.

Releases are managed with [Changesets](./.changeset/README.md): add one with
`pnpm changeset`.

## License

MIT
