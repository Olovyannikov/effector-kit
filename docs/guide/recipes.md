# Recipes

## Load and reconcile a list

Convert the response into entries for `instances.set`. It removes omitted ids, preserves unchanged values by reference and uses response order. For a single page in an infinite list, use `upsert` to keep previous pages.

```ts
import { createEffect, createEvent, createStore, sample } from 'effector'
import { model } from '@effector-tools/models'

type TodoDto = { id: string; title: string; completed: boolean }
const Todos = model({ title: '', completed: false }, {}, { name: 'todos' })
const toItems = (list: TodoDto[]) =>
  list.map(({ id, ...payload }) => ({ id, payload }))
const fetchTodosFx = createEffect(async (): Promise<TodoDto[]> => {
  const response = await fetch('/api/todos')
  if (!response.ok) throw Error(response.statusText)
  return response.json()
})
sample({ clock: fetchTodosFx.doneData, fn: toItems, target: Todos.instances.set })
```

## Farfetched and effector-refetch

Choose one of these clocks in place of `fetchTodosFx.doneData`. Keep the edited data in the model. In effector-refetch you can also invalidate the query after a mutation.

```ts
import { createQuery as farfetched } from '@farfetched/core'
import { createQuery as refetch } from 'effector-refetch'

const remote = farfetched({ effect: fetchTodosFx })
sample({
  clock: remote.finished.success,
  fn: ({ result }) => toItems(result),
  target: Todos.instances.set,
})

const cached = refetch({ effect: fetchTodosFx, cache: true })
sample({
  clock: cached.finished.done,
  fn: ({ result }) => toItems(result),
  target: Todos.instances.set,
})
```

## React to creation

After a batch is published, `created` fires once for each new id. Reloading unchanged data leaves this effect idle.

```ts
const detailsFx = createEffect((id: string) =>
  fetch('/api/todos/' + encodeURIComponent(id)),
)
sample({ clock: Todos.instances.created, fn: ({ id }) => id, target: detailsFx })
```

## Create before the server answers {#create-before-the-server-answers}

Create with a local id and rename after a successful save. This preserves edits made while waiting. The relation indexes follow the rename. Keep the current selection in sync only when the user still has the draft open.

```ts
const selected = createEvent<string>()
const $selection = createStore<string | null>(null)
  .on(selected, (_, id) => id)
  .on(Todos.instances.renamed, (id, { from, to }) => id === from ? to : id)

const saved = createEvent<{ draftId: string; id: string }>()
sample({
  clock: saved,
  fn: ({ draftId, id }) => ({ from: draftId, to: id }),
  target: Todos.instances.rename,
})
```

If the destination exists, the rename is skipped. Decide how to merge conflicting drafts in your application. For a process with pending requests, keep a stable local id and store the server id separately as in [Notes](./examples#notes-optimistic-creation).

## Persistence and undo {#keep-a-model-between-sessions}

Persist `instances.$snapshot` and send saved values to `instances.restore`. A full restore is appropriate for undo when subsequent edits may be discarded. To roll back one request, keep the previous fields and a request id. Only revert a field if a newer edit has not superseded the failed request. See [transactions](./transactions).

```ts
const checkpoint = createEvent()
const undo = createEvent()
const captured = sample({ clock: checkpoint, source: Todos.instances.$snapshot })
const $saved = createStore<import('@effector-tools/models').ObjectSnapshot<{
  title: string; completed: boolean
}> | null>(null, { serialize: 'ignore' }).on(captured, (_, state) => state)
sample({
  clock: undo,
  source: $saved,
  filter: (snapshot): snapshot is NonNullable<typeof snapshot> => snapshot !== null,
  target: Todos.instances.restore,
})
```

## Drag and drop

```ts
const dropped = createEvent<{ id: string; overId: string }>()
sample({
  clock: dropped,
  fn: ({ id, overId }) => ({ id, before: overId }),
  target: Todos.instances.move,
})
```

A move changes the model order. Use a [selection](./lenses) for a sorted view or [normalize](./api#normalize) to load nested data.
