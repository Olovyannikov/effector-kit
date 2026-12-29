# Models

A note can save changes while another note is still loading. Each needs its own text, pending request and cleanup. Describe that logic once with [`model`](./api#model). Each id gets an independent set of Effector units in its scope.

For plain data such as the menu in [Food](./examples#food-order), use an [object model](./collections). Instances share a store and can have relations.

[Why use models?](./why-models) · [Compare the two forms](./api#comparison) · [Migrate from 0.13](./migration-0-13#object-migration)

## Installation

```bash
pnpm add @effector-tools/models effector
# React bindings
pnpm add effector-react react
# Solid bindings
pnpm add effector-solid solid-js
# Vue bindings
pnpm add effector-vue vue
```

Using 0.12? See [Upgrade to 0.13](./migration-0-13).

## Describing a model {#setup}

Give the description the creation payload type through [`Context<T>`](./api#model). Each call of the description creates the units for one id in one scope. Return the same fields and kinds of units every time. For a model without initial data, omit the annotation and create an instance with `{ id }`.

```ts
import { createEvent, createStore, sample } from 'effector'
import { model, spawn, type Context } from '@effector-tools/models'

const Notes = model(({ created, reset }: Context<string>) => {
  const edit = createEvent<string>()
  const $text = createStore('')
    .on(created, (_, text) => text)
    .on(edit, (_, text) => text)
    .reset(reset)
  return { text: $text, edit, edited: edit.map(text => text) }
})

Notes.instances.create([
  { id: 'a', payload: 'Draft' },
  { id: 'b', payload: 'Plan' },
])
Notes.edit({ id: 'a', payload: 'Ready' })
```

`Notes.instances.$ids` holds the ordered active ids. `Notes.instances.$state` maps them to the returned store values, here `{ a: { text: 'Ready' }, b: { text: 'Plan' } }`. Use `Notes.instances.delete('a')` to dispose of one instance or pass an array of ids.

Creating an active id again leaves it alone. A batch publishes together. If a description fails, the new instances in the batch are discarded and `instances.createFailed` reports the failure. Keep the description synchronous. Start external work from events, since rolling back the graph cannot reverse an HTTP request.

### A model without stores {#setup-stateless}

A model can expose just commands and derived events. Each active id still appears in `instances.$ids` with an empty object in `instances.$state`.

### One instance by id {#setup-at}

```ts
const $selected = createStore<string | null>('a')
const note = Notes.instances.at($selected)
const $draft = note.instance.$state
note.edit('Final')
```

`at` also accepts a string. Declare bindings once. Each command reads the current id. A missing selection gives `null` state and skips delivery. A binding follows a replacement instance with the same id. For a collection use [`Todos.at(id)`](./collections#at).

In the development version, `note.instance.reset()` fires the local `reset` event. Here `$text` returns to the empty string. Other stores keep their values unless they handle `reset`. Use `Notes.instances.reset(['a', 'b'])` for several notes or `Notes.instances.reset()` for all of them.

When you have no id yet, `Notes.instances.addFx({ payload: 'Draft' })` resolves to an array of generated ids. Pass `[{ payload: 'Draft' }, { payload: 'Plan' }]` for two notes. A creation failure rejects the entire batch.

<a id="setup-emitted"></a>

### Commands and events from instances {#commands}

```ts
const logged = createEvent<{ id: string; payload: string }>()
sample({ clock: Notes.edited, target: logged })

Notes.edit({ id: ['a', 'b'], payload: 'Shared' })
Notes.edit([{ id: 'a', payload: 'A' }, { id: 'b', payload: 'B' }])
```

A callable event or effect becomes a command. `Notes.edit` reports the attempt, even if an id is missing. Return a derived event such as `edited` to observe actual delivery. `Notes.edited` fires once per local emission with `{ id, payload }`. `note.edited` carries just the text. These subscriptions work before the first creation.

### Shared events and stores {#shared-units}

An instance owns the units created in its description. Keep application-wide reducers outside the model. To react to a shared event once per active instance, use `sample` to create a local event.

```ts
const reportRequested = createEvent()
const $openIds = createStore<string[]>([]).on(reportRequested, () => [])

const Editors = model(({ id }) => {
  const reported = sample({ clock: reportRequested, fn: () => id })
  $openIds.on(reported, (ids, editorId) => [...ids, editorId])
  return {}
})

Editors.instances.create([{ id: 'a' }, { id: 'b' }])
reportRequested() // ['a', 'b']
Editors.instances.delete('a')
reportRequested() // ['b']
```

Here `reportRequested` clears the previous report. Each active editor adds its id through its own `reported` event. Deleting the editor removes its subscription. Calling `$openIds.on(reportRequested, ...)` again inside the description would replace the application's reducer for that event before the runtime could isolate it.

### In a component {#setup-component}

```tsx
import { useModel } from '@effector-tools/models/react'

function Editor({ id }: { id: string }) {
  const note = useModel(Notes, id)
  if (!note) return null
  return <input value={note.text} onChange={e => note.edit(e.target.value)} />
}
```

[`useModel`](./api#usemodel) binds commands to the UI scope and selected id. Missing or inactive rows yield `null`. Read derived events and nested models through `instances.at(id)`.

In the development version, both model forms expose `instance.id`, `instance.reset()` and `instance.delete()`. Object models also have `instance.update(patch)` and `instance.rename(to)`. For a [union](./api#union), pass a `{ kind, id }` reference and check `view.kind` to narrow the fields and commands.

Solid returns an accessor and Vue returns a computed ref. A saved command stays bound to its original id. To reset the currently selected note after a switch, read the view inside the handler.

```ts
import { useModel as useSolidModel } from '@effector-tools/models/solid'
import { useModel as useVueModel } from '@effector-tools/models/vue'

function useSolidReset(id: () => string | null) {
  const note = useSolidModel(Notes, id)
  return () => note()?.instance.reset()
}

function useVueReset(id: () => string | null) {
  const note = useVueModel(Notes, id)
  return () => note.value?.instance.reset()
}
```

### An effect that owns an instance {#setup-effect}

Use [`spawn`](./api#spawn) to give each call its own visible state. Define the work inside the model and return a local effect. `spawn` creates a temporary instance, calls that effect and deletes the instance when the effect settles.

#### One call {#setup-spawn}

`exportFx` is an ordinary Effector effect with `done`, `fail` and `pending`. It takes the same input as `runFx` and returns its result.

```ts
import { createEffect } from 'effector'

type Report = { title: string; text: string }

const Exports = model(({ created }: Context<string>) => {
  const $title = createStore('').on(created, (_, title) => title)
  const runFx = createEffect(({ text }: Report) => new Blob([text]))
  return { title: $title, pending: runFx.pending, runFx }
})

const exportFx = spawn(Exports.runFx, {
  payload: report => report.title,
})
```

By default the effect input also initializes the instance. Here `created` expects a string, so `payload` selects the title. The local effect still receives the whole report.

#### Choosing a key {#setup-effect-key}

Each call gets a fresh id by default. To allow one export per title, add `key: report => report.title` next to `payload`. A key held by an active or saved instance fails with `KeyTakenError`.

#### Completion and cancellation {#setup-effect-how}

If a synchronous reaction to `instances.created` deletes the instance or its parent, `spawn` rejects with `AbortError` before the local effect starts.

The key is released before `exportFx.done` or `exportFx.fail` fires. Deleting a running instance aborts the signal in `$signal` and rejects the outer call with `AbortError`. Pass the signal to the request via `attach`. Work that ignores cancellation can keep `allSettled` waiting.

A `spawn` effect created inside a model description belongs to that instance. Deleting the instance cancels its running child jobs. Calling the saved effect again rejects with `AbortError`, even if you reuse the parent's id.

The effect and its child binding can belong to different instances. Keep both owning scopes reachable. Once either instance starts closing or its scope is garbage collected, new calls reject with `AbortError` before creating a temporary instance. This includes calls from an `abort` listener.

In [Notes](./examples#notes-optimistic-creation), user actions control the lifetime of a dialog. Open it with `instances.create` and close it with `instances.delete` when the user answers. In [Food](./examples#food-order), stores track the progress of local effects with `.on`.

<a id="setup-effect-queries"></a>

### A query inside a model {#setup-queries-inside}

Share the transport effect and bind the id with `attach`. Each product gets separate data, loading status and errors.

```ts
import { attach } from 'effector'
import { createQuery as createFarfetchedQuery } from '@farfetched/core'
import { createQuery } from 'effector-refetch'

interface Details { id: string; title: string }
const fetchDetailsFx = createEffect<string, Details>()

const Products = model(({ id }) => {
  const detailsQuery = createFarfetchedQuery({
    effect: attach({ effect: fetchDetailsFx, mapParams: () => id }),
  })
  return {
    details: detailsQuery.$data,
    loading: detailsQuery.$pending,
    failed: detailsQuery.$failed,
    load: detailsQuery.start,
  }
})

const Articles = model(({ id }) => {
  const detailsQuery = createQuery({
    effect: attach({ effect: fetchDetailsFx, mapParams: () => id }),
  })
  return {
    details: detailsQuery.$data,
    loading: detailsQuery.$pending,
    load: detailsQuery.start,
  }
})
```

Supply a `fetchDetailsFx` handler through `.use` or `fork({ handlers })`. Call `Products.instances.create({ id: 'a' })`, then `Products.load({ id: 'a' })`.

### Nesting {#setup-nesting}

```ts
const Projects = model(() => {
  const Tasks = model(() => ({ done: createStore(false) }))
  return { Tasks }
})

const project = Projects.instances.at('p')
Projects.instances.create({ id: 'p' })
project.Tasks.instances.create({ id: 't' })
Projects.instances.delete('p')
```

Each project owns the models declared synchronously inside it, including private ones. Deleting a project disposes of its tasks. A sibling project can have its own task `t`.

Use `project.Tasks` across scopes. The local `Tasks` inside the description belongs to one project in one scope. In another scope its commands are ignored and `addFx` and `spawn` reject with `AbortError`.

If an instance creates a binding to a shared root, other scopes can use that binding until the instance is deleted. Read one of its stores or send a command through the binding to start receiving updates in that scope. The same rule applies in the global graph. Reading a selection does not subscribe the scope to its refinements or sibling bindings. After the owner is deleted, a saved `spawn` for a bound child rejects with `AbortError`.

Keep a reference to the owning scope while using a binding or selector from another scope. If the garbage collector reclaims the owning scope, saved commands skip delivery and child `addFx` and `spawn` reject with `AbortError`. Delete instances explicitly when you need their abort and deletion handlers to run.

If one instance creates a selection and another refines it with `filter` or `sortBy`, deleting either instance stops writes through the refined selection. This applies to both shared and private models. A binding that takes its id from the refined selection's `$ids` also stops accepting commands and receiving `instance.deleted` for later deletions.

Commands read the current id directly, including when a change to the id store triggers a command through `sample` with `batch: false`. Selectors built with `map` or `combine` over shared stores follow the reading scope, even if a different instance creates the binding later.

If the instance that supplied a selector is deleted, stop using bindings and selections that depend on it. They may still display the last value. Commands through them skip delivery, and child `addFx` and `spawn` reject with `AbortError`. Keep the selector at module level if it must outlive the instance. A local effect captured directly from the description also rejects direct calls in another scope or after deletion. Use the model command to address a replacement instance.

During deletion or rollback, instances stop listening to shared clocks before the first abort callback runs. Commands through their bindings and selections are already blocked, even when `at($id)` uses a shared store or `filter` has no reactive input. A selector owned by a closing instance cannot direct a write, even if the callback is the first reader of `$ids`. Local `deleted` handlers can still read the last projected values.

The same lifetime applies to commands added by `.api()`, `union` and `normalize` inside a description. Once the owner starts closing or its scope is garbage collected, those commands skip writes to shared models. A normalizer also skips its `id` and `data` callbacks. Commands inherited from the original model keep their own lifetime.

For shared root models, the stores of `union`, `child` and `ref` follow the reading scope, even when you first access `ref.$idsByTarget` after creation. Reading them does not install cascade rules or `sample` reactions from the owning instance in that scope. Delete and rename rules declared inside an instance only apply in its scope during its lifetime. This includes trees where parent and child belong to the same model. Declare a relation at module level if its rules should apply in every scope.

Effector's `createWatch` without a `scope` observes all scopes. Pass the intended scope explicitly to limit the subscription.

Before the first project exists, you can wire child commands such as `project.Tasks.kind`, `project.Tasks.graphite`, `project.Tasks.compositeName` and `project.Tasks.defaultConfig` directly. If you also inspect the binding with Effector's unit checks, read `project.Tasks.instances` first to identify the child model. Wait for the first successful creation before reading event metadata directly.

If a binding selects the first task, deleting that task can move the selection to the next one. The binding still receives `instance.deleted` and events derived from the deleted task's `deleted` event.

A batch uses the selection from before deletion throughout the model tree. For example, if a project clears its selected task on `deleted`, bindings inside and outside the project still report the same task. This also applies when an abort handler changes the selection or a sibling model supplies the selected id.

<a id="tests-and-ssr"></a>
<a id="server-rendering"></a>

## Tests and SSR {#ssr}

`name` is optional. For `serialize` to include a model in the snapshot, its root needs a stable SID. Give it a unique `name` as in `Drafts` below, or add `@effector-tools/models` to `factories` in the Effector Babel or SWC plugin.

```ts
import { allSettled, fork, serialize } from 'effector'

const Drafts = model(
  ({ created }: Context<string>) => ({
    text: createStore('').on(created, (_, text) => text),
  }),
  { name: 'drafts' },
)

const server = fork()
await allSettled(Drafts.instances.create, {
  scope: server, params: { id: 'a', payload: 'Draft' },
})
const values = JSON.parse(JSON.stringify(serialize(server)))
const client = fork({ values })
await allSettled(Drafts.instances.activate, { scope: client })
client.getState(Drafts.instances.$state).a?.text // 'Draft'
```

`serialize: 'ignore'` excludes a model or store. Temporary instances are always omitted.

One root SID holds `{ ids, instances, lastId? }` for the whole tree. Each record contains `state` for returned source stores, `private` for private stores with SIDs and optionally `children` for nested models. Derived values are recomputed. Keep field names and private SIDs stable. For the [Farfetched query](#setup-queries-inside), pass `name: 'details'` to `createFarfetchedQuery` to give its private stores stable SIDs.

When a store produced by `sample` contains an instance's `$signal`, the optional `signals` field records where it appears and which instance owns it. Activation uses the corresponding client signal. For example, a child that switched to its parent's signal before serialization keeps that choice. Deleting the child leaves the parent's signal active. An explicit `null` stays `null`.

Passing `serialize(server)` directly to `fork({ values })` preserves cycles and shared references in sampled objects and arrays. If two `sample` stores in one instance share an object containing a `$signal` from the same instance tree, both point to the same copy on the client. Each client gets its own copy and signal. External `AbortSignal` objects stay shared by reference. JSON loses shared references and cannot represent cycles.

If a parent samples a descendant's signal, the snapshot also records the model names and ids along the path to that descendant in `descendants`. If a child is deleted before or during activation, or excluded with `serialize: 'ignore'`, its signal is already aborted when the parent's `restored` fires. Snapshots without this field still load, but an older JSON snapshot cannot identify the child that owned a signal.

Within one root instance, a sample can also hold a signal from a sibling branch. The optional `relatives` field records the path from the root to the owner. Each client restores its own signal regardless of which sibling starts first. Older readers treat these references as aborted.

Reading stores leaves saved instances inactive. Call `activate` before hydrating the UI. A command also activates its addressed saved instance. Deleting an inactive id discards its snapshot without running the description. Restoration proceeds from children to parent. Start initial queries on `created` so that `restored` can reuse the saved result.

If a child fails to activate, the root stays inactive and `restoreFailed` reports its id, the path to the child and the error. This also applies when a sibling's `restored` handler triggers the activation. If a command or reset triggered the failure, it skips the other instances in that root, including those that already started. Other roots can recover independently. A later activation retries failed ids.

### Limits

The runtime uses Effector graph and scope internals. Compatibility checks cover 23.4.4, 23.5.0 and 23.5.2. Test other versions before upgrading. Unsubscribe manual watchers and release external resources on deletion. For large flat datasets prefer [object models](./collections).

On Node 24, `pnpm bench:memory` measured about 48 KB per instance for a store and event, 78 KB for one effect, 161 KB for Submission, 857 KB for a Farfetched query and 1605 KB for an effector-refetch query. Measure your own descriptions before choosing a list size.

## Examples

See how [Notes](./examples#notes-optimistic-creation) keeps a draft selected, [Exports](./examples#exports-a-process-as-a-model) cancels a running effect and [Food](./examples#food-order) nests payment inside an order.

## Migrating from 0.12 {#migration}

[Upgrade to 0.13](./migration-0-13) covers one instance, multiple ids, commands and SSR snapshots. Coming from `@effector-kit/models`? Use the [original package migration guide](./from-effector-kit).
