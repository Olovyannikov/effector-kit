# effector-tools

Dynamic models for [Effector](https://effector.dev): describe a piece of logic
once, then create and delete as many independent instances of it as you need
at runtime.

Effector units are static: they are created once at module level. Lists of
cards, tabs, chats or form rows need the same logic many times, with a
lifetime that follows data. This repository gives that logic a home: a
**model** is Effector units that belong together by meaning, described once by
a function and created at run time — every instance gets its own units and
lives under an id. For plain data there is an add-on, a **collection**: values
without units per instance, with relations and lenses over them.

Documentation (English and Russian):
<https://olovyannikov.github.io/effector-kit/>

Two packages are developed and published from this repository:

| Package                                                | Description                                                                              |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| [`@effector-tools/models`](./packages/effector-models) | Models: `model`, and `collection` with `child`, `ref`, `union` and lenses for plain data |
| [`@effector-tools/forms`](./packages/effector-forms)   | Forms on the same core: fields, validation, lists of rows, React hooks                   |

Dynamic models use Effector graph and scope internals. See the [0.12 migration guide](./docs/guide/migration-0-13.md) before upgrading.

The project started as a fork of
[movpushmov/effector-kit](https://github.com/movpushmov/effector-kit) and grew into a
separate library. The original `@effector-kit/*` packages live in that
repository; coming from them, see the
[migration guide](https://olovyannikov.github.io/effector-kit/guide/from-effector-kit).

## Installation

```bash
pnpm add @effector-tools/models effector
# React bindings
pnpm add effector-react react
```

Requires `effector` 23.4.4 or newer (23.x) and React 18 or newer.

## Quick look

A model is described by a function: ordinary units inside, the interface
outside.

```ts
import { model } from '@effector-tools/models';
import { attach, createEvent, createStore, sample } from 'effector';

import { fetchNoteFx } from './api';

// A note that loads itself: its state, its request and its rules in one place.
export const Notes = model(
  ({ id }) => {
    const opened = createEvent();
    const loadFx = attach({ effect: fetchNoteFx, mapParams: () => id });
    const $text = createStore('').on(loadFx.doneData, (_, note) => note.text);

    sample({ clock: opened, target: loadFx });

    return { text: $text, loading: loadFx.pending, opened };
  },
  { name: 'notes' },
);
```

Instances are created and addressed by id. `Notes.instances.$state` holds the active rows.

```ts
Notes.instances.create([{ id: 'a' }, { id: 'b' }]);
Notes.opened({ id: 'a' });

Notes.instances.$state; // { a: { text: '…', loading: true }, b: { text: '', loading: false } }
```

In React `useModel` gives one instance: the values of its stores and its
events, `null` for an id that is not in the model:

```tsx
import { useModel } from '@effector-tools/models/react';

function NoteView({ id }: { id: string }) {
  const note = useModel(Notes, id);

  if (!note) return null;

  return (
    <article>
      <button onClick={() => note.opened()} disabled={note.loading}>
        Open
      </button>
      <p>{note.text}</p>
    </article>
  );
}
```

For plain data — thousands of rows, a nested answer of a backend — use a
collection: values of one shape, events as reducers, relations between
collections.

```ts
import { child, collection } from '@effector-tools/models';

export const Todos = collection({
  name: 'todos',
  defaults: { title: '', completed: false },
  events: {
    toggled: todo => ({ ...todo, completed: !todo.completed }),
  },
});

export const Subtasks = collection({
  name: 'subtasks',
  defaults: { todoId: '', title: '', completed: false },
});

// Subtasks belong to a todo: they are deleted together with it.
export const subtasks = child({
  parent: Todos,
  children: Subtasks,
  key: 'todoId',
});
```

## What is inside

- **`model(() => { ... })`** — a model: stores, effects and `sample` inside
  one function, outside only what it returns; instances are created by id
- **`spawn`** — an instance that lives while an effect
  runs: temporary state, nested transactions, a rollback
- **`collection`** — plain data, events as pure reducers,
  `create` / `upsert` / `update` / `delete` / `rename`
- **`child`** — owned collections and trees, deleted together with the parent
- **`ref`** — fields with ids that stay consistent when targets are deleted
  or renamed
- **`union`** — several collections as one, addressed by `{ kind, id }`
- **`lens`** — a named selection of instances ("completed", "the first
  urgent") with its own stores and events
- **aliases** — one instance reachable by several ids, for example a draft id
  next to the server id
- **`useCollection`** — the state, the events and what is needed from the children
  in one hook
- **Scope support** — use `fork` and `allSettled` for tests. Restore saved models
  with `instances.activate` before hydration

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

Runnable applications live in [`apps`](./apps).
Try the [model and collection demos](https://olovyannikov.github.io/effector-kit/guide/examples)
or the [form demos](https://olovyannikov.github.io/effector-kit/guide/forms-examples).

| App                             | Shows                                                                   |
| ------------------------------- | ----------------------------------------------------------------------- |
| [`todo`](./apps/todo)           | `collection`, `child`, `useCollection`                                  |
| [`food`](./apps/food)           | `normalize`, `instances.at` and nested orders and payments with `spawn` |
| [`tickets`](./apps/tickets)     | `@effector-tools/forms`: rows as cards, `variants`                      |
| [`booking`](./apps/booking)     | `union`, `ref`, `useCollection` with a union                            |
| [`tree-todo`](./apps/tree-todo) | a collection as a `child` of itself                                     |
| [`notes`](./apps/notes)         | `model(() => ...)`: a note that saves and pins itself                   |
| [`form`](./apps/form)           | `@effector-tools/forms`: rules, rows, server errors                     |
| [`downloads`](./apps/downloads) | `model(() => ...)`: an instance with its own request                    |
| [`exports`](./apps/exports)     | `spawn(Exports.runFx)` and cancellable notifications                    |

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
