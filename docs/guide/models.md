# Models

A note can save changes while another note is still loading. Each needs its own text, pending request and cleanup. Describe that logic once with [`model`](./api#model). Each id gets an independent set of Effector units in its scope.

Use a [collection](./collections) for plain data such as a product catalogue. A collection shares one store across all ids and supports reducers, relations and lenses.

Compare [model and collection calls](./api#comparison).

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

const Notes = model(
  ({ created }: Context<string>) => {
    const edit = createEvent<string>()
    const $text = createStore('')
      .on(created, (_, text) => text)
      .on(edit, (_, text) => text)
    return { text: $text, edit, edited: edit.map(text => text) }
  },
  { name: 'notes' },
)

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

<a id="setup-emitted"></a>

### Commands and events from instances {#commands}

```ts
const logged = createEvent<{ id: string; payload: string }>()
sample({ clock: Notes.edited, target: logged })

Notes.edit({ id: ['a', 'b'], payload: 'Shared' })
Notes.edit([{ id: 'a', payload: 'A' }, { id: 'b', payload: 'B' }])
```

A callable event or effect becomes a command. `Notes.edit` reports the attempt, even if an id is missing. Return a derived event such as `edited` to observe actual delivery. `Notes.edited` fires once per local emission with `{ id, payload }`. `note.edited` carries just the text. These subscriptions work before the first creation.

### In a component {#setup-component}

```tsx
import { useModel } from '@effector-tools/models/react'

function Editor({ id }: { id: string }) {
  const note = useModel(Notes, id)
  if (!note) return null
  return <input value={note.text} onChange={e => note.edit(e.target.value)} />
}
```

[`useModel`](./api#usemodel) reads one row and binds its commands to the UI scope. Missing or inactive rows yield `null`. The Solid adapter returns an accessor and Vue returns a computed ref. Read derived events and nested models through `instances.at(id)`.

### An effect that owns an instance {#setup-effect}

Use [`spawn`](./api#spawn) when a process needs a visible lifetime. In [Notes](./examples) each pending confirmation has its own question. The UI calls `dialog.answered(true)` on the row returned by `useModel`.

```ts
const Confirmations = model(({ created }: Context<string>) => {
  const answered = createEvent<boolean>()
  const $question = createStore('').on(created, (_, text) => text)
  return { question: $question, answered }
}, { serialize: 'ignore' })

const confirmFx = spawn(Confirmations, (dialog, _question: string) =>
  dialog.instance.once('answered'),
)
```

#### One call {#setup-spawn}

For one local effect, pass the effect command directly. The resulting Effector effect exposes `done`, `fail` and `pending` and returns the local result.

```ts
import { createEffect } from 'effector'

const Exports = model(() => {
  const runFx = createEffect((text: string) => new Blob([text]))
  return { runFx, pending: runFx.pending }
})
const exportFx = spawn(Exports.runFx)
```

#### Choosing a key {#setup-effect-key}

By default each call gets a fresh id. `spawn(Exports.runFx, { key: text => text })` allows one concurrent call per text. A key held by an active or saved instance fails with `KeyTakenError`. The default creation payload is the effect parameter. Use `payload: params => params.title` in the options when the creation data differs.

#### Completion and cancellation {#setup-effect-how}

Inside the handler use `dialog.instance.call(() => otherFx(params))` to preserve scope after an `await`. Use `instance.once(name)` for the next local event. Register it before issuing a command that might synchronously answer. A local effect on the handler argument returns a promise.

Deleting a running instance aborts `instance.signal` and rejects the outer call with `AbortError`. Inside the description use `$signal` with `attach` and pass it to the request. An effect that ignores the signal can keep `allSettled` waiting. Cleanup releases the key before the outer effect reports success or failure.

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
    name: 'details',
    effect: attach({ effect: fetchDetailsFx, mapParams: () => id }),
  })
  return {
    details: detailsQuery.$data,
    loading: detailsQuery.$pending,
    failed: detailsQuery.$failed,
    load: detailsQuery.start,
  }
}, { name: 'queries-products' })

const Articles = model(({ id }) => {
  const detailsQuery = createQuery({
    effect: attach({ effect: fetchDetailsFx, mapParams: () => id }),
  })
  return {
    details: detailsQuery.$data,
    loading: detailsQuery.$pending,
    load: detailsQuery.start,
  }
}, { name: 'queries-articles' })
```

Supply a `fetchDetailsFx` handler through `.use` or `fork({ handlers })`. Call `Products.instances.create({ id: 'a' })`, then `Products.load({ id: 'a' })`. The Farfetched query name gives private stores stable SIDs.

### Nesting {#setup-nesting}

```ts
const Projects = model(() => {
  const Tasks = model(() => ({ done: createStore(false) }))
  return { Tasks }
}, { name: 'projects' })

const project = Projects.instances.at('p')
Projects.instances.create({ id: 'p' })
project.Tasks.instances.create({ id: 't' })
Projects.instances.delete('p')
```

Each project owns the models declared synchronously inside it, including private ones. Deleting a project disposes of its tasks. A sibling project can have its own task `t`.

<a id="tests-and-ssr"></a>
<a id="server-rendering"></a>

## Tests and SSR {#ssr}

```ts
import { allSettled, fork, serialize } from 'effector'

const server = fork()
await allSettled(Notes.instances.create, {
  scope: server, params: { id: 'a', payload: 'Draft' },
})
const values = JSON.parse(JSON.stringify(serialize(server)))
const client = fork({ values })
await allSettled(Notes.instances.activate, { scope: client })
client.getState(Notes.instances.$state).a?.text // 'Draft'
```

Give each root a unique `name` or add `@effector-tools/models` to `factories` in the Effector Babel or SWC plugin for a generated SID. Roots without either are in memory only. `serialize: 'ignore'` excludes a model or store. Temporary instances are always omitted.

One root SID holds `{ ids, instances }` for the whole tree. Each record contains `state` for returned source stores, `private` for private stores with SIDs and optionally `children` for nested models. Derived values are recomputed. Keep field names and private SIDs stable.

Reading stores leaves saved instances inactive. Call `activate` before hydrating the UI. A command also activates its addressed saved instance. Deleting an inactive id discards its snapshot without running the description. Restoration proceeds from children to parent. Start initial queries on `created` so that `restored` can reuse the saved result. `restoreFailed` reports the id, path and error. Other roots can recover independently, and a later activation retries failed ids.

### Limits

The runtime uses Effector graph and scope internals. Compatibility checks cover 23.4.4, 23.5.0 and 23.5.2. Test other versions before upgrading. Unsubscribe manual watchers and release external resources on deletion. For large flat datasets prefer [collections](./collections).

On Node 24, `pnpm bench:memory` measured about 48 KB per instance for a store and event, 78 KB for one effect, 161 KB for Submission, 857 KB for a Farfetched query and 1605 KB for an effector-refetch query. Measure your own descriptions before choosing a list size.

## Examples

See how [Notes](./examples#notes-optimistic-creation) keeps a draft selected, [Exports](./examples#exports-a-process-as-a-model) cancels a running effect and [Food](./examples#food-order) nests payment inside an order.

## Migrating from 0.12 {#migration}

[Upgrade to 0.13](./migration-0-13) covers one instance, multiple ids, commands and SSR snapshots. Coming from `@effector-kit/models`? Use the [original package migration guide](./from-effector-kit).
