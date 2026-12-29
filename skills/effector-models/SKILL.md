---
name: effector-models
description: Use when writing, reviewing or refactoring @effector-tools/models code. Covers object and functional models, extensions, scope isolation, lifecycle events, selections, relations, spawn, SSR, useModel in React, Solid and Vue and tests with fork and allSettled.
---

# @effector-tools/models

Use `model(initial, reducers, options)` for data that shares a store, such as tasks in a list. Use `model(describe, options)` when each instance owns its Effector units, effects or cleanup. Both forms share the same addressing and lifecycle conventions.

This branch targets the next breaking release. [Migrating from 0.13](https://olovyannikov.github.io/effector-kit/guide/migration-0-13#object-migration) covers command names, per-id events and saved data.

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

Access functional outputs through `binding.outputs` and children through `binding.instance.models`. Use `instances.reset(idOrIds)` for a selection and `instances.resetAll()` for all rows. Repeated `at` calls share a binding for the same address, interface and owner. Declare shared bindings at module level.

For SSR, activate saved instances before hydration and use `useModel(model, id, { forceScope: true })` inside a provider. UI callbacks follow a rename and expire on deletion or restore. Keep live signals out of persisted values. For nested documents, `reconcile` replaces supplied lists and preserves omitted lists. Observe `failed` for preparation errors.

## Model

```ts
import { createEffect, createEvent, createStore } from 'effector';
import { model, spawn, type Context } from '@effector-tools/models';

const Dialogs = model(({ created }: Context<string>) => {
  const answer = createEvent<boolean>();
  const $question = createStore('').on(created, (_, text) => text);
  return {
    question: $question,
    answer,
    answered: answer.map(value => value),
  };
});

const dialog = Dialogs.instances.at('a');
Dialogs.instances.create({ id: 'a', payload: 'Continue?' });
dialog.answer(true);
Dialogs.instances.delete('a');

const Exports = model(() => {
  const runFx = createEffect((text: string) => new Blob([text]));
  return { runFx, pending: runFx.pending };
});
const exportFx = spawn(Exports.runFx);
```

- Declare root models and bindings once. Define nested models inside the parent description. Deleting the parent also releases its children.
- `Dialogs.instances.$ids` lists active ids and `Dialogs.instances.$state` contains the returned store values. `useModel(Dialogs, id)` gives values and bound commands, or `null`.
- `Dialogs.answer({ id: 'a', payload: true })` sends a command. Subscribe to `Dialogs.outputs.answered` for actual delivery with `{ id, payload }`. The binding `dialog.outputs.answered` carries just the payload.
- `exportFx('Report')` creates a temporary instance, calls its local `runFx` and releases the key before the outer effect settles.
- For SSR, give the root a unique name or configure the Effector compiler plugin with `factories: ['@effector-tools/models']`. Run `await allSettled(Dialogs.instances.activate, { scope })` after `fork({ values })` and before hydration. Use `created` for initial requests and `restored` for restoration.
- The model runtime uses Effector graph and scope internals. Compatibility checks cover 23.4.4, 23.5.0 and 23.5.2.

**Upgrading from 0.12** requires matching server and client versions. Version saved data separately or clear old snapshots. The previous core is available as `@effector-tools/models/legacy`. The UI adapters use the new model. See the [migration guide](https://olovyannikov.github.io/effector-kit/guide/migration-0-13).

Define the workflow as a local effect inside `model`. Pass the effect command to `spawn`. Track progress with local stores and pass `$signal` to external requests via `attach`. Use `{ key: params => params.id }` for a stable key. A busy key fails with `KeyTakenError`. When creation data differs from input, map it with `payload`.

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

- Address a known id with `instances.create({ id, payload })`. Existing ids are skipped. Use `update` for existing instances, `upsert` to create missing ones and `set` to replace the ordered list.
- `instances.addFx({ payload })` generates ids and returns an array. A successful batch publishes before `instances.created` fires once for each new id.
- Bind once with `instances.at(id)` or `instances.at($selectedId)`. A null id suppresses calls. A binding follows the supplied id. Update your selection on `instances.renamed`.
- Read `$ids`, `$items`, `$count` and `$state` on `instances` or a selection. Chain `filter` and `sortBy`. Selection writes use membership at delivery time.
- `instances.reset(id)` returns a value to its initial state. `instances.clear()` deletes all instances. `instances.restore(snapshot)` silently restores order and data and keeps the larger id counter. Use `$snapshot` for persistence and `seed(values)` for a fork.

## Relations and rendering

Use `child` for ownership. Deleting a task removes its steps. Use `ref` when deletion should only clear references. A `union` uses `{ kind, id }` to distinguish equal ids across models. Load nested responses with `normalize`. Use `computed` for per-instance results that depend on related data.

Render `Todos.instances.$ids` with a stable id key. Import `useModel` from the framework entry. In React, `useModel(Editable, id)` returns values, bound commands and `instance`, or null for a missing id. Solid returns an accessor, Vue a computed ref. Read the current view in handlers when the id can change.

See the [object model guide](https://olovyannikov.github.io/effector-kit/guide/collections), [Todo tutorial](https://olovyannikov.github.io/effector-kit/guide/todo-tutorial) and [API reference](https://olovyannikov.github.io/effector-kit/guide/api).

## Verification

- Use `fork` for each test. Drive events and effects with `allSettled` and read results with `scope.getState`. Check two independent scopes when state or handlers could leak.
- Verify deletion and recreation, same-tick writes, duplicate creation and the order in `$ids`. For processes, verify cancellation and rejection of stale effect results.
- Use `sample` for orchestration. Keep `watch` and `createWatch` out of business logic. Keep calls after awaits bound to their scope.
- For saved data, test the server and client round trip with `serialize` and `fork({ values })`. Object names are literal SIDs. Functional models need activation before hydration. Ensure that restored instances do not replay requests intended for new instances.
