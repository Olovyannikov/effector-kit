# Upgrade from 0.12 to 0.13

This guide covers `@effector-tools/models`. In 0.13, [`model`](./api#model) returns a model ready to use. It exposes the commands you return and groups lifecycle operations under `instances`. [Collections](./collections) keep their existing API.

## Replace `single` {#single}

For a fixed set of plain Effector units, extract a function and call it once at module scope. This preserves direct access to stores and effects.

```ts
import { createEvent, createStore } from 'effector'
import { model } from '@effector-tools/models'

function describeEditor() {
  const edit = createEvent<string>()
  const $text = createStore('').on(edit, (_, text) => text)
  return { text: $text, edit, edited: edit.map(text => text) }
}

const editor = describeEditor()
editor.edit('Draft')
```

For a disposable editor or a component using [`useModel`](./api#usemodel), use one fixed id. Declare the binding once. Create the instance in the target scope when the editor opens.

```ts
const Editors = model(describeEditor)
const main = Editors.instances.at('main')

Editors.instances.create({ id: 'main' })
main.edit('Draft')
Editors.instances.delete('main')
```

## Replace `keyed` {#keyed}

Replace `Editor.keyed('editors')` with the `Editors` declaration above. Reuse the description function for another independent model.

| 0.12 | 0.13 |
| --- | --- |
| `Editors.create(['a', 'b'])` | `Editors.instances.create([{ id: 'a' }, { id: 'b' }])` |
| `Editors.delete('a')` | `Editors.instances.delete('a')` |
| `Editors.instance(id).edit` | `Editors.instances.at(id).edit` |
| `Editors.$ids` | `Editors.instances.$ids` |
| `Editors.$instances` | `Editors.instances.$state` |
| `Editors.events.edit` | `Editors.edit` |
| `Editors.at($id).events.edit` | `Editors.instances.at($id).edit` |
| `Editors.at($id).$state` | `Editors.instances.at($id).instance.$state` |
| `Editors.emitted.edited` | `Editors.edited` |
| `createEffect(p => Exports.spawn.runFx(p))` | `spawn(Exports.runFx)` |
| `Payments.effect(handler)` | `spawn(Payments.payFx)` |

Move the asynchronous operation into a local effect like `payFx` in [Food](./examples#food-order). Read `$signal` with `attach` for cancellation. For a dialog, two events suffice. In [Notes](./examples#notes-optimistic-creation), a deletion request opens the dialog and an answer closes it.

## Review event subscriptions {#events}

A subscription to `Editors.edit` observes a command attempt, even for an unknown id. For the old `Editors.emitted.edit` behaviour, return `edited: edit.map(text => text)` as above and subscribe to `Editors.edited`. It reports each local event with its id. See [commands and events](./models#commands).

`Editors.instances.deleted` emits one `{ id, state }` per deleted active instance. Previously `Editors.deleted` emitted an array of ids. Remove `destroyOnDelete` and manual `destroy` calls. The runtime disposes of the instance on deletion.

Use [`Context<T>`](./api#model) in place of `SetupContext`. Read initial data from `created`, pass it in `instances.create({ id, payload })` and use `$signal` for cancellation. Scope isolation is automatic. Remove `$active` filters used solely for that purpose. For temporary instances use [`spawn`](./api#spawn).

## Upgrade SSR and persisted data {#ssr}

The 0.12 snapshot format is incompatible. Upgrade client and server together. Version the cache or invalidate old snapshots. Each root needs a stable SID to save its tree. If the Effector plugin does not generate one, give the model a name when you declare it, for example `model(describeEditor, { name: 'editors' })`. After `fork({ values })`, [activate the saved instances](./models#ssr) before hydrating the UI.

## Keep the 0.12 core temporarily {#legacy}

For code that must read old snapshots, change the import explicitly.

```ts
import { model as legacyModel } from '@effector-tools/models/legacy'

const OldEditors = legacyModel(describeEditor, { name: 'old-editors' })
OldEditors.create('a')
OldEditors.events.edit({ id: 'a', payload: 'Draft' })
```

Keep the original name or factory SID when reading an existing snapshot. The legacy entry exports the previous model and its types. If the compiler supplies SIDs, add `@effector-tools/models/legacy` to `factories`. The 0.13 UI adapters expect the new model. Migrate each component with the model it reads. There is no automatic conversion of snapshots.
