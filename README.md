# effector-tools

Dynamic models for [Effector](https://effector.dev): describe a piece of logic
once, then create and delete as many independent instances of it as you need
at runtime.

Use `model(initial, reducers, options)` for data that shares a store, such as tasks in a list. Use `model(describe, options)` when each instance owns its Effector units, effects or cleanup. Both forms share the same addressing and lifecycle conventions.

This branch targets the next breaking release. [Migrating from 0.13](https://olovyannikov.github.io/effector-kit/guide/migration-0-13#object-migration) covers command names, per-id events and saved data.

Documentation (English and Russian):
<https://olovyannikov.github.io/effector-kit/>

Two packages are developed and published from this repository:

| Package                                                | Description                                                                     |
| ------------------------------------------------------ | ------------------------------------------------------------------------------- |
| [`@effector-tools/models`](./packages/effector-models) | Object and functional models, relations, selections and UI bindings             |
| [`@effector-tools/forms`](./packages/effector-forms)   | Forms for Effector with validation, row lists and React, Solid and Vue bindings |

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
export const Notes = model(({ id }) => {
  const opened = createEvent();
  const loadFx = attach({ effect: fetchNoteFx, mapParams: () => id });
  const $text = createStore('').on(loadFx.doneData, (_, note) => note.text);

  sample({ clock: opened, target: loadFx });

  return { text: $text, loading: loadFx.pending, opened };
});
```

Instances are created and addressed by id. `Notes.instances.$state` holds the active rows.

```ts
Notes.instances.create([{ id: 'a' }, { id: 'b' }]);
Notes.opened({ id: 'a' });

Notes.instances.$state; // { a: { text: '…', loading: true }, b: { text: '', loading: false } }
```

In React, `useModel` reads one instance and binds commands to its id and the component's scope. Missing instances yield `null`. The Solid adapter returns an accessor and Vue returns a computed ref.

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

In the development version, React, Solid and Vue accept both forms of `model` and object model unions through `useModel`. Each view exposes `instance.id`, `instance.reset()` and `instance.delete()`. Object models also support `instance.update(patch)` and `instance.rename(to)`.

Access functional outputs through `binding.outputs` and children through `binding.instance.models`. Use `instances.reset(idOrIds)` for a selection and `instances.resetAll()` for all rows. Repeated `at` calls share a binding for the same address, interface and owner. Declare shared bindings at module level.

For SSR, activate saved instances before hydration and use `useModel(model, id, { forceScope: true })` inside a provider. UI callbacks follow a rename and expire on deletion or restore. Keep live signals out of persisted values. For nested documents, `reconcile` replaces supplied lists and preserves omitted lists. Observe `failed` for preparation errors.

## Object models

```ts
import { model, child } from '@effector-tools/models';

const Todos = model(
  { title: '', done: false },
  { toggled: todo => ({ ...todo, done: !todo.done }) },
  { name: 'todos' },
);
const Editable = Todos.api({
  titled: (todo, title: string) => ({ ...todo, title }),
});
const Steps = model({ todoId: '', title: '' });
const steps = child({ parent: Todos, children: Steps, field: 'todoId' });
const completed = Todos.instances.filter(todo => todo.done);
const task = Editable.instances.at('a');

Todos.instances.create({ id: 'a', payload: { title: 'Milk' } });
task.titled('Tea');
task.toggled();
completed.delete();
```

The example shows direct calls in order. In an application, connect commands with `sample` or call them through a scoped UI binding. `Editable` shares state with `Todos` and adds a command available through the extension. For a small model declare all commands together in the second argument. To specify options without commands pass `{}` second.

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
Try the [model demos](https://olovyannikov.github.io/effector-kit/guide/examples)
or the [form demos](https://olovyannikov.github.io/effector-kit/guide/forms-examples).

| App                             | Shows                                                                   |
| ------------------------------- | ----------------------------------------------------------------------- |
| [`todo`](./apps/todo)           | object `model`, `child`, `useModel`                                     |
| [`food`](./apps/food)           | `normalize`, `instances.at` and nested orders and payments with `spawn` |
| [`tickets`](./apps/tickets)     | `@effector-tools/forms`: rows as cards, `variants`                      |
| [`booking`](./apps/booking)     | `union`, `ref`, `useModel` with a union                                 |
| [`tree-todo`](./apps/tree-todo) | an object model as a `child` of itself                                  |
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
