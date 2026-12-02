# Getting started

::: warning Experimental
The API is still changing and the runtime relies on Effector internals.
Pin exact versions. See [Status and caveats](./caveats).
:::

::: tip Which package to install
This page describes `@effector-kit/models`, the original runtime. The
versions on npm are published from the
[upstream repository](https://github.com/movpushmov/effector-kit) and do not
include the fixes made in this one.

The package developed and published here is
[`@olovyannikov/effector-models`](./keyed-models) — start with it:
`pnpm add @olovyannikov/effector-models effector`.
:::

## Installation

::: code-group

```bash [pnpm]
pnpm add @effector-kit/models effector
pnpm add @effector-kit/react effector-react react
```

```bash [npm]
npm install @effector-kit/models effector
npm install @effector-kit/react effector-react react
```

```bash [yarn]
yarn add @effector-kit/models effector
yarn add @effector-kit/react effector-react react
```

:::

Requirements: `effector` 23.5 or newer (23.x), React 18 or newer.

## Describe a model

A model has a **contract** — the data of one instance — and a function that
wires the logic with regular Effector operators.

```ts
// todo.ts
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

`fn` receives the stores described by the contract and returns the public API
of the model. It runs once, when the model is declared.

## Create instances

`create` and `delete` are ordinary events:

```ts
import { createEvent, createStore, sample } from 'effector';

export const draftChanged = createEvent<string>();
export const draftSubmitted = createEvent();

export const $draft = createStore('');

let lastId = 0;

sample({ clock: draftChanged, target: $draft });

sample({
  clock: draftSubmitted,
  source: $draft,
  filter: draft => draft.trim().length > 0,
  fn: draft => ({
    id: `todo-${++lastId}`,
    data: { title: draft.trim(), completed: false },
  }),
  target: todoModel.create,
});
```

## Work with many instances

A [lens](./lenses) selects instances and gives you units to target them:

```ts
export const allToggled = createEvent<boolean>();
export const completedCleared = createEvent();

sample({
  clock: allToggled,
  target: todoModel.lens.completed.target(),
});

sample({
  clock: completedCleared,
  target: todoModel.lens.where(todo => todo.completed).delete(),
});
```

## Render

`useModel(model, lens)` returns the instances selected by a lens. Stores are
resolved to values, events to `onXxx` handlers.

```tsx
import { useUnit } from 'effector-react';
import { useModel } from '@effector-kit/react';

export function TodoList() {
  const { draft, onDraftChange, onDraftSubmit } = useUnit({
    draft: $draft,
    onDraftChange: draftChanged,
    onDraftSubmit: draftSubmitted,
  });
  const todos = useModel(todoModel, todoModel.lens);

  return (
    <>
      <form
        onSubmit={event => {
          event.preventDefault();
          onDraftSubmit();
        }}
      >
        <input
          value={draft}
          onChange={event => onDraftChange(event.target.value)}
        />
      </form>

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
    </>
  );
}
```

Wrap the application in a `Provider` with a scope, as usual for
`effector-react`:

```tsx
import { fork } from 'effector';
import { Provider } from 'effector-react';

const scope = fork();

root.render(
  <Provider value={scope}>
    <TodoList />
  </Provider>,
);
```

## Next

- [Models and contracts](./models) — everything about `model`
- [Lenses](./lenses) — selecting and targeting instances
- [Child, ref, union](./composition) — composing models
- [Examples](../examples) — complete applications
